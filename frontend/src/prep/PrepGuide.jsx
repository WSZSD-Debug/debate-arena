import { useState } from 'react';
import { DrillPlanBlock } from './PrepCalibBlocks';
import { TAB_LABELS, copyText, questionTargetTab } from './prepUtils';
import { PrepEmpty, PrepIcon, PrepInlineError, PrepLoading } from './PrepUi';

const TARGET_ICON = { outline: 'layers', evidence: 'search', materials: 'folder', guide: 'compass', validation: 'chart' };

const STEP_STATUS = {
  done: { label: '已完成', aria: '已完成' },
  doing: { label: '进行中', aria: '进行中' },
  todo: { label: '待开始', aria: '待开始' },
};

/** 培训技术动作卡折叠状态：默认展开；点击标题可收起 */
function TrainingCard({ card, index, open, onToggle }) {
  const actions = Array.isArray(card?.actions) ? card.actions : [];
  const pitfalls = Array.isArray(card?.pitfalls) ? card.pitfalls : [];
  const role = card?.role || `辩位 ${index + 1}`;
  const label = card?.label || '';
  return (
    <article className={`prep-tcard ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="prep-tcard-head"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`prep-tcard-body-${index}`}
        title={open ? '收起该技术动作卡' : '展开该技术动作卡'}
      >
        <span className="prep-tcard-role">{role}</span>
        <span className="prep-tcard-label">{label || '技术动作'}</span>
        <span className="prep-tcard-count">
          {actions.length} 动作{pitfalls.length > 0 ? ` · ${pitfalls.length} 坑` : ''}
        </span>
        <PrepIcon name={open ? 'chevron-down' : 'chevron-right'} size={14} className="prep-tcard-arrow" />
      </button>
      {open && (
        <div className="prep-tcard-body" id={`prep-tcard-body-${index}`}>
          {actions.length > 0 && (
            <div className="prep-tcard-block">
              <span className="prep-tcard-block-title">
                <PrepIcon name="check-circle" size={13} /> 关键动作
              </span>
              <ul className="prep-tcard-list">
                {actions.map((action, i) => (
                  <li key={i}>
                    <span className="prep-tcard-bullet" aria-hidden="true" />
                    <span>{action}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {pitfalls.length > 0 && (
            <div className="prep-tcard-block prep-tcard-pitfalls">
              <span className="prep-tcard-block-title">
                <PrepIcon name="warning" size={13} /> 常见坑
              </span>
              <ul className="prep-tcard-list">
                {pitfalls.map((pitfall, i) => (
                  <li key={i}>
                    <span className="prep-tcard-bullet prep-tcard-bullet-warn" aria-hidden="true" />
                    <span>{pitfall}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {actions.length === 0 && pitfalls.length === 0 && <p className="prep-muted">该辩位卡暂无动作与常见坑，可刷新引导或重新生成。</p>}
        </div>
      )}
    </article>
  );
}

/**
 * 智能引导总览：备赛步骤清单（8 步，可点击跳转）、智能下一步、引导问题、培训技术动作卡、模考计划、资料收集路线图。
 * 就绪度环 / 5 维度条 / 数据概览在左侧 PrepSidebar（移动端位于标签页上方）。
 */
export default function PrepGuide({ guide, loading, error, onRetry, onNavigate, notify }) {
  // 培训技术动作卡：默认全部展开；记录被收起的辩位 index
  const [collapsedCards, setCollapsedCards] = useState({});

  if (!guide && loading) {
    return (
      <div className="prep-card">
        <PrepLoading label="正在计算备赛就绪度、步骤与资料收集路线…" hint="引导由房间当前内容实时推导（不调用模型），通常只需一两秒。" />
      </div>
    );
  }

  if (!guide && error) {
    return (
      <div className="prep-card">
        <PrepEmpty icon="warning" title="备赛引导加载失败" desc={error}>
          <button type="button" className="prep-btn prep-btn-primary" onClick={onRetry}>
            <PrepIcon name="refresh" size={14} /> 重新加载引导
          </button>
        </PrepEmpty>
      </div>
    );
  }

  if (!guide) {
    return (
      <div className="prep-card">
        <PrepEmpty icon="compass" title="暂无引导数据" desc="引导会根据房间内容自动生成，请稍后刷新或重试。">
          <button type="button" className="prep-btn prep-btn-secondary" onClick={onRetry}>
            <PrepIcon name="refresh" size={14} /> 刷新引导
          </button>
        </PrepEmpty>
      </div>
    );
  }

  const nextActions = Array.isArray(guide.nextActions) ? guide.nextActions : [];
  const questions = Array.isArray(guide.questions) ? guide.questions : [];
  const researchPlan = Array.isArray(guide.researchPlan) ? guide.researchPlan : [];
  const steps = Array.isArray(guide.steps) ? guide.steps : [];
  const trainingCards = Array.isArray(guide.trainingCards) ? guide.trainingCards : [];
  const drillPlan = guide.drillPlan && typeof guide.drillPlan === 'object' ? guide.drillPlan : null;
  const doneStepCount = steps.filter((s) => s.status === 'done').length;
  const hasDrillPlan =
    (Array.isArray(drillPlan?.rounds) && drillPlan.rounds.length > 0) || (Array.isArray(drillPlan?.rules) && drillPlan.rules.length > 0);

  const toggleCard = (index) => {
    setCollapsedCards((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const handleCopyQuestion = async (q) => {
    const ok = await copyText(q?.question || '');
    if (ok) notify('success', '问题已复制，可以发给队友一起讨论。');
    else notify('error', '复制失败，请手动选择问题文本复制。');
  };

  return (
    <div className="prep-guide">
      {error && (
        <div className="prep-card prep-guide-stale">
          <PrepInlineError text={`引导刷新失败：${error}。当前展示的是上次结果，可点击重试。`} onClose={undefined} />
          <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={onRetry}>
            <PrepIcon name="refresh" size={13} /> 重试
          </button>
        </div>
      )}

      {/* 备赛步骤 */}
      {steps.length > 0 && (
        <section className="prep-card prep-guide-section prep-steps-section">
          <div className="prep-section-head">
            <div>
              <h2 className="prep-section-title">
                <PrepIcon name="flag" size={18} /> 备赛步骤
              </h2>
              <p className="prep-section-sub">按「定义—判准防御—逻辑链—摸打结堵—底线—分工—模考」流程从上到下推进；点击任意步骤跳到对应页面。已完成 {doneStepCount}/{steps.length} 步。</p>
            </div>
            <span className="prep-section-count">
              已完成 {doneStepCount}/{steps.length}
            </span>
          </div>
          <div className="prep-step-grid">
            {steps.map((step) => {
              const status = STEP_STATUS[step.status] ? step.status : 'todo';
              const meta = STEP_STATUS[status];
              const targetTab = step.action?.tab || 'guide';
              return (
                <button
                  key={step.id || step.title}
                  type="button"
                  className={`prep-step prep-step-${status}`}
                  onClick={() => onNavigate(targetTab)}
                  aria-label={`步骤：${step.title || ''}（${meta.aria}），点击前往${TAB_LABELS[targetTab] || '对应页面'}`}
                  title={step.action?.label || step.title}
                >
                  <span className="prep-step-marker" aria-hidden="true">
                    {status === 'done' ? (
                      <PrepIcon name="check" size={12} strokeWidth={2.4} />
                    ) : (
                      <span className="prep-step-marker-dot" />
                    )}
                  </span>
                  <span className="prep-step-body">
                    <span className="prep-step-title-row">
                      <span className="prep-step-title">{step.title}</span>
                      <span className="prep-step-status">{meta.label}</span>
                    </span>
                    {step.description && <span className="prep-step-desc">{step.description}</span>}
                    {step.action?.label && (
                      <span className="prep-step-go">
                        {step.action.label}
                        <PrepIcon name="arrow-right" size={12} />
                      </span>
                    )}
                  </span>
                  <PrepIcon name="chevron-right" size={14} className="prep-step-arrow" />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 智能下一步 */}
      <section className="prep-card prep-guide-section">
        <div className="prep-section-head">
          <div>
            <h2 className="prep-section-title">
              <PrepIcon name="sparkles" size={18} /> 智能下一步
            </h2>
            <p className="prep-section-sub">按优先级排序；点击卡片直接跳到对应页面处理。</p>
          </div>
          {nextActions.length > 0 && <span className="prep-section-count">{nextActions.length} 项待办</span>}
        </div>

        {nextActions.length === 0 ? (
          <div className="prep-inline-note prep-inline-note-ok">
            <PrepIcon name="check-circle" size={16} />
            <span>当前没有紧急的下一步。可以继续打磨判准防御、逻辑链与摸打结堵，或去「培训验证」用一场实战检验准备效果。</span>
          </div>
        ) : (
          <div className="prep-next-grid">
            {nextActions.map((action, index) => {
              const targetTab = action.tab || 'guide';
              return (
                <button
                  key={action.id || `${targetTab}-${index}`}
                  type="button"
                  className="prep-next-card"
                  onClick={() => onNavigate(targetTab)}
                >
                  <span className="prep-next-num">{String(action.priority ?? index + 1).padStart(2, '0')}</span>
                  <span className="prep-next-main">
                    <span className="prep-next-title">{action.title}</span>
                    {action.detail && <span className="prep-next-detail">{action.detail}</span>}
                    <span className="prep-next-go">
                      {action.label || `去${TAB_LABELS[targetTab] || '处理'}`}
                      <PrepIcon name="arrow-right" size={13} />
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 引导问题 */}
      <section className="prep-card prep-guide-section">
        <div className="prep-section-head">
          <div>
            <h2 className="prep-section-title">
              <PrepIcon name="bulb" size={18} /> 引导问题
            </h2>
            <p className="prep-section-sub">针对当前缺失项生成（判准防御、逻辑链、数据对冲、摸打结堵、底线让步、辩位分工与模考）：可以复制去问队友，也可以带着问题去对应页面补全。</p>
          </div>
          {questions.length > 0 && <span className="prep-section-count">{questions.length} 个问题</span>}
        </div>

        {questions.length === 0 ? (
          <div className="prep-inline-note prep-inline-note-ok">
            <PrepIcon name="check-circle" size={16} />
            <span>当前没有明显的引导问题，说明关键要素已基本齐备。下一步可以去「培训验证」看看实战表现。</span>
            <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate('validation')}>
              去培训验证 <PrepIcon name="arrow-right" size={13} />
            </button>
          </div>
        ) : (
          <div className="prep-question-list">
            {questions.map((q, index) => {
              const targetTab = questionTargetTab(q);
              const target = targetTab === 'guide' ? { type: 'roadmap' } : targetTab === 'materials' ? { type: 'material-form' } : null;
              const targetLabel = targetTab === 'guide' ? '资料收集路线图' : TAB_LABELS[targetTab] || '对应页面';
              return (
                <article key={q.id || `q-${index}`} className="prep-question-card">
                  <div className="prep-question-mark" aria-hidden="true">
                    Q{index + 1}
                  </div>
                  <div className="prep-question-main">
                    <h3 className="prep-question-text">{q.question}</h3>
                    {q.why && (
                      <p className="prep-question-why">
                        <PrepIcon name="info" size={13} />
                        <span>{q.why}</span>
                      </p>
                    )}
                    {q.placeholder && (
                      <div className="prep-question-placeholder">
                        <span className="prep-question-placeholder-label">回答提示</span>
                        <span>{q.placeholder}</span>
                      </div>
                    )}
                    <div className="prep-question-actions">
                      <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => handleCopyQuestion(q)}>
                        <PrepIcon name="copy" size={13} /> 复制问题
                      </button>
                      <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate(targetTab, target)}>
                        <PrepIcon name={TARGET_ICON[targetTab] || 'arrow-right'} size={13} />
                        带着问题去{targetLabel}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 培训技术动作卡（来自六场队内培训的辩位技术动作） */}
      <section className="prep-card prep-guide-section prep-tcards-section" data-prep-anchor="training-cards">
        <div className="prep-section-head">
          <div>
            <h2 className="prep-section-title">
              <PrepIcon name="users" size={18} /> 培训技术动作卡
            </h2>
            <p className="prep-section-sub">
              来自队内集训 2–5 与实战赛的辩位技术动作：一辩「定义 + 判标 + 陈词」、二辩「质询 / 阐释 / 铺垫」、三辩「摸打结堵」、四辩「打扫战场 + 逻辑总结 + 价值升华」、自由辩「弹药库 + 站起 / 让位规则」。点击卡片可展开／收起。
            </p>
          </div>
          {trainingCards.length > 0 && <span className="prep-section-count">{trainingCards.length} 张角色卡</span>}
        </div>
        {trainingCards.length === 0 ? (
          <div className="prep-inline-note">
            <PrepIcon name="info" size={15} />
            <span>当前引导未返回培训技术动作卡（可能是旧版后端或旧数据），可刷新引导；不影响提纲与检索等其他步骤。</span>
          </div>
        ) : (
          <>
            <div className="prep-tcard-tip">
              <PrepIcon name="bulb" size={14} />
              <span>先看懂本辩位的动作与常见坑，再去「论点提纲」检查论点树、质询与底线有没有对应落点；辩位分工见提纲页的「辩位分工」。</span>
            </div>
            <div className="prep-tcard-grid">
              {trainingCards.map((card, index) => (
                <TrainingCard
                  key={card?.role || `tcard-${index}`}
                  card={card}
                  index={index}
                  open={!collapsedCards[index]}
                  onToggle={() => toggleCard(index)}
                />
              ))}
            </div>
          </>
        )}
      </section>

      {/* 模考计划（3 轮模辩 + 规则） */}
      <section className="prep-card prep-guide-section prep-drill-section" data-prep-anchor="drill-plan">
        <div className="prep-section-head">
          <div>
            <h2 className="prep-section-title">
              <PrepIcon name="clock" size={18} /> 模考计划
            </h2>
            <p className="prep-section-sub">
              正赛前至少 3 场模辩：定义与判准共识 → 数据对冲与攻防预判 → 全真流程与计时（含摸打结堵、打扫战场）；每场记录暴露的问题并回补提纲与共享资料。
            </p>
          </div>
          {hasDrillPlan && (
            <span className="prep-section-count">
              {Array.isArray(drillPlan?.rounds) ? drillPlan.rounds.length : 0} 轮模考
            </span>
          )}
        </div>
        {hasDrillPlan ? (
          <DrillPlanBlock drillPlan={drillPlan} />
        ) : (
          <div className="prep-inline-note">
            <PrepIcon name="info" size={15} />
            <span>当前引导未包含模考计划（可能是旧版后端或旧数据），可刷新引导；模考计划也会在「论点提纲」中展示。</span>
          </div>
        )}
        <div className="prep-drill-foot">
          <p>
            <PrepIcon name="warning" size={13} /> 数据须亲自核实：AI 只做填充式文字工作，不能代写、编造数据；模辩暴露的缺口请回补到提纲与共享资料，再用「培训验证」对比。
          </p>
          <div className="prep-drill-foot-actions">
            <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate('outline')}>
              <PrepIcon name="layers" size={13} /> 去论点提纲补落点
            </button>
            <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => onNavigate('validation')}>
              <PrepIcon name="chart" size={13} /> 去培训验证
            </button>
          </div>
        </div>
      </section>

      {/* 资料收集路线图 */}
      <section className="prep-card prep-guide-section prep-roadmap-section" data-prep-anchor="roadmap">
        <div className="prep-section-head">
          <div>
            <h2 className="prep-section-title">
              <PrepIcon name="book" size={18} /> 资料收集路线图
            </h2>
            <p className="prep-section-sub">按培训顺序走：拆题定标（定义 · 判准防御 · 逻辑链自检）→ 按证据需求找一手资料 → 数据对冲与反面检索 → 攻防设计与底线 → 辩位分工与模辩验证。</p>
          </div>
          <span className="prep-section-count">共 {researchPlan.length} 个阶段</span>
        </div>

        <div className="prep-roadmap-intro">
          <PrepIcon name="shield" size={15} />
          <span>
            好证据的标准：<strong>来源可追溯</strong>、<strong>口径可说明</strong>、<strong>与论点直接相关</strong>。一手的官方统计、政策原文、权威机构报告优先，并至少找 2 个独立来源交叉核实；<strong>数据须亲力亲为，AI 不能代写或编造数据</strong>。
          </span>
        </div>

        {researchPlan.length === 0 ? (
          <div className="prep-inline-note">
            <PrepIcon name="info" size={16} />
            <span>路线图暂未生成，请稍后刷新引导。</span>
          </div>
        ) : (
          <div className="prep-roadmap">
            {researchPlan.map((phase, index) => {
              const tasks = Array.isArray(phase.tasks) ? phase.tasks : [];
              const sourcePriority = Array.isArray(phase.sourcePriority) ? phase.sourcePriority : [];
              const tips = Array.isArray(phase.tips) ? phase.tips : [];
              return (
                <article key={`${phase.phase || index}-${phase.title || ''}`} className="prep-phase">
                  <div className="prep-phase-head">
                    <span className="prep-phase-num">{phase.phase || String(index + 1).padStart(2, '0')}</span>
                    <h3 className="prep-phase-title">{phase.title || `阶段 ${index + 1}`}</h3>
                  </div>
                  {tasks.length > 0 && (
                    <ul className="prep-phase-tasks">
                      {tasks.map((task, i) => (
                        <li key={i}>
                          <span className="prep-phase-bullet" aria-hidden="true" />
                          <span>{task}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {sourcePriority.length > 0 && (
                    <div className="prep-phase-row">
                      <span className="prep-phase-label">
                        <PrepIcon name="shield" size={13} /> 来源优先级
                      </span>
                      <div className="prep-priority-chips">
                        {sourcePriority.map((source, i) => (
                          <span key={`${source}-${i}`} className="prep-priority-chip">
                            <span className="prep-priority-order">{i + 1}</span>
                            {source}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {tips.length > 0 && (
                    <div className="prep-phase-row">
                      <span className="prep-phase-label">
                        <PrepIcon name="bulb" size={13} /> 执行提示
                      </span>
                      <ul className="prep-phase-tips">
                        {tips.map((tip, i) => (
                          <li key={i}>{tip}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        <div className="prep-roadmap-foot">
          <p>
            找到资料后：<strong>先在「证据检索」一键检索</strong>（正查 + 反查 + 口径核实），系统会把结果自动加入共享资料并标记已检索；也可以把已有数据、案例或报道摘录<strong>手动添加到「共享资料」</strong>并关联论点与证据需求，覆盖率会随之更新。所有数据使用前请亲自核实来源与口径。
          </p>
          <div className="prep-roadmap-foot-actions">
            <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate('evidence')}>
              <PrepIcon name="search" size={14} /> 去证据检索
            </button>
            <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => onNavigate('materials', { type: 'material-form' })}>
              <PrepIcon name="plus" size={14} /> 去共享资料添加
            </button>
          </div>
        </div>
        <p className="prep-guide-note">
          引导由当前房间内容实时计算（确定性规则，不调用模型）：添加资料、生成提纲、执行检索或完成验证后会自动更新。
        </p>
      </section>
    </div>
  );
}
