import { Fragment } from 'react';
import ArenaIcon from './ArenaIcons';
import { positionLabelFromId, resolveSide, normalizeStatus } from './arenaUtils';

const SIDE_META = {
  affirmative: { label: '正方', en: 'AFFIRMATIVE', char: '正', icon: 'flame' },
  negative: { label: '反方', en: 'NEGATIVE', char: '反', icon: 'bolt' },
};

function buildSideInfo(side, live, liveSide, history) {
  const meta = SIDE_META[side];
  const sideHistory = history.filter(record => resolveSide(record) === side);
  const last = sideHistory[sideHistory.length - 1];
  const isLive = live && liveSide === side;
  let name = `${meta.label}辩手`;
  let sub = '尚未发言';
  if (isLive) {
    name = live.position || positionLabelFromId(live.positionId) || `${meta.label}辩手`;
    sub = live.style ? `${live.style} · 正在生成发言` : '正在生成发言';
  } else if (last) {
    name = last.speaker || positionLabelFromId(last.position) || `${meta.label}辩手`;
    sub = `已发言 ${sideHistory.length} 轮`;
  }
  return { meta, name, sub, done: sideHistory.length, isLive: Boolean(isLive) };
}

/**
 * 对战头图：正方 VS 反方、当前轮次进度、当前发言方高亮、赛程节点（可点击回看）。
 * 纯展示组件，数据全部由 ArenaRoom 计算后传入。
 */
