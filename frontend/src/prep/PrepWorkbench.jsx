import { useCallback, useEffect, useRef, useState } from 'react';
import './prep.css';
import * as prepApi from './prepApi';
import {
  TAB_META,
  avatarClass,
  buildLaunchMaterials,
  copyText,
  debateTypeLabel,
  ensureMemberIdentity,
  formatClock,
  initialOf,
  readCurrentRoomId,
  saveCurrentRoomId,
  saveMemberName,
  sideLabel,
} from './prepUtils';
import { useNotices } from './usePrepNotices';
import { PrepIcon, PrepModal, PrepNotices, PrepSpinner } from './PrepUi';
import PrepEntry from './PrepEntry';
import PrepRoomPanel from './PrepRoomPanel';
import PrepSidebar from './PrepSidebar';
import PrepGuide from './PrepGuide';
import PrepOutline from './PrepOutline';
import PrepEvidence from './PrepEvidence';
import PrepMaterials from './PrepMaterials';
import PrepValidation from './PrepValidation';

const POLL_INTERVAL_MS = 8000;

/**
 * 备赛工作台（独立前端模块）。
 *
 * 导出：默认导出 PrepWorkbench({ modelConfig, onLaunchDebate })
 * - modelConfig: { baseURL, model, apiKey }，透传给 outline / evidence-suggestions 请求；
 *   缺失时页面给出非阻塞提示（后端 mock/演示模式下仍可生成）。
 * - onLaunchDebate({ topic, materials }): materials = [{ title, content, url, origin: 'prep' }]，
 *   由 App 负责创建辩论并进入竞技场；可返回 Promise，失败会被本组件捕获并提示。
 *
 * 持久化：localStorage 使用 prep_member_id / prep_member_name / prep_current_room（由 prepUtils 管理）。
 * 数据来源：/api/prep/** 与只读的 /api/debate/list、/api/debate/:id。
 */
