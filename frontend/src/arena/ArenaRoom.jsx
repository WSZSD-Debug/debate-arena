import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ArenaIcon from './ArenaIcons';
import ArenaVersus from './ArenaVersus';
import { SpeechCard, LiveSpeech } from './ArenaSpeech';
import {
  REACTION_META,
  copyText,
  formatClock,
  mergeChatMessage,
  mergeSpeechRecord,
  normalizeName,
  normalizePoll,
  normalizeReactions,
  normalizeStatus,
  positionLabelFromId,
  randomViewerId,
  readStoredViewerName,
  resolveSide,
  sortHistory,
  statusMeta,
  votePercent,
  writeStoredViewerName,
} from './arenaUtils';
import {
  ROOM_EVENT_TYPES,
  controlRoom,
  getRoomSnapshot,
  roomStreamUrl,
  sendChat,
  sendReaction,
  sendVote,
} from '../services/api';
import './arena.css';

const MAX_CHAT_LEN = 200;
const CONNECTION_META = {
  connected: { label: '已连接', title: '实时连接正常' },
  connecting: { label: '连接中', title: '正在连接实时房间' },
  reconnecting: { label: '重连中', title: '连接中断，浏览器正在自动重连' },
  disconnected: { label: '已断开', title: '实时连接已断开' },
};

function parseEventData(event) {
  if (!event || typeof event.data !== 'string' || !event.data) return null;
  try {
    return JSON.parse(event.data);
  } catch {
    return null;
  }
}

/**
 * 竞技场观战房间（默认导出）。
 *
 * @param {Object} props
 * @param {{ roomId: string, code: string, hostToken?: string, viewerId?: string, name?: string }} props.session
 *        观战会话；带 hostToken 时显示主持控制台，否则为观众视角。
 * @param {() => void} [props.onExit]
 *        返回观战大厅的回调（顶部「大厅」按钮、错误/空态里的返回按钮）。
 */