export default function ArenaVersus({ status, live, history, plan, totalRounds, completedRounds, onJumpRound }) {
  const normalized = normalizeStatus(status);
  const safeHistory = Array.isArray(history) ? history : [];
  const safePlan = Array.isArray(plan) ? plan : [];
  const liveSide = live ? resolveSide(live) : null;
  const liveRound = live && Number.isFinite(Number(live.round)) ? Number(live.round) : null;

  const displayedRound = liveRound != null
    ? liveRound
    : normalized === 'finished' && totalRounds > 0
      ? totalRounds
      : Math.max(1, Math.min(totalRounds || 1, completedRounds + 1));

  const upcomingPlan = safePlan.find(item => item.round === displayedRound) || safePlan[displayedRound - 1] || null;
  const upcomingSide = upcomingPlan?.side || null;
  const allDone = normalized === 'finished' || (!live && totalRounds > 0 && completedRounds >= totalRounds);
  const activeSide = liveSide || (allDone ? null : upcomingSide);
  const activeMode = live ? 'live' : allDone ? 'done' : normalized === 'running' ? 'preparing' : 'ready';
  const badgeText = live
    ? '发言中'
    : activeMode === 'ready'
      ? '即将发言'
      : activeMode === 'preparing'
        ? '准备中'
        : '';

  const sides = {
    affirmative: buildSideInfo('affirmative', live, liveSide, safeHistory),
    negative: buildSideInfo('negative', live, liveSide, safeHistory),
  };

  const roundState = new Map();
  safeHistory.forEach(record => {
    const n = Number(record?.round);
    if (Number.isFinite(n)) roundState.set(n, record);
  });
  const pills = safePlan.map(item => {
    const record = roundState.get(item.round);
    const isLive = liveRound === item.round;
    const side = isLive ? (liveSide || item.side) : record ? (resolveSide(record) || item.side) : item.side;
    return {
      ...item,
      side,
      state: isLive ? 'live' : record ? 'done' : 'todo',
    };
  });

  const progressPercent = totalRounds > 0 ? Math.min(100, Math.round((completedRounds / totalRounds) * 100)) : 0;

  return (
    <section className={`arena-versus arena-versus-${activeMode}`} aria-label="对战双方与当前轮次">
      <div className="arena-versus-glow arena-versus-glow-aff" aria-hidden="true" />
      <div className="arena-versus-glow arena-versus-glow-neg" aria-hidden="true" />

      <div className="arena-fighters">
        {['affirmative', 'negative'].map((side, index) => {
          const info = sides[side];
          const isActive = activeSide === side;
          const isDim = Boolean(activeSide) && !isActive;
          const isLive = info.isLive;
          return (
            <Fragment key={side}>
              {index === 1 && (
                <div className="arena-vs" aria-label={`当前第 ${displayedRound} 轮`}>
                  <div className="arena-vs-badge">
                    <span className="arena-vs-text">VS</span>
                  </div>
                  <div className="arena-vs-round">
                    {totalRounds > 0 ? `第 ${displayedRound} / ${totalRounds} 轮` : '轮次待定'}
                  </div>
                  {live ? (
                    <div className="arena-vs-live">
                      <span className="arena-pulse-dot" aria-hidden="true" />
                      LIVE
                    </div>
                  ) : (
                    <div className="arena-vs-state">
                      {normalized === 'finished' ? '已完赛' : normalized === 'running' ? '进行中' : '准备中'}
                    </div>
                  )}
                </div>
              )}
              <div
                className={`arena-fighter arena-fighter-${side}${isActive ? ' is-active' : ''}${isDim ? ' is-dim' : ''}${isLive ? ' is-live' : ''}`}
                data-side={side}
              >
                <div className="arena-fighter-emblem" aria-hidden="true">
                  <span className="arena-fighter-emblem-char">{info.meta.char}</span>
                  <span className="arena-fighter-emblem-icon">
                    <ArenaIcon name={info.meta.icon} size={13} />
                  </span>
                </div>
                <div className="arena-fighter-info">
                  <div className="arena-fighter-role">
                    <span className="arena-fighter-side">{info.meta.label}</span>
                    <span className="arena-fighter-en">{info.meta.en}</span>
                  </div>
                  <div className="arena-fighter-name" title={info.name}>
                    {info.name}
                  </div>
                  <div className="arena-fighter-sub" title={info.sub}>
                    {info.sub}
                  </div>
                </div>
                {isActive && badgeText && (
                  <span className={`arena-fighter-badge${isLive ? ' is-live' : ''}`}>
                    <span className="arena-pulse-dot" aria-hidden="true" />
                    {badgeText}
                  </span>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>

      <div className="arena-versus-progress">
        <div className="arena-progress-row">
          <span className="arena-progress-caption">
            <ArenaIcon name="layers" size={13} />
            赛程进度
          </span>
          <div
            className={`arena-progress-track${normalized === 'running' ? ' is-running' : ''}`}
            role="progressbar"
            aria-label="辩论进度"
            aria-valuemin={0}
            aria-valuemax={totalRounds || 0}
            aria-valuenow={Math.min(completedRounds, totalRounds || completedRounds)}
          >
            <div className="arena-progress-fill" style={{ width: `${progressPercent}%` }} />
          </div>
          <span className="arena-progress-count">
            已进行 {Math.min(completedRounds, totalRounds || completedRounds)} / {totalRounds || 0} 轮
          </span>
        </div>

        {pills.length > 0 && (
          <div className="arena-round-plan" role="group" aria-label="赛程节点（点击已完成的轮次回看）">
            {pills.map(pill => {
              const isDone = pill.state === 'done';
              const isLive = pill.state === 'live';
              const sideName = pill.side === 'affirmative' ? '正方' : pill.side === 'negative' ? '反方' : '';
              const sideText = pill.side === 'affirmative' ? '正' : pill.side === 'negative' ? '反' : '·';
              const stateText = isLive ? '进行中' : isDone ? '已完成' : '未开始';
              const label = `第 ${pill.round} 轮${pill.label ? ` · ${pill.label}` : ''}${sideName ? `（${sideName}）` : ''} · ${stateText}`;
              return (
                <button
                  key={pill.round}
                  type="button"
                  className={`arena-round-pill arena-round-pill-${pill.state}${pill.side ? ` arena-round-pill-${pill.side}` : ''}`}
                  disabled={!isDone && !isLive}
                  onClick={() => onJumpRound && onJumpRound(pill.round)}
                  title={isDone ? `${label}，点击回看` : label}
                  aria-label={isDone ? `${label}，点击回看该轮发言` : label}
                  aria-current={isLive ? 'step' : undefined}
                >
                  <span className="arena-round-pill-num">{pill.round}</span>
                  <span className="arena-round-pill-side" aria-hidden="true">
                    {sideText}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
