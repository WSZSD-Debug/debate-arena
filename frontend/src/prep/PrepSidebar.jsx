import { DIMENSION_TONE, dimensionWeightsText, levelOfScore, levelTone } from './prepUtils';
import { PrepIcon, PrepInlineError, PrepLoading, PrepScoreRing } from './PrepUi';

const READINESS_HINT = {
  起步: '先把辩题设定与判准（含防御）补齐，再照下一步建议推进。',
  成形: '框架已有雏形，重点补证据、逻辑链与攻防预判。',
  扎实: '准备比较完整，下一步去实战里检验并回补缺口。',
  可上场: '各项准备到位，可以上场检验并复盘了。',
};

/**
 * 左侧固定摘要：备赛就绪度环 + 5 维度条（setup/framework/research/clash/drill）+ 数据概览 + 资料收集路线图入口。
 * 维度与权重均从 guide.dimensions / guide.meta.weights 动态读取，不硬编码旧 4 维文案。
 * 备赛步骤清单在「智能引导」标签页顶部展示（更醒目、可点击跳转），避免侧栏过高需要内部滚动。
 * 桌面 sticky，≤960px 时随页面纵向堆叠在标签页上方。
 */
export default function PrepSidebar({ room, guide, guideLoading, guideError, onNavigate, onRetry }) {
  const materials = Array.isArray(room?.materials) ? room.materials : [];
  const dossier = room?.dossier || {};
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const opposing = Array.isArray(dossier.opposingArguments) ? dossier.opposingArguments : [];
  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  const stats = room?.stats || {};

  let needCount = 0;
  let coveredNeedCount = 0;
  for (const arg of args) {
    const needs = Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : [];
    for (const need of needs) {
      needCount += 1;
      const covered =
        need.covered !== undefined
          ? Boolean(need.covered)
          : materials.some((m) => m.needId === need.id);
      if (covered) coveredNeedCount += 1;
    }
  }

  const materialCount = stats.materialCount ?? materials.length;
  const verifiedCount = stats.verifiedCount ?? materials.filter((m) => m.verified).length;
  const argumentCount = args.length;
  const needTotal = stats.needCount ?? needCount;
  const needCovered = stats.coveredNeedCount ?? coveredNeedCount;
  const suggestionCount = stats.suggestionCount ?? suggestions.length;
  const searchedCount = stats.searchedSuggestionCount ?? suggestions.filter((s) => s.status === 'searched').length;

  const readiness = Math.max(0, Math.min(100, Number(guide?.readiness) || 0));
  const level = guide?.level || levelOfScore(readiness);
  const dimensions = Array.isArray(guide?.dimensions) ? guide.dimensions : [];
  // 权重说明从 guide.meta.weights 动态读取（缺失时降级到 dimensions[].weight / 默认五维权重）
  const weightsText = dimensionWeightsText(guide);
  const weightsFallbackText =
    dimensions.length > 0
      ? `按 ${dimensions.length} 个维度加权（权重见下方各维度）`
      : '按辩题设定、拆题立论、资料证据、攻防质询与辩位演练五个维度加权';

  // 培训口径补充概览：底线/让步、辩位分工、模考轮次（旧数据缺失按 0 处理）
  const redLines = Array.isArray(dossier.redLines) ? dossier.redLines : [];
  const concessions = Array.isArray(dossier.concessions) ? dossier.concessions : [];
  const positionPlan = Array.isArray(dossier.positionPlan) ? dossier.positionPlan : [];
  const mootRounds = Array.isArray(dossier.mootPlan?.rounds) ? dossier.mootPlan.rounds : [];

  return (
    <aside className="prep-side" aria-label="备赛总览">
      {/* 就绪度 */}
      <section className="prep-side-card prep-readiness-card">
        <div className="prep-side-head">
          <span className="prep-side-eyebrow">
            <PrepIcon name="target" size={13} /> 备赛就绪度
          </span>
          {guide && <span className="prep-side-updated">实时计算</span>}
        </div>

        {!guide && guideLoading && <PrepLoading compact label="正在计算备赛就绪度与步骤…" />}

        {!guide && !guideLoading && guideError && (
          <div className="prep-side-error">
            <PrepInlineError text={guideError} />
            <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={onRetry}>
              <PrepIcon name="refresh" size={13} /> 重试
            </button>
          </div>
        )}

        {guide && (
          <>
            <div className="prep-readiness-top">
              <PrepScoreRing value={readiness} size={104} stroke={9} gradId="prep-ring-side" />
              <div className="prep-readiness-info">
                <div className="prep-readiness-level-row">
                  <span className={`prep-level prep-level-${levelTone(level)}`}>{level}</span>
                  <span className="prep-readiness-max">满分 100</span>
                </div>
                <p className="prep-readiness-hint">{READINESS_HINT[level] || READINESS_HINT.起步}</p>
                <p className="prep-readiness-formula">{weightsText || weightsFallbackText}</p>
              </div>
            </div>

            {guideError && (
              <div className="prep-side-warn">
                <PrepIcon name="warning" size={13} /> 引导刷新失败，当前展示的是上次结果。
              </div>
            )}

            <div className="prep-dim-list">
              {dimensions.map((dim) => {
                const score = Math.max(0, Math.min(100, Number(dim.score) || 0));
                const weight = Number(dim.weight);
                const tone = DIMENSION_TONE[dim.key] || 'blue';
                return (
                  <div key={dim.key || dim.label} className="prep-dim" title={dim.hint || ''}>
                    <div className="prep-dim-head">
                      <span className="prep-dim-label">
                        {dim.label || dim.key}
                        {Number.isFinite(weight) && <span className="prep-dim-weight">权重 {Math.round(weight * 100)}%</span>}
                      </span>
                      <span className="prep-dim-score">
                        {Math.round(score)}
                        <span className="prep-dim-score-unit">/100</span>
                      </span>
                    </div>
                    <div
                      className="prep-dim-bar"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(score)}
                      aria-label={`${dim.label || dim.key}得分`}
                    >
                      <div className={`prep-dim-fill prep-dim-fill-${tone}`} style={{ width: `${score}%` }} />
                    </div>
                    {dim.hint && <p className="prep-dim-hint">{dim.hint}</p>}
                  </div>
                );
              })}
              {dimensions.length === 0 && <p className="prep-side-muted">暂无维度数据，点击重试刷新引导。</p>}
            </div>
          </>
        )}
      </section>

      {/* 数据概览 */}
      <section className="prep-side-card prep-stats-card">
        <div className="prep-side-head">
          <span className="prep-side-eyebrow">
            <PrepIcon name="chart" size={13} /> 准备概览
          </span>
        </div>
        <div className="prep-stat-grid">
          <button type="button" className="prep-stat" onClick={() => onNavigate('materials')} title="查看共享资料">
            <span className="prep-stat-num">{materialCount}</span>
            <span className="prep-stat-label">共享资料</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('materials')} title="查看共享资料并按“已核实”筛选">
            <span className="prep-stat-num prep-stat-num-green">{verifiedCount}</span>
            <span className="prep-stat-label">已核实</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('outline')} title="查看论点提纲">
            <span className="prep-stat-num prep-stat-num-violet">{argumentCount}</span>
            <span className="prep-stat-label">论点</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('outline')} title="查看论点提纲中的证据需求覆盖情况">
            <span className="prep-stat-num prep-stat-num-teal">
              {needCovered}
              <span className="prep-stat-den">/{needTotal}</span>
            </span>
            <span className="prep-stat-label">需求覆盖</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('evidence')} title="查看证据检索建议">
            <span className="prep-stat-num prep-stat-num-blue">
              {searchedCount}
              <span className="prep-stat-den">/{suggestionCount}</span>
            </span>
            <span className="prep-stat-label">已检索建议</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('outline')} title="查看预判对方论点与数据对冲">
            <span className="prep-stat-num prep-stat-num-amber">{opposing.length}</span>
            <span className="prep-stat-label">预判对方</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('outline')} title="查看底线口供与可让步项">
            <span className="prep-stat-num prep-stat-num-rose">{redLines.length || 0}</span>
            <span className="prep-stat-label">底线口供</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('outline')} title="查看让步项与交换条件">
            <span className="prep-stat-num">{concessions.length || 0}</span>
            <span className="prep-stat-label">可让步项</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('outline')} title="查看辩位分工（一/二/三/四辩与自由辩）">
            <span className="prep-stat-num prep-stat-num-violet">{positionPlan.length || 0}</span>
            <span className="prep-stat-label">辩位分工</span>
          </button>
          <button type="button" className="prep-stat" onClick={() => onNavigate('guide', { type: 'drill-plan' })} title="查看模考计划与培训技术动作卡">
            <span className="prep-stat-num prep-stat-num-teal">{mootRounds.length || 0}</span>
            <span className="prep-stat-label">模考轮次</span>
          </button>
        </div>
      </section>

      {/* 资料收集路线图入口 */}
      <button type="button" className="prep-side-tip prep-side-tip-card" onClick={() => onNavigate('guide', { type: 'roadmap' })}>
        <PrepIcon name="bulb" size={14} />
        <span>
          <strong>不知道怎么找资料？</strong>看「资料收集路线图」，按阶段把证据找齐、找硬。
        </span>
        <PrepIcon name="arrow-right" size={13} />
      </button>
    </aside>
  );
}