export default function ArenaRoom({ session, onExit }) {
  const sessionRoomId = String(session?.roomId || session?.code || '');
  const sessionCode = String(session?.code || '');
  const hostToken = session?.hostToken || '';
  const canHost = Boolean(hostToken);
  const roomId = sessionRoomId;

  const [fallbackViewerId] = useState(() => randomViewerId());
  const viewerId = session?.viewerId || fallbackViewerId;
  const [initialName] = useState(() => normalizeName(session?.name || readStoredViewerName(), '观众'));
  const [activeName, setActiveName] = useState(initialName);
  const [chatName, setChatName] = useState(initialName);

  // ===== 房间数据（snapshot 全量 + SSE 增量）=====
  const [room, setRoom] = useState(null);
  const [debate, setDebate] = useState(null);
  const [history, setHistory] = useState([]);
  const [live, setLive] = useState(null);
  const [viewers, setViewers] = useState([]);
  const [viewerCount, setViewerCount] = useState(0);
  const [chat, setChat] = useState([]);
  const [reactions, setReactions] = useState({ affirmative: 0, negative: 0, applause: 0 });
  const [poll, setPoll] = useState({ round: 1, affirmative: 0, negative: 0, total: 0 });
  const [status, setStatus] = useState('ready');
  const [currentRound, setCurrentRound] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [connection, setConnection] = useState('connecting');
  const [error, setError] = useState(null);
  const [reconnectKey, setReconnectKey] = useState(0);

  // ===== 界面交互状态 =====
  const [copied, setCopied] = useState(false);
  const [timelineAtBottom, setTimelineAtBottom] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);
  const [liveUnseen, setLiveUnseen] = useState(false);
  const [floaters, setFloaters] = useState([]);
  const [chatText, setChatText] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatNew, setChatNew] = useState(false);
  const [votePending, setVotePending] = useState(null);
  const [myVote, setMyVote] = useState(null);
  const [myVoteRound, setMyVoteRound] = useState(null);
  const [reactionPending, setReactionPending] = useState(null);
  const [controlPending, setControlPending] = useState(null);

  // ===== DOM / 计时器引用 =====
  const rootRef = useRef(null);
  const timelineRef = useRef(null);
  const chatListRef = useRef(null);
  const pinnedRef = useRef(true);
  const chatPinnedRef = useRef(true);
  const floatTimersRef = useRef(new Map());
  const floaterSeqRef = useRef(0);
  const copyTimerRef = useRef(null);
  const pendingTimerRef = useRef(null);

  // ===== 派生数据 =====
  const statusKey = normalizeStatus(status);
  const topic = room?.topic || debate?.topic || '正在连接观战房间…';
  const code = room?.code || sessionCode || '';
  const viewersCount = Number.isFinite(Number(viewerCount)) ? Math.max(0, Number(viewerCount)) : viewers.length;
  const debateRounds = Array.isArray(debate?.rounds) ? debate.rounds : [];
  const roomTotal = Number(room?.totalRounds);
  const totalRounds = Number.isFinite(roomTotal) && roomTotal > 0
    ? roomTotal
    : debateRounds.length || (Number.isFinite(Number(live?.total)) && Number(live.total) > 0 ? Number(live.total) : 0);
  const roundPlan = debateRounds.length > 0
    ? debateRounds.map((roundCfg, index) => {
        const round = index + 1;
        const positionId = roundCfg?.position || '';
        return { round, side: resolveSide({ positionId }), label: positionLabelFromId(positionId), positionId };
      })
    : Array.from({ length: totalRounds }, (_, index) => ({ round: index + 1, side: null, label: '', positionId: '' }));
  const rawCompleted = Math.max(history.length, Number.isFinite(Number(currentRound)) ? Number(currentRound) : 0);
  const completedRounds = totalRounds > 0 ? Math.min(totalRounds, rawCompleted) : rawCompleted;
  const allRoundsDone = totalRounds > 0 && completedRounds >= totalRounds;
  const nextRoundNumber = totalRounds > 0 ? Math.min(totalRounds, completedRounds + 1) : completedRounds + 1;
  const upcomingRoundNumber = live && Number.isFinite(Number(live.round)) ? Number(live.round) : nextRoundNumber;
  const upcomingPlan = roundPlan.find(item => item.round === upcomingRoundNumber) || null;
  const upcomingSpeaker = live?.position || upcomingPlan?.label || '';
  const effectiveVote = myVoteRound === poll.round ? myVote : null;
  const liveContentLength = typeof live?.content === 'string' ? live.content.length : 0;
  const liveStep = Number(live?.step) || 0;
  const liveToolCount = Array.isArray(live?.toolSteps) ? live.toolSteps.length : 0;
  const liveRound = Number(live?.round) || 0;

  const connectionMeta = CONNECTION_META[connection] || CONNECTION_META.connecting;
  const offline = connection === 'disconnected';
  const controlDisabled = !canHost
    || controlPending != null
    || statusKey === 'running'
    || statusKey === 'finished'
    || !loaded
    || connection !== 'connected';
  const hostDisabledReason = controlPending
    ? '正在启动发言…'
    : statusKey === 'running'
      ? '辩手正在发言，本轮结束后可继续控制'
      : statusKey === 'finished'
        ? '辩论已结束'
        : connection !== 'connected'
          ? '实时连接恢复后可控制'
          : '当前不可用';

  // ===== 交互处理 =====
  const applyChatName = () => {
    const next = normalizeName(chatName, '观众');
    setChatName(next);
    writeStoredViewerName(next);
    if (next !== activeName) {
      setConnection('reconnecting');
      setActiveName(next);
    }
    return next;
  };

  const handleBack = () => {
    if (typeof onExit === 'function') onExit();
  };

  const handleCopy = async () => {
    const codeValue = room?.code || sessionCode;
    if (!codeValue) return;
    const link = `${window.location.origin}/?room=${codeValue}`;
    const ok = await copyText(link);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2200);
    } else {
      setError({ message: `自动复制失败，请手动复制观战链接：${link}`, kind: 'copy' });
    }
  };

  const handleRetryConnection = () => {
    setError(null);
    setConnection('connecting');
    setReconnectKey(key => key + 1);
  };

  const scrollToLatest = () => {
    pinnedRef.current = true;
    setTimelineAtBottom(true);
    setUnseenCount(0);
    setLiveUnseen(false);
    const el = timelineRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const scrollChatToBottom = () => {
    chatPinnedRef.current = true;
    setChatNew(false);
    const el = chatListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const handleTimelineScroll = () => {
    const el = timelineRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 56;
    pinnedRef.current = bottom;
    setTimelineAtBottom(prev => (prev === bottom ? prev : bottom));
    if (bottom) {
      setUnseenCount(prev => (prev === 0 ? prev : 0));
      setLiveUnseen(prev => (prev ? false : prev));
    }
  };

  const handleChatScroll = () => {
    const el = chatListRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
    chatPinnedRef.current = bottom;
    if (bottom) setChatNew(prev => (prev ? false : prev));
  };

  const jumpToRound = round => {
    const el = timelineRef.current;
    if (!el) return;
    if (live && Number(live.round) === Number(round)) {
      scrollToLatest();
      return;
    }
    const target = el.querySelector(`[data-arena-round="${Number(round)}"]`);
    if (!target) return;
    pinnedRef.current = false;
    setTimelineAtBottom(false);
    el.scrollTo({ top: Math.max(0, target.offsetTop - 14), behavior: 'smooth' });
  };

  const handleControl = async action => {
    if (!canHost || !hostToken || controlDisabled) return;
    setControlPending(action);
    setError(prev => (prev && (prev.kind === 'control' || prev.kind === 'server') ? null : prev));
    try {
      await controlRoom(roomId, { action, hostToken });
      // 202 已受理：先乐观置为进行中，随后 SSE 的 round_start / state / done 会继续校准
      setStatus('running');
      if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = setTimeout(
        () => setControlPending(prev => (prev === action ? null : prev)),
        action === 'run-all' ? 240000 : 15000,
      );
    } catch (e) {
      setControlPending(null);
      setError({ message: e?.message || '启动发言失败，请稍后重试', kind: 'control' });
    }
  };

  const handleVote = async choice => {
    if (votePending != null || !loaded || offline) return;
    setVotePending(choice);
    setError(prev => (prev && prev.kind === 'vote' ? null : prev));
    try {
      const res = await sendVote(roomId, { viewerId, choice });
      const nextPoll = res?.poll ? normalizePoll(res.poll) : null;
      if (nextPoll) {
        setPoll(nextPoll);
        setMyVoteRound(nextPoll.round);
      } else {
        setMyVoteRound(poll.round);
      }
      setMyVote(choice);
    } catch (e) {
      setError({ message: e?.message || '投票失败，请稍后重试', kind: 'vote' });
    } finally {
      setVotePending(null);
    }
  };

  const handleReaction = async type => {
    if (reactionPending === type || offline) return;
    setReactionPending(type);
    setError(prev => (prev && prev.kind === 'reaction' ? null : prev));
    try {
      const res = await sendReaction(roomId, { viewerId, type });
      if (res?.reactions) setReactions(normalizeReactions(res.reactions));
    } catch (e) {
      setError({ message: e?.message || '应援失败，请稍后重试', kind: 'reaction' });
    } finally {
      setReactionPending(prev => (prev === type ? null : prev));
    }
  };

  const handleChatSend = async () => {
    const text = chatText.trim().slice(0, MAX_CHAT_LEN);
    if (!text || chatSending || !loaded || offline) return;
    const typedName = normalizeName(chatName, '观众');
    if (typedName !== activeName) {
      setChatName(typedName);
      writeStoredViewerName(typedName);
      setConnection('reconnecting');
      setActiveName(typedName);
    }
    setChatSending(true);
    setError(prev => (prev && prev.kind === 'chat' ? null : prev));
    try {
      const res = await sendChat(roomId, { viewerId, name: typedName, text });
      const message = res?.chat || {
        id: `local-${Date.now()}`,
        viewerId,
        name: typedName,
        text,
        at: new Date().toISOString(),
      };
      chatPinnedRef.current = true;
      setChatNew(false);
      setChat(prev => mergeChatMessage(prev, message));
      setChatText('');
    } catch (e) {
      setError({ message: e?.message || '消息发送失败，请稍后重试', kind: 'chat' });
    } finally {
      setChatSending(false);
    }
  };

  // ===== SSE 订阅（StrictMode 下会挂载两次：每次创建独立 EventSource，cleanup 关闭旧连接）=====
  useEffect(() => {
    if (!roomId) return undefined;
    let disposed = false;
    let hasSnapshot = false;
    let localRound = 0;
    let localTotal = 0;

    const es = new EventSource(roomStreamUrl(roomId, { viewerId, name: activeName }));

    const spawnFloater = type => {
      const meta = REACTION_META.find(item => item.type === type);
      if (!meta) return;
      const id = ++floaterSeqRef.current;
      const left = 12 + Math.round(Math.random() * 68);
      setFloaters(prev => [...prev.slice(-9), { id, icon: meta.floater, tone: meta.tone, left }]);
      const timer = setTimeout(() => {
        floatTimersRef.current.delete(id);
        setFloaters(prev => prev.filter(item => item.id !== id));
      }, 1500);
      floatTimersRef.current.set(id, timer);
    };

    const applySnapshot = snap => {
      if (!snap || disposed) return;
      const nextRoom = snap.room && typeof snap.room === 'object' ? snap.room : {};
      const nextDebate = snap.debate && typeof snap.debate === 'object' ? snap.debate : {};
      const nextHistory = sortHistory(Array.isArray(nextDebate.history) ? nextDebate.history : []);
      const nextRound = Number.isFinite(Number(nextRoom.currentRound))
        ? Number(nextRoom.currentRound)
        : Number.isFinite(Number(nextDebate.currentRound))
          ? Number(nextDebate.currentRound)
          : nextHistory.length;
      const nextStatus = normalizeStatus(nextRoom.status || nextDebate.status);
      const nextTotal = Number(nextRoom.totalRounds) || (Array.isArray(nextDebate.rounds) ? nextDebate.rounds.length : 0) || 0;
      localRound = nextRound;
      localTotal = nextTotal;
      hasSnapshot = true;

      setRoom({ ...nextRoom, topic: nextRoom.topic || nextDebate.topic || '', code: nextRoom.code || sessionCode });
      setDebate(nextDebate);
      setHistory(nextHistory);
      setLive(snap.live && typeof snap.live === 'object' ? snap.live : null);
      setViewers(Array.isArray(snap.viewers) ? snap.viewers : []);
      setViewerCount(
        Number.isFinite(Number(snap.viewerCount))
          ? Number(snap.viewerCount)
          : Array.isArray(snap.viewers) ? snap.viewers.length : 0,
      );
      setChat(Array.isArray(snap.chat) ? snap.chat.slice(-100) : []);
      setReactions(normalizeReactions(snap.reactions));
      const nextPoll = normalizePoll(snap.poll);
      setPoll(nextPoll);
      // 服务端不记录「谁投了谁」；票数为 0 说明本轮票已重置（新轮次/重连后），本地高亮一并清空
      if (nextPoll.total === 0) {
        setMyVote(null);
        setMyVoteRound(null);
      }
      setStatus(nextStatus);
      setCurrentRound(nextRound);
      setControlPending(null);
      setUnseenCount(0);
      setLiveUnseen(false);
      setLoaded(true);
      setConnection('connected');
      setError(prev => (prev && prev.kind === 'connection' ? null : prev));
    };

    const handlers = {
      snapshot: event => applySnapshot(parseEventData(event)),

      round_start: event => {
        const data = parseEventData(event) || {};
        const roundNum = Number.isFinite(Number(data.round)) ? Number(data.round) : localRound + 1;
        const totalNum = Number.isFinite(Number(data.total)) ? Number(data.total) : localTotal;
        localRound = roundNum;
        if (Number.isFinite(Number(data.total))) localTotal = Number(data.total);
        setLive({
          round: roundNum,
          total: totalNum,
          position: data.position || positionLabelFromId(data.positionId) || '',
          positionId: data.positionId || '',
          style: data.style || '',
          tools: Array.isArray(data.tools) ? data.tools : [],
          step: 1,
          content: '',
          toolSteps: [],
        });
        // run-all 时每轮之间后端会先发 state(ready) 再开下一轮；round_start 必须把状态拉回 running
        setStatus('running');
        // 新一轮开始时后端会重置 poll 并清空票，本地「已投」高亮同步清空
        setMyVote(null);
        setMyVoteRound(null);
        setControlPending(prev => (prev === 'run-all' ? prev : null));
        setError(prev => (prev && prev.kind === 'server' ? null : prev));
        if (!pinnedRef.current) setLiveUnseen(true);
      },

      step_start: event => {
        const data = parseEventData(event) || {};
        const step = Number.isFinite(Number(data.step)) ? Number(data.step) : null;
        // 新一步通常伴随工具调用：清空上一步的过渡文字（与旧 App 行为一致；chunk.full 会重新填充）
        setLive(prev => (prev ? { ...prev, step: step || prev.step, content: '' } : prev));
        if (!pinnedRef.current) setLiveUnseen(true);
      },

      tool_call: event => {
        const data = parseEventData(event) || {};
        setLive(prev => {
          if (!prev) return prev;
          const step = Number.isFinite(Number(data.step)) ? Number(data.step) : prev.step;
          return {
            ...prev,
            toolSteps: [
              ...(Array.isArray(prev.toolSteps) ? prev.toolSteps : []),
              {
                step,
                name: data.name || 'tool',
                args: data.args && typeof data.args === 'object' ? data.args : {},
                summary: null,
              },
            ],
          };
        });
        if (!pinnedRef.current) setLiveUnseen(true);
      },

      tool_result: event => {
        const data = parseEventData(event) || {};
        setLive(prev => {
          if (!prev) return prev;
          const steps = Array.isArray(prev.toolSteps) ? prev.toolSteps.slice() : [];
          for (let i = steps.length - 1; i >= 0; i--) {
            const item = steps[i];
            const stepOk = data.step == null || Number(item.step) === Number(data.step);
            const nameOk = !data.name || item.name === data.name;
            if (stepOk && nameOk) {
              steps[i] = { ...item, summary: data.summary == null ? '' : String(data.summary) };
              break;
            }
          }
          return { ...prev, toolSteps: steps };
        });
      },

      chunk: event => {
        const data = parseEventData(event) || {};
        const full = typeof data.full === 'string' ? data.full : null;
        const delta = typeof data.content === 'string' ? data.content : '';
        setLive(prev => {
          if (prev) return { ...prev, content: full != null ? full : `${prev.content || ''}${delta}` };
          // 极端情况：没收到 round_start 就来了 chunk（例如连接刚恢复），先建一个占位 live
          return {
            round: localRound + 1,
            total: localTotal,
            position: '',
            positionId: '',
            style: '',
            tools: [],
            step: Number.isFinite(Number(data.step)) ? Number(data.step) : 1,
            content: full != null ? full : delta,
            toolSteps: [],
          };
        });
        if (!pinnedRef.current) setLiveUnseen(true);
      },

      round_end: event => {
        const record = parseEventData(event);
        if (!record || typeof record !== 'object') return;
        const roundNum = Number(record.round);
        setHistory(prev => mergeSpeechRecord(prev, record));
        setLive(null);
        if (Number.isFinite(roundNum)) setCurrentRound(prev => Math.max(prev, roundNum));
        if (!pinnedRef.current) setUnseenCount(prev => prev + 1);
        setLiveUnseen(false);
        setError(prev => (prev && prev.kind === 'server' ? null : prev));
      },

      state: event => {
        const data = parseEventData(event) || {};
        if (data.status) setStatus(normalizeStatus(data.status));
        if (Number.isFinite(Number(data.currentRound))) {
          localRound = Number(data.currentRound);
          setCurrentRound(Number(data.currentRound));
        }
        if (data.status === 'finished') setControlPending(null);
        else if (data.status === 'ready') setControlPending(prev => (prev === 'run-all' ? prev : null));
      },

      done: () => {
        setStatus('finished');
        setLive(null);
        setControlPending(null);
        setCurrentRound(prev => (localTotal > 0 ? localTotal : prev));
        setError(prev => (prev && prev.kind === 'server' ? null : prev));
      },

      error: event => {
        // EventSource 的连接层错误也会以无 data 的 error 事件到达命名监听；仅处理服务端下发的 `event: error`
        const data = parseEventData(event);
        if (!data || typeof data !== 'object') return;
        const raw = typeof data.error === 'string' && data.error.trim() ? data.error.trim() : '';
        const message = raw
          ? (data.recoverable === false ? raw : `发言生成失败：${raw}`)
          : '发言生成失败，请稍后重试';
        setError({ message, kind: 'server' });
        setLive(null);
        setControlPending(null);
        setLiveUnseen(false);
        setStatus(prev => (prev === 'finished' ? 'finished' : 'ready'));
        // 可恢复错误：与后端重新对齐 currentRound / status（不依赖 error 事件里的字段）；
        // 房间被删除等不可恢复错误不再拉快照（随后 SSE 会断开）。
        if (data.recoverable !== false) {
          getRoomSnapshot(roomId)
            .then(res => {
              if (!disposed && res && res.snapshot) applySnapshot(res.snapshot);
            })
            .catch(() => {});
        }
      },

      chat: event => {
        const message = parseEventData(event);
        if (!message || typeof message !== 'object') return;
        setChat(prev => mergeChatMessage(prev, message));
        if (!chatPinnedRef.current) setChatNew(true);
      },

      reaction: event => {
        const data = parseEventData(event) || {};
        if (data.reactions) setReactions(normalizeReactions(data.reactions));
        if (data.type) spawnFloater(data.type);
      },

      poll: event => {
        const next = normalizePoll(parseEventData(event) || {});
        setPoll(next);
        // 票数归零 = 新一轮重置：清掉本地「已投」高亮（避免 round 号相同但票已清空时仍显示已投）
        if (next.total === 0) {
          setMyVote(null);
          setMyVoteRound(null);
        }
      },

      presence: event => {
        const data = parseEventData(event) || {};
        if (Array.isArray(data.viewers)) setViewers(data.viewers);
        if (Number.isFinite(Number(data.viewerCount))) setViewerCount(Number(data.viewerCount));
        else if (Array.isArray(data.viewers)) setViewerCount(data.viewers.length);
      },
    };

    ROOM_EVENT_TYPES.forEach(type => {
      if (handlers[type]) es.addEventListener(type, handlers[type]);
    });

    es.onopen = () => {
      if (!disposed) setConnection('connected');
    };

    es.onerror = event => {
      if (disposed) return;
      // 服务端下发的 `event: error` 会带 data，由上面的命名监听处理；这里只处理连接层错误
      if (event && typeof event.data === 'string' && event.data) return;
      if (es.readyState === 2) {
        setConnection('disconnected');
        // 首次连接就失败（房间不存在/后端不可用）时由舞台区的错误空态承载，不再重复弹横幅；
        // 已同步过快照后断开才显示可重试横幅，并保留更有信息量的业务错误（如「房间已删除」）。
        if (!hasSnapshot) return;
        setError(prev => (
          prev && prev.kind !== 'connection'
            ? prev
            : { message: '实时连接已断开：房间可能不存在，或后端服务暂时不可用。', kind: 'connection' }
        ));
      } else {
        setConnection('reconnecting');
      }
    };

    return () => {
      disposed = true;
      ROOM_EVENT_TYPES.forEach(type => {
        if (handlers[type]) es.removeEventListener(type, handlers[type]);
      });
      es.onopen = null;
      es.onerror = null;
      es.close();
    };
  }, [roomId, viewerId, activeName, sessionCode, reconnectKey]);

  // 让房间高度自适应「当前视口 - 顶部偏移」，无需知道 App 壳的导航栏高度
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const fit = () => {
      const rect = root.getBoundingClientRect();
      const top = Math.max(0, rect.top);
      const height = Math.max(520, Math.floor(window.innerHeight - top));
      root.style.setProperty('--arena-fit-h', `${height}px`);
    };
    try {
      window.scrollTo(0, 0);
    } catch {
      // 忽略滚动失败
    }
    fit();
    const raf = requestAnimationFrame(fit);
    const timer = setTimeout(fit, 180);
    window.addEventListener('resize', fit);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.removeEventListener('resize', fit);
    };
  }, []);

  // 时间线贴底跟随：仅当用户位于底部时自动滚动；上滚后不再强制拉回
  useLayoutEffect(() => {
    if (!pinnedRef.current) return;
    const el = timelineRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length, liveContentLength, liveStep, liveToolCount, liveRound, loaded, statusKey]);

  // 聊天贴底跟随
  useLayoutEffect(() => {
    if (!chatPinnedRef.current) return;
    const el = chatListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length, loaded]);

  // 卸载时清理所有计时器（SSE 由上面的 effect cleanup 关闭）
  useEffect(() => () => {
    if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    floatTimersRef.current.forEach(timer => clearTimeout(timer));
    floatTimersRef.current.clear();
  }, []);

  // ===== 缺少会话信息时的兜底 =====
  if (!roomId) {
    return (
      <div className="arena-room arena-room-fallback">
        <div className="arena-room-inner">
          <div className="arena-fallback-card">
            <div className="arena-fallback-icon" aria-hidden="true">
              <ArenaIcon name="alert" size={28} />
            </div>
            <h1>缺少房间信息</h1>
            <p>未能获取观战房间号。请返回观战大厅重新选择房间，或检查分享链接是否完整。</p>
            {typeof onExit === 'function' && (
              <button type="button" className="arena-btn arena-btn-primary" onClick={onExit} title="返回观战大厅">
                <ArenaIcon name="back" size={15} /> 返回观战大厅
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const jumpLabel = unseenCount > 0
    ? `回到最新（${unseenCount} 条新发言${liveUnseen ? '，正在生成' : ''}）`
    : liveUnseen
      ? '回到最新（正在生成新内容）'
      : '回到最新';

  const chatNameDirty = Boolean(chatName.trim()) && normalizeName(chatName, '观众') !== activeName;

  return (
    <div className="arena-room" ref={rootRef} data-status={statusKey}>
      <div className="arena-room-inner">
        {/* ===== 顶部栏 ===== */}
        <header className="arena-topbar">
          <div className="arena-topbar-left">
            {typeof onExit === 'function' && (
              <button
                type="button"
                className="arena-back-btn"
                onClick={handleBack}
                title="返回观战大厅"
                aria-label="返回观战大厅"
              >
                <ArenaIcon name="back" size={18} />
                <span>大厅</span>
              </button>
            )}
            <div className="arena-title-block">
              <div className="arena-eyebrow">
                <span className="arena-eyebrow-brand">
                  <ArenaIcon name="swords" size={13} />
                  竞技场实时观战
                </span>
                <span className={`arena-role-chip${canHost ? ' is-host' : ''}`}>
                  {canHost ? '主持人视角' : '观众视角'}
                </span>
              </div>
              <h1 className="arena-topic" title={topic}>{topic}</h1>
            </div>
          </div>

          <div className="arena-topbar-right">
            {loaded ? (
              <span className={`arena-status-badge arena-status-${statusKey}`}>
                <span className="arena-status-dot" aria-hidden="true" />
                {statusMeta(statusKey).label}
              </span>
            ) : (
              <span className={`arena-status-badge arena-status-${connection === 'disconnected' ? 'disconnected' : 'connecting'}`}>
                <span className="arena-status-dot" aria-hidden="true" />
                {connection === 'disconnected' ? '连接失败' : '连接中'}
              </span>
            )}

            {code && (
              <span className="arena-code-pill" title={`房间码：${code}`}>
                <span className="arena-code-label">房间码</span>
                <code className="arena-code-value">{code}</code>
              </span>
            )}

            <button
              type="button"
              className={`arena-copy-btn${copied ? ' is-copied' : ''}`}
              onClick={handleCopy}
              disabled={!code}
              title={code ? '复制观战链接，分享给其他观众' : '房间码加载中'}
              aria-label="复制观战链接"
            >
              <ArenaIcon name={copied ? 'check' : 'copy'} size={15} />
              <span>{copied ? '已复制链接' : '复制观战链接'}</span>
            </button>

            <details className="arena-viewers">
              <summary
                className="arena-viewers-trigger"
                title="查看在线观众"
                aria-label={`在线观众 ${viewersCount} 人，点击查看名单`}
              >
                <ArenaIcon name="users" size={15} />
                <span className="arena-viewers-num">{viewersCount}</span>
                <span className="arena-viewers-label">在线</span>
                <ArenaIcon name="chevron-down" size={13} className="arena-viewers-chevron" />
              </summary>
              <div className="arena-viewers-pop">
                <div className="arena-viewers-pop-head">
                  <ArenaIcon name="users" size={14} />
                  在线观众 · {viewersCount}
                </div>
                {viewers.length > 0 ? (
                  <ul className="arena-viewers-list">
                    {viewers.map((viewer, index) => {
                      const isMe = viewer?.viewerId === viewerId;
                      const name = viewer?.name || '观众';
                      return (
                        <li key={viewer?.viewerId || `${name}-${index}`} className={isMe ? 'is-me' : ''}>
                          <span className="arena-viewer-avatar" aria-hidden="true">{name.slice(0, 1)}</span>
                          <span className="arena-viewer-name">{name}</span>
                          {isMe && <span className="arena-viewer-me">我</span>}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="arena-viewers-empty">
                    {viewersCount > 0 ? '观众名单同步中…' : '暂无在线观众'}
                  </div>
                )}
              </div>
            </details>

            <span
              className={`arena-conn arena-conn-${connection}`}
              title={connectionMeta.title}
              aria-label={`连接状态：${connectionMeta.label}`}
            >
              <span className="arena-conn-dot" aria-hidden="true" />
              {connectionMeta.label}
            </span>
          </div>
        </header>

        <span className="arena-sr-only" role="status" aria-live="polite">
          {copied ? '观战链接已复制到剪贴板' : ''}
        </span>

        {/* ===== 可关闭错误提示 ===== */}
        {error && (
          <div className="arena-error" role="alert">
            <ArenaIcon name="alert" size={16} />
            <span className="arena-error-text">{error.message}</span>
            <span className="arena-error-actions">
              {(error.kind === 'connection' || connection === 'disconnected') && (
                <button
                  type="button"
                  className="arena-error-action"
                  onClick={handleRetryConnection}
                  title="重新连接实时房间"
                  aria-label="重新连接实时房间"
                >
                  <ArenaIcon name="refresh" size={13} /> 重试连接
                </button>
              )}
              <button
                type="button"
                className="arena-error-close"
                onClick={() => setError(null)}
                title="关闭错误提示"
                aria-label="关闭错误提示"
              >
                <ArenaIcon name="close" size={15} />
              </button>
            </span>
          </div>
        )}

        {/* ===== 主区：舞台 + 互动栏 ===== */}
        <div className="arena-layout">
          <main className="arena-stage">
            <ArenaVersus
              status={status}
              live={live}
              history={history}
              plan={roundPlan}
              totalRounds={totalRounds}
              completedRounds={completedRounds}
              onJumpRound={jumpToRound}
            />

            <section className="arena-timeline-panel" aria-label="发言时间线">
              <div className="arena-timeline-head">
                <h2 className="arena-timeline-title">
                  <ArenaIcon name="radio" size={15} />
                  发言时间线
                  <span className="arena-timeline-count">{completedRounds} / {totalRounds || 0} 轮</span>
                </h2>
                <div className="arena-timeline-legend" aria-hidden="true">
                  <span className="arena-legend-item arena-legend-aff"><i />正方</span>
                  <span className="arena-legend-item arena-legend-neg"><i />反方</span>
                </div>
              </div>

              <div
                className="arena-timeline-scroll"
                ref={timelineRef}
                onScroll={handleTimelineScroll}
                tabIndex={0}
                role="region"
                aria-label="发言记录（可滚动查看）"
              >
                {!loaded ? (
                  connection === 'disconnected' ? (
                    <div className="arena-state arena-state-error">
                      <div className="arena-state-icon" aria-hidden="true">
                        <ArenaIcon name="alert" size={30} />
                      </div>
                      <h3>无法连接观战房间</h3>
                      <p>房间可能不存在、已被清理，或后端服务暂时不可用。请确认房间码是否正确，或稍后重试。</p>
                      <div className="arena-state-actions">
                        <button
                          type="button"
                          className="arena-btn arena-btn-primary"
                          onClick={handleRetryConnection}
                          title="重新连接实时房间"
                        >
                          <ArenaIcon name="refresh" size={15} /> 重试连接
                        </button>
                        {typeof onExit === 'function' && (
                          <button type="button" className="arena-btn arena-btn-ghost" onClick={handleBack} title="返回观战大厅">
                            返回大厅
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="arena-state arena-state-loading">
                      <div className="arena-loading-orbit" aria-hidden="true">
                        <span /><span /><span />
                      </div>
                      <h3>正在连接观战房间…</h3>
                      <p>实时同步发言、投票、应援与观众动态</p>
                    </div>
                  )
                ) : (
                  <>
                    {history.map((record, index) => (
                      <SpeechCard key={`${record?.round ?? 'r'}-${index}`} record={record} />
                    ))}

                    {live && <LiveSpeech live={live} />}

                    {history.length === 0 && !live && (
                      offline ? (
                        <div className="arena-state arena-state-error">
                          <div className="arena-state-icon" aria-hidden="true">
                            <ArenaIcon name="alert" size={30} />
                          </div>
                          <h3>实时连接已断开</h3>
                          <p>房间可能已被删除，或后端服务暂时不可用。当前无法继续接收实时更新，可尝试重连或返回大厅。</p>
                          <div className="arena-state-actions">
                            <button
                              type="button"
                              className="arena-btn arena-btn-primary"
                              onClick={handleRetryConnection}
                              title="重新连接实时房间"
                            >
                              <ArenaIcon name="refresh" size={15} /> 重试连接
                            </button>
                            {typeof onExit === 'function' && (
                              <button type="button" className="arena-btn arena-btn-ghost" onClick={handleBack} title="返回观战大厅">
                                返回大厅
                              </button>
                            )}
                          </div>
                        </div>
                      ) : statusKey === 'ready' ? (
                        <div className="arena-state arena-state-waiting">
                          <div className="arena-state-icon arena-state-icon-waiting" aria-hidden="true">
                            <ArenaIcon name="swords" size={34} />
                          </div>
                          <h3>等待主持人开始</h3>
                          <p>
                            {upcomingSpeaker
                              ? `第 ${upcomingRoundNumber} 轮 · ${upcomingSpeaker} 即将登场。`
                              : '辩手即将登场。'}
                            主持人点击「下一轮」或「自动运行全部」后，正反双方将在这里实时交锋。
                          </p>
                          {canHost ? (
                            <div className="arena-state-actions">
                              <button
                                type="button"
                                className="arena-btn arena-btn-primary"
                                onClick={() => handleControl('next')}
                                disabled={controlDisabled}
                                title={controlDisabled ? hostDisabledReason : `开始第 ${nextRoundNumber} 轮发言`}
                              >
                                {controlPending === 'next'
                                  ? <><span className="arena-mini-spinner" aria-hidden="true" /> 正在启动…</>
                                  : <><ArenaIcon name="play" size={15} /> 开始第 {nextRoundNumber} 轮</>}
                              </button>
                              <button
                                type="button"
                                className="arena-btn arena-btn-secondary"
                                onClick={() => handleControl('run-all')}
                                disabled={controlDisabled}
                                title={controlDisabled ? hostDisabledReason : '自动连续运行剩余全部轮次'}
                              >
                                {controlPending === 'run-all'
                                  ? <><span className="arena-mini-spinner" aria-hidden="true" /> 正在启动…</>
                                  : <><ArenaIcon name="fast-forward" size={15} /> 自动运行全部</>}
                              </button>
                            </div>
                          ) : (
                            <div className="arena-waiting-dots" role="status">
                              <span className="arena-typing-dots" aria-hidden="true"><i /><i /><i /></span>
                              <em>等待主持人开启第 {nextRoundNumber} 轮…</em>
                            </div>
                          )}
                        </div>
                      ) : statusKey === 'running' ? (
                        <div className="arena-state arena-state-loading">
                          <div className="arena-loading-orbit" aria-hidden="true">
                            <span /><span /><span />
                          </div>
                          <h3>辩手正在准备发言…</h3>
                          <p>{upcomingSpeaker ? `第 ${upcomingRoundNumber} 轮 · ${upcomingSpeaker}` : '发言即将开始'}</p>
                        </div>
                      ) : (
                        <div className="arena-state">
                          <div className="arena-state-icon" aria-hidden="true">
                            <ArenaIcon name="trophy" size={32} />
                          </div>
                          <h3>本场辩论已结束</h3>
                          <p>这场辩论没有留下发言记录，可以返回大厅看看其它房间。</p>
                          {typeof onExit === 'function' && (
                            <div className="arena-state-actions">
                              <button type="button" className="arena-btn arena-btn-secondary" onClick={handleBack} title="返回观战大厅">
                                返回观战大厅
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    )}

                    {history.length > 0 && !live && statusKey === 'ready' && !allRoundsDone && !offline && (
                      <div className="arena-next-hint">
                        <span className="arena-pulse-dot" aria-hidden="true" />
                        {canHost
                          ? `第 ${upcomingRoundNumber} 轮${upcomingSpeaker ? ` · ${upcomingSpeaker}` : ''} 等待开始 —— 在右侧主持控制台继续。`
                          : `等待主持人开始第 ${upcomingRoundNumber} 轮${upcomingSpeaker ? ` · ${upcomingSpeaker}` : ''}…`}
                      </div>
                    )}

                    {offline && history.length > 0 && (
                      <div className="arena-offline-note" role="note">
                        <ArenaIcon name="alert" size={14} />
                        <span>实时连接已断开，当前展示最近一次同步的发言记录；点击上方「重试连接」可恢复直播。</span>
                      </div>
                    )}

                    {history.length > 0 && statusKey === 'finished' && (
                      <div className="arena-end-banner">
                        <div className="arena-end-icon" aria-hidden="true">
                          <ArenaIcon name="trophy" size={22} />
                        </div>
                        <div>
                          <h3>本场辩论已结束</h3>
                          <p>共 {history.length} 轮发言 · 感谢观看，可向上滚动回看全部交锋。</p>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {loaded && !timelineAtBottom && (
                <button
                  type="button"
                  className="arena-jump-latest"
                  onClick={scrollToLatest}
                  title={jumpLabel}
                  aria-label={jumpLabel}
                >
                  <ArenaIcon name="arrow-down" size={15} />
                  <span>回到最新</span>
                  {unseenCount > 0 && <span className="arena-jump-badge">{unseenCount} 条新发言</span>}
                  {liveUnseen && (
                    <span className="arena-jump-badge is-live">
                      <span className="arena-pulse-dot" aria-hidden="true" />
                      正在发言
                    </span>
                  )}
                </button>
              )}
            </section>
          </main>

          {/* ===== 右侧互动栏 ===== */}
          <aside className="arena-side" aria-label="互动与主持">
            {canHost && (
              <section className="arena-card arena-host" aria-label="主持控制台">
                <div className="arena-card-head">
                  <h2 className="arena-card-title">
                    <ArenaIcon name="sliders" size={15} />
                    主持控制台
                  </h2>
                  <span className="arena-host-chip">仅主持人可见</span>
                </div>
                {statusKey === 'finished' ? (
                  <div className="arena-host-done">
                    <ArenaIcon name="trophy" size={18} />
                    <div>
                      <strong>辩论结束</strong>
                      <span>全部轮次已完成，可回看发言记录。</span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="arena-host-actions">
                      <button
                        type="button"
                        className="arena-btn arena-btn-primary arena-host-btn"
                        onClick={() => handleControl('next')}
                        disabled={controlDisabled}
                        title={controlDisabled ? hostDisabledReason : `让下一位辩手开始第 ${nextRoundNumber} 轮发言`}
                        aria-label={`下一轮：开始第 ${nextRoundNumber} 轮发言`}
                      >
                        {controlPending === 'next'
                          ? <><span className="arena-mini-spinner" aria-hidden="true" /> 正在启动…</>
                          : <><ArenaIcon name="play" size={15} /> 下一轮 <span className="arena-btn-tag">第 {nextRoundNumber} 轮</span></>}
                      </button>
                      <button
                        type="button"
                        className="arena-btn arena-btn-secondary arena-host-btn"
                        onClick={() => handleControl('run-all')}
                        disabled={controlDisabled}
                        title={controlDisabled ? hostDisabledReason : '自动连续运行剩余全部轮次'}
                        aria-label="自动运行全部剩余轮次"
                      >
                        {controlPending === 'run-all'
                          ? <><span className="arena-mini-spinner" aria-hidden="true" /> 运行中…</>
                          : <><ArenaIcon name="fast-forward" size={15} /> 自动运行全部</>}
                      </button>
                    </div>
                    <p className="arena-host-hint">
                      {statusKey === 'running'
                        ? '辩手正在发言，本轮结束后可继续控制。'
                        : controlPending === 'run-all'
                          ? '自动运行中：将连续完成剩余轮次，可随时回看。'
                          : controlPending === 'next'
                            ? '正在启动本轮发言，稍候…'
                            : connection !== 'connected'
                              ? '实时连接恢复后可控制。'
                              : '准备就绪：点击「下一轮」逐轮推进，或「自动运行全部」连续开赛。'}
                    </p>
                  </>
                )}
              </section>
            )}

            {/* 投票 */}
            <section className="arena-card arena-poll" aria-label="观众投票">
              <div className="arena-card-head">
                <h2 className="arena-card-title">
                  <ArenaIcon name="chart" size={15} />
                  观众投票
                </h2>
                <span className="arena-poll-round">第 {poll.round} 轮</span>
              </div>
              <p className="arena-poll-question">第 {poll.round} 轮 · 你更看好谁？</p>
              <div className="arena-poll-options">
                {['affirmative', 'negative'].map(choice => {
                  const count = choice === 'affirmative' ? poll.affirmative : poll.negative;
                  const pct = votePercent(count, poll.total);
                  const voted = effectiveVote === choice;
                  const otherVoted = Boolean(effectiveVote) && effectiveVote !== choice;
                  const label = choice === 'affirmative' ? '正方' : '反方';
                  return (
                    <button
                      key={choice}
                      type="button"
                      className={`arena-vote-btn arena-vote-btn-${choice}${voted ? ' is-voted' : ''}${otherVoted ? ' is-not-voted' : ''}`}
                      onClick={() => handleVote(choice)}
                      disabled={!loaded || offline || votePending != null}
                      aria-pressed={voted}
                      title={voted ? `已投${label}，点击另一持方可改票` : `投票支持${label}`}
                      aria-label={`投票支持${label}：当前 ${count} 票，占比 ${pct}%${voted ? '，已投' : ''}`}
                    >
                      <span className="arena-vote-top">
                        <span className="arena-vote-side">
                          <span className="arena-vote-side-dot" aria-hidden="true" />
                          {label}
                        </span>
                        <span className="arena-vote-nums">
                          <strong>{count}</strong> 票 <em>{pct}%</em>
                        </span>
                      </span>
                      <span className="arena-vote-bar" aria-hidden="true">
                        <span className="arena-vote-bar-fill" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="arena-vote-foot">
                        {voted
                          ? <><ArenaIcon name="check" size={13} /> 已投{label} · 可改票</>
                          : votePending === choice
                            ? '提交中…'
                            : <><ArenaIcon name="play" size={11} /> 投{label}一票</>}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="arena-poll-foot">
                <span>共 {poll.total} 票</span>
                <span>可改票 · 新轮次自动重置</span>
              </div>
            </section>

            {/* 应援 */}
            <section className="arena-card arena-reactions" aria-label="应援互动">
              <div className="arena-floaters" aria-hidden="true">
                {floaters.map(floater => (
                  <span
                    key={floater.id}
                    className={`arena-floater arena-floater-${floater.tone}`}
                    style={{ left: `${floater.left}%` }}
                  >
                    {floater.icon}
                  </span>
                ))}
              </div>
              <div className="arena-card-head">
                <h2 className="arena-card-title">
                  <ArenaIcon name="sparkles" size={15} />
                  现场应援
                </h2>
                <span className="arena-card-hint">为辩手打 call</span>
              </div>
              <div className="arena-reaction-grid">
                {REACTION_META.map(meta => {
                  const count = reactions[meta.type] || 0;
                  const pending = reactionPending === meta.type;
                  return (
                    <button
                      key={meta.type}
                      type="button"
                      className={`arena-reaction-btn arena-reaction-btn-${meta.tone}${pending ? ' is-pending' : ''}`}
                      onClick={() => handleReaction(meta.type)}
                      disabled={!loaded || offline || pending}
                      title={`${meta.label}（当前 ${count} 次）`}
                      aria-label={`${meta.label}，当前 ${count} 次`}
                    >
                      <span className="arena-reaction-icon">
                        <ArenaIcon name={meta.icon} size={18} />
                      </span>
                      <span className="arena-reaction-label">{meta.label}</span>
                      <span className="arena-reaction-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 聊天 */}
            <section className="arena-card arena-chat" aria-label="直播聊天">
              <div className="arena-card-head">
                <h2 className="arena-card-title">
                  <ArenaIcon name="chat" size={15} />
                  直播聊天
                  <span className="arena-chat-count">{chat.length}</span>
                </h2>
                <span className="arena-card-hint">
                  <ArenaIcon name="users" size={12} /> {viewersCount} 人在线
                </span>
              </div>

              <div className="arena-chat-name-row">
                <label className="arena-chat-name-label" htmlFor="arena-chat-name">昵称</label>
                <input
                  id="arena-chat-name"
                  className="arena-chat-name-input"
                  type="text"
                  value={chatName}
                  maxLength={20}
                  onChange={e => setChatName(e.target.value)}
                  onBlur={applyChatName}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      applyChatName();
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="观众"
                  aria-label="聊天昵称，1 到 20 字；回车或失焦生效"
                  title="昵称 1–20 字，回车或失焦生效（会重新连接以更新在线观众名）"
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className={`arena-chat-name-hint${chatNameDirty ? ' is-dirty' : ''}`}>
                  {chatNameDirty ? '回车生效' : '对外显示'}
                </span>
              </div>

              <div className="arena-chat-body">
                <div
                  className="arena-chat-list"
                  ref={chatListRef}
                  onScroll={handleChatScroll}
                  role="log"
                  aria-label="聊天消息（最近 100 条）"
                  tabIndex={0}
                >
                  {chat.length === 0 ? (
                    <div className="arena-chat-empty">
                      <ArenaIcon name="chat" size={22} />
                      <span>还没有人说话，来抢个沙发吧～</span>
                    </div>
                  ) : (
                    chat.map((message, index) => {
                      const mine = Boolean(message?.viewerId) && message.viewerId === viewerId;
                      const name = message?.name || '观众';
                      const time = formatClock(message?.at);
                      return (
                        <div
                          key={message?.id || `${name}-${index}-${message?.at || ''}`}
                          className={`arena-chat-msg${mine ? ' is-me' : ''}`}
                        >
                          <div className="arena-chat-msg-head">
                            <span className="arena-chat-author">{name}</span>
                            {mine && <span className="arena-chat-me">我</span>}
                            {time && <span className="arena-chat-time">{time}</span>}
                          </div>
                          <div className="arena-chat-text">{message?.text || ''}</div>
                        </div>
                      );
                    })
                  )}
                </div>
                {chatNew && (
                  <button
                    type="button"
                    className="arena-chat-jump"
                    onClick={scrollChatToBottom}
                    title="查看最新聊天"
                    aria-label="查看最新聊天消息"
                  >
                    <ArenaIcon name="arrow-down" size={13} /> 新消息
                  </button>
                )}
              </div>

              <form
                className="arena-chat-form"
                onSubmit={e => {
                  e.preventDefault();
                  handleChatSend();
                }}
              >
                <div className="arena-chat-input-wrap">
                  <input
                    className="arena-chat-input"
                    type="text"
                    value={chatText}
                    maxLength={MAX_CHAT_LEN}
                    onChange={e => setChatText(e.target.value)}
                    placeholder={offline ? '连接已断开，重连后可继续聊天…' : loaded ? '说点什么…（Enter 发送）' : '连接中…'}
                    aria-label="聊天内容，最多 200 字，Enter 发送"
                    title="最多 200 字，Enter 发送"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={!loaded || offline}
                  />
                  <span className={`arena-chat-counter${chatText.length >= MAX_CHAT_LEN ? ' is-full' : ''}`}>
                    {chatText.length}/{MAX_CHAT_LEN}
                  </span>
                </div>
                <button
                  type="submit"
                  className="arena-chat-send"
                  disabled={!loaded || offline || chatSending || !chatText.trim()}
                  title="发送聊天消息（Enter）"
                  aria-label="发送聊天消息"
                >
                  {chatSending ? <span className="arena-mini-spinner" aria-hidden="true" /> : <ArenaIcon name="send" size={15} />}
                  <span>发送</span>
                </button>
              </form>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
