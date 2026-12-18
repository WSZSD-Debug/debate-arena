import { useEffect, useRef, useState } from 'react';
import ArenaIcon from './ArenaIcons';
import {
  formatRoomTime,
  formatUpdatedAt,
  normalizeName,
  normalizeStatus,
  readStoredViewerName,
  statusMeta,
  writeStoredViewerName,
} from './arenaUtils';
import { getRooms, joinRoom } from '../services/api';
import './arena.css';

const POLL_INTERVAL = 5000;

function roomProgress(room) {
  const total = Number(room?.totalRounds);
  const current = Number(room?.currentRound);
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
  const safeCurrent = Number.isFinite(current) && current > 0 ? current : 0;
  const clamped = safeTotal > 0 ? Math.min(safeCurrent, safeTotal) : safeCurrent;
  const pct = safeTotal > 0 ? Math.min(100, Math.round((clamped / safeTotal) * 100)) : 0;
  return { total: safeTotal, current: clamped, pct };
}

function roomStatusHint(statusKey) {
  if (statusKey === 'running') return '正在交锋 · 实时直播';
  if (statusKey === 'finished') return '已结束 · 仍可进入回看';
  return '等待主持人开始';
}

/**
 * 观战大厅（默认导出）。
 *
 * @param {Object} props
 * @param {string} [props.initialCode] 分享链接（/?room=CODE）带来的房间码，挂载时预填并聚焦。
 * @param {(session: { roomId: string, code: string, viewerId: string, name: string, hostToken: undefined }) => void} props.onEnter
 *        加入成功后回调；由 App 切换到 ArenaRoom。
 */