export default function PrepWorkbench({ modelConfig, onLaunchDebate }) {
  const { notices, notify, dismiss } = useNotices();

  /* ---------- 成员身份（localStorage 持久化） ---------- */
  const [identity] = useState(() => ensureMemberIdentity());
  const memberId = identity.memberId;
  const [memberName, setMemberName] = useState(identity.memberName);

  /* ---------- 房间与引导状态 ---------- */
  const [phase, setPhase] = useState(() => (readCurrentRoomId() ? 'booting' : 'entry')); // booting | entry | room
  const [room, setRoom] = useState(null);
  const [guide, setGuide] = useState(null);
  const [guideLoading, setGuideLoading] = useState(false);
  const [guideError, setGuideError] = useState('');
  const [tab, setTab] = useState('guide');
  const [focus, setFocus] = useState(null);

  const [roomPanelOpen, setRoomPanelOpen] = useState(false);
  const [entryMode, setEntryMode] = useState('create');
  const [entryCode, setEntryCode] = useState('');
  const [entryBackToRoom, setEntryBackToRoom] = useState(false);

  const [launchConfirm, setLaunchConfirm] = useState(false);
  const [launching, setLaunching] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [copyState, setCopyState] = useState(false);

  // 先取出标量，供回调依赖使用（避免依赖整个 room 对象导致频繁重建）
  const activeRoomId = room?.id || '';
  const activeRoomCode = room?.code || '';

  /* ---------- refs（竞态保护 / 滚动定位） ---------- */
  const rootRef = useRef(null);
  const mainRef = useRef(null);
  const activeRoomIdRef = useRef('');
  const syncVersionRef = useRef(0);
  const guideSeqRef = useRef(0);

  useEffect(() => {
    activeRoomIdRef.current = room?.id || '';
  }, [room?.id]);

  /* ============================ 引导加载 ============================ */
  const loadGuide = useCallback(async (roomId, { silent = false } = {}) => {
    if (!roomId) return;
    const seq = guideSeqRef.current + 1;
    guideSeqRef.current = seq;
    if (!silent) {
      setGuideLoading(true);
      setGuideError('');
    }
    try {
      const res = await prepApi.getPrepGuide(roomId);
      if (guideSeqRef.current !== seq) return;
      setGuide(res?.guide || null);
      setGuideError('');
    } catch (err) {
      if (guideSeqRef.current !== seq) return;
      // 静默轮询失败不打扰用户；手动重试/首次加载失败时展示错误
      if (!silent) setGuideError(err?.message || '加载备赛引导失败，请重试。');
    } finally {
      if (guideSeqRef.current === seq && !silent) setGuideLoading(false);
    }
  }, []);

  /* ============================ 进入 / 离开 / 房间失效 ============================ */
  const enterRoom = useCallback(
    (nextRoom, options = {}) => {
      const { source = 'switch' } = options;
      if (!nextRoom || !nextRoom.id) return;
      syncVersionRef.current += 1;
      guideSeqRef.current += 1;
      activeRoomIdRef.current = nextRoom.id;
      setRoom(nextRoom);
      setGuide(null);
      setGuideError('');
      setGuideLoading(false);
      setTab('guide');
      setFocus(null);
      setPhase('room');
      setRoomPanelOpen(false);
      setLaunchConfirm(false);
      setEntryBackToRoom(false);
      setEntryMode('create');
      setEntryCode('');
      saveCurrentRoomId(nextRoom.id);
      setLastSyncedAt(new Date());
      loadGuide(nextRoom.id);
      if (source === 'create') {
        notify('success', `房间已创建，邀请码 ${nextRoom.code || '—'}，分享给队友即可一起备赛。`);
      } else if (source === 'join') {
        notify('success', `已进入房间「${nextRoom.name || nextRoom.topic || '备赛房间'}」。`);
      } else if (source === 'restore') {
        notify('info', `已恢复上次的备赛房间「${nextRoom.name || nextRoom.topic || '备赛房间'}」。`);
      } else {
        notify('success', `已切换到「${nextRoom.name || nextRoom.topic || '备赛房间'}」。`);
      }
    },
    [loadGuide, notify],
  );

  const resetToEntry = useCallback(() => {
    syncVersionRef.current += 1;
    guideSeqRef.current += 1;
    activeRoomIdRef.current = '';
    saveCurrentRoomId('');
    setRoom(null);
    setGuide(null);
    setGuideError('');
    setGuideLoading(false);
    setPhase('entry');
    setEntryMode('create');
    setEntryCode('');
    setEntryBackToRoom(false);
    setRoomPanelOpen(false);
    setLaunchConfirm(false);
    setTab('guide');
    setFocus(null);
    setSyncing(false);
  }, []);

  const leaveRoom = useCallback(() => {
    resetToEntry();
    notify('info', '已离开房间。房间与资料仍然保留，可从「我的备赛房间」或邀请码重新进入。');
  }, [resetToEntry, notify]);

  const handleRoomGone = useCallback(() => {
    resetToEntry();
    notify('info', '当前备赛房间已不存在（可能已被删除），已返回房间入口。');
  }, [resetToEntry, notify]);

  /* ============================ 启动恢复上次房间 ============================ */
  useEffect(() => {
    const savedId = readCurrentRoomId();
    if (!savedId) return undefined;
    let cancelled = false;
    prepApi
      .getPrepRoom(savedId)
      .then((res) => {
        if (cancelled) return;
        if (!res || !res.room) throw new Error('后端未返回房间信息。');
        enterRoom(res.room, { source: 'restore' });
      })
      .catch((err) => {
        if (cancelled) return;
        saveCurrentRoomId('');
        setPhase('entry');
        if (err?.status === 404) {
          notify('info', '上次的备赛房间已不存在，已返回房间入口，可重新创建或加入。');
        } else {
          notify('error', `恢复上次房间失败：${err?.message || '请稍后重试。'}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enterRoom, notify]);

  /* ============================ 房间数据同步（静默轮询 + 手动刷新） ============================ */
  const refreshRoom = useCallback(
    async ({ silent = true, withGuide = false } = {}) => {
      const rid = activeRoomIdRef.current;
      if (!rid) return null;
      const version = syncVersionRef.current + 1;
      syncVersionRef.current = version;
      if (!silent) setSyncing(true);
      try {
        const res = await prepApi.getPrepRoom(rid);
        if (syncVersionRef.current !== version) return null; // 已被更新的请求/本地修改取代
        const next = res?.room;
        if (next && next.id === rid) {
          setRoom((prev) => (prev && prev.id !== next.id ? prev : next));
          setLastSyncedAt(new Date());
        }
        if (withGuide) loadGuide(rid, { silent: true });
        return next || null;
      } catch (err) {
        if (syncVersionRef.current !== version) return null;
        if (err?.status === 404) {
          if (activeRoomIdRef.current === rid) handleRoomGone();
          return null;
        }
        if (!silent) notify('error', `刷新失败：${err?.message || '请稍后重试。'}`);
        return null;
      } finally {
        if (!silent) setSyncing(false);
      }
    },
    [handleRoomGone, loadGuide, notify],
  );

  // 每 8s 静默同步房间 + 引导；页面不可见时跳过，回到页面时立即补一次
  useEffect(() => {
    if (phase !== 'room') return undefined;
    const rid = room?.id;
    if (!rid) return undefined;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (activeRoomIdRef.current !== rid) return;
      refreshRoom({ silent: true, withGuide: true });
    };
    const interval = setInterval(tick, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [phase, room?.id, refreshRoom]);

  const handleManualRefresh = useCallback(async () => {
    if (syncing) return;
    const next = await refreshRoom({ silent: false, withGuide: true });
    if (next) notify('success', '已同步最新房间数据与引导。');
  }, [syncing, refreshRoom, notify]);

  /** 子组件的写操作返回最新 room 时调用：立即应用并静默刷新引导 */
  const commitRoom = useCallback(
    (nextRoom) => {
      if (!nextRoom || !nextRoom.id) return;
      if (nextRoom.id !== activeRoomIdRef.current) return; // 忽略旧房间的迟到响应
      syncVersionRef.current += 1;
      setRoom((prev) => (prev && prev.id !== nextRoom.id ? prev : nextRoom));
      setLastSyncedAt(new Date());
      loadGuide(nextRoom.id, { silent: true });
    },
    [loadGuide],
  );

  /* ============================ 成员身份 / 房间面板 ============================ */
  const handleEntryNameChange = useCallback((name) => {
    saveMemberName(name);
    setMemberName(name);
  }, []);

  const handleRenameMember = useCallback(
    async (newName) => {
      const name = String(newName || '').trim();
      if (!name) throw new Error('昵称不能为空。');
      if (!room || !room.code) throw new Error('当前房间信息不完整，无法修改昵称。');
      // 契约：已是成员再次 join 会更新名字；因此复用 join 接口完成房间内改名
      const res = await prepApi.joinPrepRoom({ code: room.code, memberId, memberName: name });
      if (!res || !res.room) throw new Error('后端未返回更新后的房间信息，请重试。');
      saveMemberName(name);
      setMemberName(name);
      commitRoom(res.room);
      notify('success', `昵称已更新为「${name}」，成员列表与之后的资料署名会使用新昵称。`);
    },
    [room, memberId, commitRoom, notify],
  );

  const handleEnterFromEntry = useCallback(
    (nextRoom, meta = {}) => {
      enterRoom(nextRoom, { source: meta.source || 'switch' });
    },
    [enterRoom],
  );

  const openCreateFromPanel = useCallback(() => {
    setRoomPanelOpen(false);
    setEntryMode('create');
    setEntryCode('');
    setEntryBackToRoom(true);
    setPhase('entry');
  }, []);

  const handleBackToRoom = useCallback(() => {
    setEntryBackToRoom(false);
    setPhase('room');
    if (activeRoomId) loadGuide(activeRoomId, { silent: true });
  }, [activeRoomId, loadGuide]);

  /* ============================ 标签页跳转与聚焦 ============================ */
  const navigate = useCallback((nextTab, target = null) => {
    const valid = TAB_META.some((t) => t.id === nextTab);
    const finalTab = valid ? nextTab : 'guide';
    setTab(finalTab);
    setFocus({ tab: finalTab, target: target || null, ts: Date.now() });
  }, []);

  useEffect(() => {
    if (!focus || phase !== 'room') return undefined;
    const timer = setTimeout(() => {
      const root = rootRef.current;
      if (!root) return;
      const esc = (value) => String(value || '').replace(/["\\]/g, '\\$&');
      const target = focus.target;
      let selector = '';
      if (target?.type === 'argument' && target.id) selector = `[data-prep-argument="${esc(target.id)}"]`;
      else if (target?.type === 'evidence-argument' && target.id) selector = `[data-prep-evidence-group="${esc(target.id)}"]`;
      else if (target?.type === 'material-form') selector = '[data-prep-anchor="material-form"]';
      else if (target?.type === 'roadmap') selector = '[data-prep-anchor="roadmap"]';
      else if (target?.type === 'validation') selector = '[data-prep-anchor="validation-select"]';
      const el = selector ? root.querySelector(selector) : null;
      const scrollTarget = el || mainRef.current;
      if (scrollTarget) scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (el) {
        el.classList.add('prep-focus-flash');
        setTimeout(() => el.classList.remove('prep-focus-flash'), 1800);
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [focus, phase, tab]);

  /* ============================ 邀请码复制 ============================ */
  const handleCopyCode = useCallback(async () => {
    if (!activeRoomCode) return;
    const ok = await copyText(activeRoomCode);
    if (ok) {
      setCopyState(true);
      notify('success', `邀请码 ${activeRoomCode} 已复制，发给队友即可加入。`);
      setTimeout(() => setCopyState(false), 1800);
    } else {
      notify('error', '复制失败，请手动选择邀请码复制。');
    }
  }, [activeRoomCode, notify]);

  /* ============================ 用备赛资料开赛 ============================ */
  const members = Array.isArray(room?.members) ? room.members : [];
  const materialCount = Array.isArray(room?.materials) ? room.materials.length : 0;
  const suggestionCount = Array.isArray(room?.dossier?.evidenceSuggestions) ? room.dossier.evidenceSuggestions.length : 0;
  const reportCount = Array.isArray(room?.validationReports) ? room.validationReports.length : 0;
  const isOwner = members.some((m) => m.id === memberId && m.role === 'owner');
  const visibleMembers = members.slice(0, 4);
  const extraMembers = Math.max(0, members.length - visibleMembers.length);

  const runLaunch = useCallback(async () => {
    if (!room || launching) return;
    if (typeof onLaunchDebate !== 'function') {
      notify('error', '当前未接入“开赛”回调（onLaunchDebate），无法从备赛工作台创建辩论。');
      return;
    }
    const materials = buildLaunchMaterials(room);
    setLaunchConfirm(false);
    setLaunching(true);
    try {
      await onLaunchDebate({ topic: room.topic, materials });
      notify(
        'success',
        materials.length > 0
          ? `已提交开赛请求：${materials.length} 条备赛资料将进入本场资料库，正在进入竞技场…`
          : '已提交开赛请求，正在进入竞技场…',
      );
    } catch (err) {
      notify('error', `开赛失败：${err?.message || '请稍后重试。'}`);
    } finally {
      setLaunching(false);
    }
  }, [room, launching, onLaunchDebate, notify]);

  const handleLaunchClick = useCallback(() => {
    if (launching || !room) return;
    if (typeof onLaunchDebate !== 'function') {
      notify('error', '当前未接入“开赛”回调（onLaunchDebate），无法从备赛工作台创建辩论。');
      return;
    }
    // 无资料时也可开赛：先给出确认提示（模块内 Modal，不使用 alert）
    if (materialCount === 0) {
      setLaunchConfirm(true);
      return;
    }
    runLaunch();
  }, [launching, room, onLaunchDebate, materialCount, notify, runLaunch]);

  /* ============================ 渲染 ============================ */
  return (
    <div className={`prep-root ${phase === 'entry' ? 'is-entry' : ''}`.trim()} ref={rootRef}>
      <PrepNotices notices={notices} onDismiss={dismiss} />

      {phase === 'booting' && (
        <div className="prep-boot" role="status" aria-live="polite">
          <div className="prep-boot-card">
            <div className="prep-brand-mark prep-brand-mark-lg">
              <PrepIcon name="compass" size={22} />
            </div>
            <div className="prep-boot-text">
              <strong>正在恢复上次的备赛房间…</strong>
              <span>如果长时间没有响应，请确认后端服务已启动（默认 http://localhost:3001）。</span>
            </div>
            <PrepSpinner size={18} />
          </div>
        </div>
      )}

      {phase === 'entry' && (
        <PrepEntry
          memberId={memberId}
          memberName={memberName}
          onMemberNameChange={handleEntryNameChange}
          onEnterRoom={handleEnterFromEntry}
          notify={notify}
          initialMode={entryMode}
          initialCode={entryCode}
          onBack={entryBackToRoom && room ? handleBackToRoom : null}
          currentRoomId={room?.id || ''}
        />
      )}

      {phase === 'room' && room && (
        <div className="prep-workspace">
          {/* 工作台头部 */}
          <header className="prep-header">
            <div className="prep-header-main">
              <div className="prep-brand-row">
                <span className="prep-brand-mark">
                  <PrepIcon name="compass" size={17} />
                </span>
                <span className="prep-brand-name">备赛工作台</span>
                <span className="prep-brand-tag">PREP</span>
                <span className="prep-header-sync">
                  <span className={`prep-sync-dot ${syncing ? 'is-syncing' : ''}`} aria-hidden="true" />
                  {syncing ? '同步中…' : lastSyncedAt ? `已同步 ${formatClock(lastSyncedAt)}` : '等待同步'}
                  <button
                    type="button"
                    className="prep-icon-btn prep-icon-btn-sm"
                    onClick={handleManualRefresh}
                    disabled={syncing}
                    title="刷新房间数据与引导"
                    aria-label="刷新房间数据与引导"
                  >
                    <PrepIcon name="refresh" size={13} className={syncing ? 'prep-spin' : ''} />
                  </button>
                </span>
              </div>

              <h1 className="prep-topic" title={room.topic}>
                {room.topic}
              </h1>

              <div className="prep-header-meta">
                <span className={`prep-chip prep-chip-side-${room.side || 'both'}`}>持方 · {sideLabel(room.side)}</span>
                <span className="prep-chip">{room.format || '赛制未设置'}</span>
                <span className="prep-chip">{debateTypeLabel(room.debateType)}</span>
                <span className="prep-header-roomname">
                  <PrepIcon name="users" size={13} /> {room.name || '备赛房间'}
                </span>
                <button
                  type="button"
                  className={`prep-code-btn ${copyState ? 'is-copied' : ''}`.trim()}
                  onClick={handleCopyCode}
                  title="复制邀请码"
                  aria-label={`复制邀请码 ${room.code || ''}`}
                >
                  <PrepIcon name={copyState ? 'check' : 'copy'} size={13} />
                  邀请码 <span className="prep-code-value">{room.code || '—'}</span>
                  <span className="prep-code-action">{copyState ? '已复制' : '复制'}</span>
                </button>
                <button
                  type="button"
                  className="prep-members-btn"
                  onClick={() => setRoomPanelOpen(true)}
                  title="查看成员、切换房间与修改昵称"
                  aria-label={`房间成员 ${members.length} 人，点击查看房间与成员`}
                >
                  <span className="prep-avatar-stack">
                    {visibleMembers.map((m) => (
                      <span
                        key={m.id}
                        className={`prep-avatar prep-avatar-xs prep-avatar-stack-item ${avatarClass(m.id)}`}
                        title={`${m.name || '成员'}${m.id === memberId ? '（我）' : ''}${m.role === 'owner' ? ' · 房主' : ''}`}
                      >
                        {initialOf(m.name)}
                      </span>
                    ))}
                    {extraMembers > 0 && (
                      <span className="prep-avatar prep-avatar-xs prep-avatar-stack-item prep-avatar-more">+{extraMembers}</span>
                    )}
                  </span>
                  <span className="prep-members-text">
                    {members.length} 人{isOwner ? ' · 我是房主' : ''}
                  </span>
                </button>
              </div>
            </div>

            <div className="prep-header-actions">
              <div className="prep-header-actions-secondary">
                <button
                  type="button"
                  className="prep-btn prep-btn-ghost prep-btn-sm"
                  onClick={() => setRoomPanelOpen(true)}
                  title="切换房间、查看成员与邀请队友"
                >
                  <PrepIcon name="swap" size={14} /> 切换房间
                </button>
                <button
                  type="button"
                  className="prep-btn prep-btn-ghost prep-btn-sm"
                  onClick={leaveRoom}
                  title="离开当前房间（房间与资料保留，可重新进入）"
                >
                  <PrepIcon name="logout" size={14} /> 离开
                </button>
              </div>
              <button
                type="button"
                className="prep-btn prep-btn-primary prep-btn-launch"
                onClick={handleLaunchClick}
                disabled={launching}
                title="把本房间共享资料带入竞技场，创建一场辩论并进入竞技场"
              >
                {launching ? (
                  <>
                    <PrepSpinner size={14} /> 正在开赛…
                  </>
                ) : (
                  <>
                    <PrepIcon name="play" size={15} /> 用备赛资料开赛
                    <span className="prep-launch-count">{materialCount} 条资料</span>
                  </>
                )}
              </button>
            </div>
          </header>

          <div className="prep-body">
            {/* 左侧引导摘要（桌面 sticky；≤960px 纵向堆叠） */}
            <PrepSidebar
              room={room}
              guide={guide}
              guideLoading={guideLoading}
              guideError={guideError}
              onNavigate={navigate}
              onRetry={() => loadGuide(room.id)}
            />

            {/* 主区标签页 */}
            <main className="prep-main" ref={mainRef}>
              <nav className="prep-tabs" role="tablist" aria-label="备赛工作台标签页">
                {TAB_META.map((t) => {
                  const count =
                    t.id === 'evidence' ? suggestionCount : t.id === 'materials' ? materialCount : t.id === 'validation' ? reportCount : 0;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`prep-tab ${active ? 'is-active' : ''}`}
                      onClick={() => navigate(t.id)}
                    >
                      <PrepIcon name={t.icon} size={15} />
                      {t.label}
                      {count > 0 && <span className="prep-tab-count">{count}</span>}
                    </button>
                  );
                })}
              </nav>

              <div className="prep-tab-body" role="tabpanel">
                {tab === 'guide' && (
                  <PrepGuide
                    guide={guide}
                    loading={guideLoading}
                    error={guideError}
                    onRetry={() => loadGuide(room.id)}
                    onNavigate={navigate}
                    notify={notify}
                  />
                )}
                {tab === 'outline' && (
                  <PrepOutline
                    room={room}
                    modelConfig={modelConfig}
                    memberId={memberId}
                    notify={notify}
                    onRoomUpdate={commitRoom}
                    onNavigate={navigate}
                  />
                )}
                {tab === 'evidence' && (
                  <PrepEvidence
                    room={room}
                    modelConfig={modelConfig}
                    memberId={memberId}
                    notify={notify}
                    onRoomUpdate={commitRoom}
                    onNavigate={navigate}
                    onRefresh={handleManualRefresh}
                    syncing={syncing}
                  />
                )}
                {tab === 'materials' && (
                  <PrepMaterials
                    room={room}
                    memberId={memberId}
                    notify={notify}
                    onRoomUpdate={commitRoom}
                    onRefresh={handleManualRefresh}
                    syncing={syncing}
                    lastSyncedAt={lastSyncedAt}
                    onNavigate={navigate}
                  />
                )}
                {tab === 'validation' && (
                  <PrepValidation
                    room={room}
                    memberId={memberId}
                    notify={notify}
                    onRoomUpdate={commitRoom}
                    onNavigate={navigate}
                    onLaunch={handleLaunchClick}
                  />
                )}
              </div>
            </main>
          </div>
        </div>
      )}

      {/* 房间与成员面板 */}
      {phase === 'room' && room && roomPanelOpen && (
        <PrepRoomPanel
          room={room}
          memberId={memberId}
          memberName={memberName}
          onClose={() => setRoomPanelOpen(false)}
          onEnterRoom={handleEnterFromEntry}
          onRenameMember={handleRenameMember}
          onLeave={leaveRoom}
          onCreateNew={openCreateFromPanel}
          notify={notify}
        />
      )}

      {/* 无资料开赛确认 */}
      <PrepModal
        open={launchConfirm}
        onClose={() => {
          if (!launching) setLaunchConfirm(false);
        }}
        title="当前还没有共享资料"
        subtitle="可以直接开赛，但本场资料库为空，辩手只能依靠模型自身知识与联网搜索（若已配置）。"
        footer={
          <>
            <button type="button" className="prep-btn prep-btn-ghost" onClick={() => setLaunchConfirm(false)} disabled={launching}>
              先去添加资料
            </button>
            <button type="button" className="prep-btn prep-btn-primary" onClick={runLaunch} disabled={launching}>
              {launching ? (
                <>
                  <PrepSpinner size={14} /> 正在开赛…
                </>
              ) : (
                <>
                  <PrepIcon name="play" size={14} /> 仍然开赛
                </>
              )}
            </button>
          </>
        }
      >
        <div className="prep-launch-confirm">
          <div className="prep-launch-confirm-row">
            <PrepIcon name="info" size={15} />
            <span>
              辩题：<strong>{room?.topic || '—'}</strong>
            </span>
          </div>
          <div className="prep-launch-confirm-row">
            <PrepIcon name="info" size={15} />
            <span>在「共享资料」添加数据、案例与来源后，辩手才能在发言中引用，验证报告的“备赛资料引用占比”也才有数据。</span>
          </div>
          <div className="prep-launch-confirm-row">
            <PrepIcon name="info" size={15} />
            <span>添加完资料后，再点击「用备赛资料开赛」即可带上资料创建辩论；也可以先去「证据检索」一键检索入库。</span>
          </div>
        </div>
      </PrepModal>
    </div>
  );
}