export default function ArenaHall({ initialCode, onEnter }) {
  const initial = initialCode ? String(initialCode).trim() : '';
  const [code, setCode] = useState(initial);
  const [nickname, setNickname] = useState(() => readStoredViewerName());
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [listError, setListError] = useState(null);
  const [joinError, setJoinError] = useState(null);
  const [cardError, setCardError] = useState(null);
  const [joining, setJoining] = useState(null);
  const mountedRef = useRef(true);

  // 初次加载 + 每 5 秒静默轮询（页面不可见时跳过）
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const data = await getRooms();
        if (cancelled) return;
        setRooms(Array.isArray(data?.rooms) ? data.rooms : []);
        setLastUpdated(new Date());
        setListError(null);
        setLoading(false);
      } catch (e) {
        if (cancelled) return;
        setLoading(false);
        setListError(prev => prev || (e?.message || '加载房间列表失败，请稍后重试'));
      }
    };
    load();
    const timer = setInterval(load, POLL_INTERVAL);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const data = await getRooms();
      if (!mountedRef.current) return;
      setRooms(Array.isArray(data?.rooms) ? data.rooms : []);
      setLastUpdated(new Date());
      setListError(null);
    } catch (e) {
      if (!mountedRef.current) return;
      setListError(e?.message || '刷新房间列表失败，请稍后重试');
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  };

  const handleNicknameChange = value => {
    setNickname(value);
    writeStoredViewerName(value);
  };

  const doJoin = async (rawCode, source) => {
    const targetCode = String(rawCode || '').trim();
    if (!targetCode) {
      if (source === 'form') setJoinError('请输入房间码');
      return;
    }
    if (joining) return;
    const name = normalizeName(nickname, '观众');
    if (source === 'form') setJoinError(null);
    setCardError(null);
    setJoining(source === 'form' ? 'form' : targetCode);
    try {
      const res = await joinRoom({ code: targetCode, name });
      const session = res?.session;
      if (!session || !session.roomId) {
        throw new Error('加入房间失败：服务端未返回会话信息');
      }
      const finalName = normalizeName(session.name || name, '观众');
      setNickname(finalName);
      writeStoredViewerName(finalName);
      if (typeof onEnter === 'function') {
        onEnter({
          roomId: session.roomId,
          code: session.code || targetCode,
          viewerId: session.viewerId,
          name: finalName,
          hostToken: undefined,
        });
      }
    } catch (e) {
      const message = e?.message || '加入房间失败，请稍后重试';
      if (source === 'form') setJoinError(message);
      else setCardError({ code: targetCode, message });
    } finally {
      if (mountedRef.current) setJoining(null);
    }
  };

  const handleSubmit = event => {
    event.preventDefault();
    doJoin(code, 'form');
  };

  const targetCode = initial.toUpperCase();
  const runningCount = rooms.filter(room => normalizeStatus(room?.status) === 'running').length;
  const onlineTotal = rooms.reduce((sum, room) => {
    const n = Number(room?.viewerCount);
    return sum + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);
  const showSkeleton = loading && rooms.length === 0;
  const showInitialError = !loading && rooms.length === 0 && Boolean(listError);
  const showEmpty = !loading && rooms.length === 0 && !listError;
  const joiningAny = joining != null;

  return (
    <div className="arena-hall">
      <div className="arena-hall-inner">
        {/* ===== 大厅头图 ===== */}
        <header className="arena-hall-hero">
          <div className="arena-hall-hero-main">
            <div className="arena-hall-kicker">
              <span className="arena-hall-kicker-badge">
                <ArenaIcon name="swords" size={14} />
                竞技场实时观战
              </span>
              <span className="arena-hall-kicker-en">DEBATE ARENA · LIVE SPECTATOR</span>
            </div>
            <h1 className="arena-hall-title">观战大厅</h1>
            <p className="arena-hall-sub">
              选择一场辩论进入实时对战房间：围观 AI 辩手交锋，为支持的持方投票应援，与全场观众一起刷屏。
            </p>
          </div>
          <div className="arena-hall-hero-stats" aria-label="大厅概览">
            <div className="arena-hall-stat">
              <span className="arena-hall-stat-num">{showSkeleton ? '—' : rooms.length}</span>
              <span className="arena-hall-stat-label">观战房间</span>
            </div>
            <div className="arena-hall-stat is-live">
              <span className="arena-hall-stat-num">
                {runningCount > 0 && <span className="arena-pulse-dot" aria-hidden="true" />}
                {showSkeleton ? '—' : runningCount}
              </span>
              <span className="arena-hall-stat-label">正在进行</span>
            </div>
            <div className="arena-hall-stat">
              <span className="arena-hall-stat-num">{showSkeleton ? '—' : onlineTotal}</span>
              <span className="arena-hall-stat-label">在线观众</span>
            </div>
          </div>
        </header>

        <div className="arena-hall-grid">
          {/* ===== 左：加入观战 ===== */}
          <aside className="arena-hall-aside">
            <form className="arena-hall-join" onSubmit={handleSubmit} aria-label="输入房间码加入观战">
              <div className="arena-hall-join-head">
                <div className="arena-hall-join-icon" aria-hidden="true">
                  <ArenaIcon name="swords" size={22} />
                </div>
                <div>
                  <h2 className="arena-hall-join-title">输入房间码加入观战</h2>
                  <p className="arena-hall-join-desc">收到主持人分享的房间码或观战链接？在这里进入实时对战房间。</p>
                </div>
              </div>

              {initial && (
                <div className="arena-hall-share-hint">
                  <ArenaIcon name="link" size={14} />
                  <span>已从分享链接预填房间码 <code>{initial}</code></span>
                </div>
              )}

              <label className="arena-field" htmlFor="arena-hall-code">
                <span className="arena-field-label">
                  房间码 <em>6 位字母数字，也支持粘贴房间号</em>
                </span>
                <div className="arena-input-wrap">
                  <ArenaIcon name="hash" size={16} />
                  <input
                    id="arena-hall-code"
                    className="arena-input"
                    type="text"
                    value={code}
                    onChange={e => setCode(e.target.value)}
                    placeholder="例如 ABC123"
                    maxLength={64}
                    autoFocus={Boolean(initial)}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-label="房间码"
                  />
                  {code && (
                    <button
                      type="button"
                      className="arena-input-clear"
                      onClick={() => setCode('')}
                      title="清空房间码"
                      aria-label="清空房间码"
                    >
                      <ArenaIcon name="close" size={14} />
                    </button>
                  )}
                </div>
              </label>

              <label className="arena-field" htmlFor="arena-hall-name">
                <span className="arena-field-label">
                  昵称 <em>1–20 字，留空则显示「观众」</em>
                </span>
                <div className="arena-input-wrap">
                  <ArenaIcon name="users" size={16} />
                  <input
                    id="arena-hall-name"
                    className="arena-input"
                    type="text"
                    value={nickname}
                    onChange={e => handleNicknameChange(e.target.value)}
                    placeholder="观众"
                    maxLength={20}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="观战昵称，最多 20 字"
                  />
                  <span className="arena-input-counter">{nickname.length}/20</span>
                </div>
              </label>

              {joinError && (
                <div className="arena-error" role="alert">
                  <ArenaIcon name="alert" size={16} />
                  <span className="arena-error-text">{joinError}</span>
                  <span className="arena-error-actions">
                    <button
                      type="button"
                      className="arena-error-close"
                      onClick={() => setJoinError(null)}
                      title="关闭错误提示"
                      aria-label="关闭错误提示"
                    >
                      <ArenaIcon name="close" size={15} />
                    </button>
                  </span>
                </div>
              )}

              <button
                type="submit"
                className="arena-btn arena-btn-primary arena-hall-join-submit"
                disabled={joining === 'form' || joiningAny || !code.trim()}
                title={!code.trim() ? '请先输入房间码' : '加入观战房间'}
                aria-label="进入观战"
              >
                {joining === 'form'
                  ? <><span className="arena-mini-spinner" aria-hidden="true" /> 正在进入…</>
                  : <><ArenaIcon name="arrow-right" size={16} /> 进入观战</>}
              </button>

              <p className="arena-hall-join-tip">
                进入后可投票、应援、聊天；主持人会在房间内控制「下一轮」。
              </p>

              <div className="arena-hall-steps" aria-label="观战步骤">
                <div className="arena-hall-step">
                  <span className="arena-hall-step-num">1</span>
                  <span>输入房间码，或在右侧房间列表中直接选择</span>
                </div>
                <div className="arena-hall-step">
                  <span className="arena-hall-step-num">2</span>
                  <span>填一个昵称，让全场观众和主持人看到你</span>
                </div>
                <div className="arena-hall-step">
                  <span className="arena-hall-step-num">3</span>
                  <span>进入房间：投票、应援、聊天，实时围观交锋</span>
                </div>
              </div>
            </form>

            <div className="arena-hall-notes">
              <div className="arena-hall-note">
                <ArenaIcon name="sparkles" size={14} />
                <span>没有找到想看的房间？在「AI 辩论」中创建一场辩论后，房间会自动出现在这里；把房间码或观战链接分享给观众即可。</span>
              </div>

              <div className="arena-hall-tips" aria-label="观战小贴士">
                <div className="arena-hall-tips-head">
                  <ArenaIcon name="flame" size={14} />
                  观战小贴士
                </div>
                <ul className="arena-hall-tips-list">
                  <li>
                    <ArenaIcon name="chart" size={13} />
                    <span><b>投票</b>：每轮开始自动重置，可随时改票反超。</span>
                  </li>
                  <li>
                    <ArenaIcon name="sparkles" size={13} />
                    <span><b>应援</b>：正方 / 反方 / 精彩，点击即飘屏；同类型 300ms 内只计一次。</span>
                  </li>
                  <li>
                    <ArenaIcon name="chat" size={13} />
                    <span><b>聊天</b>：最多 200 字，Enter 发送；600ms 内只能发一条。</span>
                  </li>
                  <li>
                    <ArenaIcon name="sliders" size={13} />
                    <span><b>主持</b>：主持人可控制「下一轮 / 自动运行全部」，观众看不到控制台。</span>
                  </li>
                  <li>
                    <ArenaIcon name="trophy" size={13} />
                    <span><b>回看</b>：已结束的房间仍可进入，回看全部发言、引用来源与编造引用警示。</span>
                  </li>
                </ul>
              </div>
            </div>
          </aside>

          {/* ===== 右：房间列表 ===== */}
          <section className="arena-hall-rooms" aria-label="观战房间列表">
            <div className="arena-hall-rooms-head">
              <div className="arena-hall-rooms-title-row">
                <h2 className="arena-hall-rooms-title">
                  <ArenaIcon name="radio" size={17} />
                  观战房间
                  <span className="arena-hall-rooms-count">{rooms.length}</span>
                </h2>
                <div className="arena-hall-rooms-actions">
                  <span className="arena-hall-rooms-updated">
                    {lastUpdated ? `更新于 ${formatUpdatedAt(lastUpdated)}` : '每 5 秒自动刷新'}
                  </span>
                  <button
                    type="button"
                    className={`arena-refresh-btn${refreshing ? ' is-spinning' : ''}`}
                    onClick={handleRefresh}
                    disabled={refreshing}
                    title="立即刷新房间列表"
                    aria-label="立即刷新房间列表"
                  >
                    <ArenaIcon name="refresh" size={15} />
                    <span>{refreshing ? '刷新中…' : '刷新'}</span>
                  </button>
                </div>
              </div>
              <p className="arena-hall-rooms-sub">
                列表每 5 秒自动更新，按创建时间倒序；已结束的房间仍可进入回看发言记录。
              </p>
            </div>

            {listError && (
              <div className="arena-error arena-hall-list-error" role="alert">
                <ArenaIcon name="alert" size={16} />
                <span className="arena-error-text">
                  {listError}
                  {rooms.length > 0 ? '（当前展示的是上一次成功加载的结果）' : ''}
                </span>
                <span className="arena-error-actions">
                  <button
                    type="button"
                    className="arena-error-action"
                    onClick={handleRefresh}
                    title="重新加载房间列表"
                    aria-label="重新加载房间列表"
                  >
                    <ArenaIcon name="refresh" size={13} /> 重试
                  </button>
                  <button
                    type="button"
                    className="arena-error-close"
                    onClick={() => setListError(null)}
                    title="关闭错误提示"
                    aria-label="关闭错误提示"
                  >
                    <ArenaIcon name="close" size={15} />
                  </button>
                </span>
              </div>
            )}

            {showSkeleton && (
              <div className="arena-rooms-grid" aria-hidden="true">
                {[0, 1, 2].map(index => (
                  <div key={index} className="arena-roomcard arena-roomcard-skeleton">
                    <div className="arena-skeleton-line is-short" />
                    <div className="arena-skeleton-line is-title" />
                    <div className="arena-skeleton-line is-title is-narrow" />
                    <div className="arena-skeleton-line is-meta" />
                    <div className="arena-skeleton-line is-bar" />
                  </div>
                ))}
              </div>
            )}

            {showInitialError && (
              <div className="arena-hall-empty">
                <div className="arena-hall-empty-icon is-error" aria-hidden="true">
                  <ArenaIcon name="alert" size={30} />
                </div>
                <h3>房间列表加载失败</h3>
                <p>{listError}</p>
                <div className="arena-hall-empty-actions">
                  <button
                    type="button"
                    className="arena-btn arena-btn-primary"
                    onClick={handleRefresh}
                    disabled={refreshing}
                    title="重新加载房间列表"
                  >
                    {refreshing
                      ? <><span className="arena-mini-spinner" aria-hidden="true" /> 加载中…</>
                      : <><ArenaIcon name="refresh" size={15} /> 重新加载</>}
                  </button>
                </div>
                <p className="arena-hall-empty-tip">也可以直接在左侧输入房间码加入观战。</p>
              </div>
            )}

            {showEmpty && (
              <div className="arena-hall-empty">
                <div className="arena-hall-empty-icon" aria-hidden="true">
                  <ArenaIcon name="swords" size={30} />
                </div>
                <h3>暂无观战房间</h3>
                <p>还没有正在进行的辩论。在「AI 辩论」中创建一场辩论后，房间会自动出现在这里。</p>
                <div className="arena-hall-empty-actions">
                  <button
                    type="button"
                    className="arena-btn arena-btn-secondary"
                    onClick={handleRefresh}
                    disabled={refreshing}
                    title="刷新房间列表"
                  >
                    {refreshing
                      ? <><span className="arena-mini-spinner" aria-hidden="true" /> 刷新中…</>
                      : <><ArenaIcon name="refresh" size={15} /> 刷新列表</>}
                  </button>
                </div>
                <p className="arena-hall-empty-tip">已经拿到房间码？直接在左侧输入即可加入观战。</p>
              </div>
            )}

            {rooms.length > 0 && (
              <div className="arena-rooms-grid">
                {rooms.map((room, index) => {
                  const roomKey = room?.id || room?.code || `room-${index}`;
                  const joinCode = room?.code || room?.id || '';
                  const statusKey = normalizeStatus(room?.status);
                  const meta = statusMeta(room?.status);
                  const progress = roomProgress(room);
                  const viewersNum = Number(room?.viewerCount);
                  const viewersSafe = Number.isFinite(viewersNum) && viewersNum > 0 ? viewersNum : 0;
                  const topic = room?.topic || '未命名辩题';
                  const roomCode = room?.code || '—';
                  const createdAt = formatRoomTime(room?.createdAt);
                  const isTarget = Boolean(targetCode) && String(room?.code || '').toUpperCase() === targetCode;
                  const isJoiningThis = joining === joinCode;
                  const errorForThis = cardError && cardError.code === joinCode ? cardError.message : '';
                  return (
                    <article
                      key={roomKey}
                      className={`arena-roomcard arena-roomcard-${statusKey}${isTarget ? ' is-target' : ''}`}
                      aria-label={`房间 ${roomCode}：${topic}`}
                    >
                      <div className="arena-roomcard-top">
                        <span className={`arena-status-badge arena-status-${statusKey}`}>
                          <span className="arena-status-dot" aria-hidden="true" />
                          {meta.label}
                        </span>
                        <span className="arena-roomcard-code" title={`房间码：${roomCode}`}>
                          <ArenaIcon name="hash" size={13} />
                          <code>{roomCode}</code>
                        </span>
                        {isTarget && (
                          <span className="arena-roomcard-target">
                            <ArenaIcon name="link" size={11} /> 分享链接指向
                          </span>
                        )}
                      </div>

                      <h3 className="arena-roomcard-topic" title={topic}>{topic}</h3>

                      <div className="arena-roomcard-meta">
                        <span className="arena-roomcard-meta-item" title="在线观众人数">
                          <ArenaIcon name="users" size={13} />
                          {viewersSafe} 人在线
                        </span>
                        <span className="arena-roomcard-meta-item" title="已完成轮次 / 总轮次">
                          <ArenaIcon name="layers" size={13} />
                          {progress.total > 0 ? `第 ${progress.current} / ${progress.total} 轮` : '轮次待定'}
                        </span>
                        {createdAt && (
                          <span className="arena-roomcard-meta-item" title={`创建时间：${createdAt}`}>
                            <ArenaIcon name="clock" size={13} />
                            {createdAt}
                          </span>
                        )}
                      </div>

                      <div
                        className={`arena-roomcard-progress${statusKey === 'running' ? ' is-running' : ''}`}
                        role="progressbar"
                        aria-label={`房间 ${roomCode} 轮次进度`}
                        aria-valuemin={0}
                        aria-valuemax={progress.total || 0}
                        aria-valuenow={progress.total > 0 ? Math.min(progress.current, progress.total) : 0}
                      >
                        <div className="arena-roomcard-progress-fill" style={{ width: `${progress.pct}%` }} />
                      </div>

                      <div className="arena-roomcard-foot">
                        <span className={`arena-roomcard-hint arena-roomcard-hint-${statusKey}`}>
                          {statusKey === 'running' && <span className="arena-pulse-dot" aria-hidden="true" />}
                          {roomStatusHint(statusKey)}
                        </span>
                        <button
                          type="button"
                          className={`arena-btn arena-roomcard-join${statusKey === 'running' ? ' arena-btn-primary' : ' arena-btn-secondary'}`}
                          onClick={() => doJoin(joinCode, 'card')}
                          disabled={joiningAny || !joinCode}
                          title={statusKey === 'finished' ? '房间已结束，仍可进入回看发言记录' : `进入房间 ${roomCode} 观战`}
                          aria-label={`进入观战：${topic}（房间 ${roomCode}）`}
                        >
                          {isJoiningThis
                            ? <><span className="arena-mini-spinner" aria-hidden="true" /> 进入中…</>
                            : <><ArenaIcon name="arrow-right" size={15} /> 进入观战</>}
                        </button>
                      </div>

                      {errorForThis && (
                        <div className="arena-error arena-roomcard-error" role="alert">
                          <ArenaIcon name="alert" size={15} />
                          <span className="arena-error-text">{errorForThis}</span>
                          <span className="arena-error-actions">
                            <button
                              type="button"
                              className="arena-error-close"
                              onClick={() => setCardError(null)}
                              title="关闭错误提示"
                              aria-label="关闭错误提示"
                            >
                              <ArenaIcon name="close" size={14} />
                            </button>
                          </span>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
