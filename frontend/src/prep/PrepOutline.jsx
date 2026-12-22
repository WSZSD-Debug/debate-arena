import { useState } from 'react';
import * as prepApi from './prepApi';
import {
  downloadTextFile,
  formatFullTime,
  modelConfigHint,
  opposingPriorityLabel,
  priorityLabel,
  safeHttpUrl,
  truncate,
  withModelHint,
} from './prepUtils';
import { PrepEmpty, PrepIcon, PrepInlineError, PrepLoading, PrepSpinner } from './PrepUi';
import { CrossStageBadge, DrillPlanBlock, LogicChainCells } from './PrepCalibBlocks';

const ADVANTAGE_LABEL = { ours: '我方优势', theirs: '对方优势', neutral: '均势' };

/**
 * 论点提纲：生成/重新生成（带确认与失败提示）、辩题拆解（定义/判准+防御/对方判准/战场）、
 * 论点树（机制 + 逻辑链自检三格 + 证据需求覆盖）、预判对方（数据对冲/口径拆解 + 回应）、
 * 质询（摸/打/结/堵阶段 + 锚点 + 拉回话术 + 对象）、底线与让步、辩位分工、模考计划、导出 Markdown。
 * 兼容旧数据：缺新字段时显示「待补/尚未」提示，不报错。
 */
export default function PrepOutline({ room, modelConfig, memberId, notify, onRoomUpdate, onNavigate }) {
  const dossier = room?.dossier || {};
  const materials = Array.isArray(room?.materials) ? room.materials : [];
  const definitions = Array.isArray(dossier.definitions) ? dossier.definitions : [];
  const criterion = dossier.criterion || null;
  const battlefields = Array.isArray(dossier.battlefields) ? dossier.battlefields : [];
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const opposing = Array.isArray(dossier.opposingArguments) ? dossier.opposingArguments : [];
  const crossEx = Array.isArray(dossier.crossExamination) ? dossier.crossExamination : [];
  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  const redLines = Array.isArray(dossier.redLines) ? dossier.redLines : [];
  const concessions = Array.isArray(dossier.concessions) ? dossier.concessions : [];
  const positionPlan = Array.isArray(dossier.positionPlan) ? dossier.positionPlan : [];
  const mootPlan = dossier.mootPlan && typeof dossier.mootPlan === 'object' ? dossier.mootPlan : null;

  const hasOutline = Boolean(
    dossier.generatedAt ||
      args.length > 0 ||
      opposing.length > 0 ||
      crossEx.length > 0 ||
      definitions.length > 0 ||
      (criterion && criterion.main),
  );

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const configHint = modelConfigHint(modelConfig);

  // 数据量很小，直接统计即可（避免无谓的 memo 依赖问题）
  const suggestionCountByArg = new Map();
  for (const s of suggestions) {
    if (!s?.argumentId) continue;
    suggestionCountByArg.set(s.argumentId, (suggestionCountByArg.get(s.argumentId) || 0) + 1);
  }

  const getNeedMaterials = (need) => {
    if (Array.isArray(need?.materialIds)) {
      const idSet = new Set(need.materialIds);
      return materials.filter((m) => idSet.has(m.id));
    }
    return materials.filter((m) => m.needId === need?.id);
  };
  const isNeedCovered = (need) => {
    if (need?.covered !== undefined) return Boolean(need.covered);
    return getNeedMaterials(need).length > 0;
  };

  let totalNeeds = 0;
  let coveredNeeds = 0;
  let logicChainDone = 0;
  let stageDone = 0;
  for (const arg of args) {
    const needs = Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : [];
    totalNeeds += needs.length;
    coveredNeeds += needs.filter(isNeedCovered).length;
    const lc = arg.logicChain && typeof arg.logicChain === 'object' ? arg.logicChain : {};
    if (lc.sufficiency?.trim() && lc.necessity?.trim() && lc.clarity?.trim()) logicChainDone += 1;
  }
  for (const item of crossEx) {
    if (item?.stage && String(item.stage).trim()) stageDone += 1;
  }
  const mootRounds = Array.isArray(mootPlan?.rounds) ? mootPlan.rounds : [];
  const mootRules = Array.isArray(mootPlan?.rules) ? mootPlan.rules : [];

  const runGenerate = async () => {
    if (generating) return;
    setGenerating(true);
    setGenError('');
    setConfirmRegen(false);
    try {
      const res = await prepApi.generateOutline(room.id, { modelConfig, memberId });
      if (!res || !res.room) throw new Error('后端未返回更新后的房间数据，请重试。');
      onRoomUpdate(res.room);
      notify('success', '论点提纲已生成；可以继续生成证据检索建议，或补充共享资料。');
    } catch (err) {
      setGenError(withModelHint(err?.message || '生成论点提纲失败，请稍后重试。'));
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateClick = () => {
    if (generating) return;
    setGenError('');
    if (hasOutline) {
      setConfirmRegen(true);
      return;
    }
    runGenerate();
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const data = await prepApi.exportPrepMarkdown(room.id);
      if (!data || typeof data.markdown !== 'string' || !data.markdown.trim()) {
        throw new Error('导出内容为空，请先生成提纲或添加资料。');
      }
      const filename = data.filename || '备赛文档.md';
      downloadTextFile(filename, data.markdown);
      notify('success', `已导出备赛文档：${filename}`);
    } catch (err) {
      notify('error', `导出失败：${err?.message || '请稍后重试。'}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="prep-outline">
      <div className="prep-tab-head">
        <div className="prep-tab-head-main">
          <h2 className="prep-tab-title">
            <PrepIcon name="layers" size={20} /> 论点提纲
          </h2>
          <p className="prep-tab-desc">
            按队内培训口径搭框架：定义与判准（含防御与对方判准）→ 战场 → 论点树（机制 + 逻辑链三要求 + 证据需求）→ 预判对方（数据对冲与回应）→ 摸打结堵质询 → 底线与让步 → 辩位分工与模考计划。
          </p>
        </div>
        <div className="prep-tab-actions">
          <button type="button" className="prep-btn prep-btn-ghost" onClick={handleExport} disabled={exporting}>
            {exporting ? (
              <>
                <PrepSpinner size={13} /> 导出中…
              </>
            ) : (
              <>
                <PrepIcon name="download" size={14} /> 导出 Markdown
              </>
            )}
          </button>
          <button type="button" className="prep-btn prep-btn-primary" onClick={handleGenerateClick} disabled={generating}>
            {generating ? (
              <>
                <PrepSpinner size={14} /> 生成中…
              </>
            ) : (
              <>
                <PrepIcon name="sparkles" size={14} /> {hasOutline ? '重新生成提纲' : '自动生成论点提纲'}
              </>
            )}
          </button>
        </div>
      </div>

      {configHint && (
        <div className="prep-hint-warn">
          <PrepIcon name="warning" size={15} />
          <span>{configHint}</span>
        </div>
      )}

      <PrepInlineError text={genError} onClose={() => setGenError('')} />

      {confirmRegen && (
        <div className="prep-confirm" role="alert">
          <PrepIcon name="warning" size={16} />
          <div className="prep-confirm-text">
            <strong>重新生成会覆盖当前提纲</strong>：已有定义、判准、战场、论点树、预判与质询、底线让步、辩位分工与模考计划会被新内容替换；已添加的共享资料不会丢失。是否继续？
          </div>
          <div className="prep-confirm-actions">
            <button type="button" className="prep-btn prep-btn-primary prep-btn-sm" onClick={runGenerate} disabled={generating}>
              确认重新生成
            </button>
            <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => setConfirmRegen(false)} disabled={generating}>
              取消
            </button>
          </div>
        </div>
      )}

      {generating && (
        <div className="prep-progress-card" role="status" aria-live="polite">
          <PrepSpinner size={18} />
          <div className="prep-progress-text">
            <strong>{hasOutline ? '正在重新生成论点提纲…' : 'AI 正在生成论点提纲…'}</strong>
            <span>
              {hasOutline
                ? '完成后会替换当前提纲；期间可继续查看下方旧版内容。'
                : '正在拆题立论（判准防御、逻辑链、摸打结堵、底线让步、辩位分工与模考计划），通常需要 30–90 秒，请稍候。'}
            </span>
          </div>
        </div>
      )}

      {!hasOutline && !generating && (
        <div className="prep-card">
          <PrepEmpty
            icon="layers"
            title="还没有论点提纲"
            desc="点击「自动生成论点提纲」，AI 会按队内培训口径给出定义、判准（含防御与对方判准）、战场、论点树（机制 + 逻辑链三要求 + 证据需求）、预判对方（含数据对冲）、摸打结堵质询、底线与让步、辩位分工与模考计划。"
          >
            <button type="button" className="prep-btn prep-btn-primary" onClick={runGenerate}>
              <PrepIcon name="sparkles" size={15} /> 自动生成论点提纲
            </button>
            <button type="button" className="prep-btn prep-btn-ghost" onClick={() => onNavigate('materials', { type: 'material-form' })}>
              <PrepIcon name="plus" size={14} /> 先添加共享资料（可选）
            </button>
          </PrepEmpty>
          <p className="prep-empty-note">提示：已共享的资料会作为生成参考；生成失败不会覆盖旧提纲。</p>
        </div>
      )}

      {!hasOutline && generating && (
        <div className="prep-card">
          <PrepLoading
            label="AI 正在拆题立论、搭建逻辑链与摸打结堵质询…"
            hint="通常需要 30–90 秒；生成失败会保留原有内容并给出提示。"
          />
        </div>
      )}

      {hasOutline && (
        <>
          <div className="prep-outline-meta">
            <span className="prep-chip prep-chip-sm prep-chip-teal">提纲 v{dossier.outlineVersion || 1}</span>
            {dossier.generatedAt && (
              <span className="prep-meta-item">
                <PrepIcon name="clock" size={13} /> 生成于 {formatFullTime(dossier.generatedAt)}
              </span>
            )}
            <span className="prep-meta-item">论点 {args.length}</span>
            {args.length > 0 && (
              <span className="prep-meta-item">
                逻辑链 {logicChainDone}/{args.length}
              </span>
            )}
            <span className="prep-meta-item">
              证据需求覆盖 {coveredNeeds}/{totalNeeds}
            </span>
            <span className="prep-meta-item">预判对方 {opposing.length}</span>
            <span className="prep-meta-item">质询 {crossEx.length}</span>
            {redLines.length > 0 && <span className="prep-meta-item">底线 {redLines.length}</span>}
            {concessions.length > 0 && <span className="prep-meta-item">让步 {concessions.length}</span>}
            {positionPlan.length > 0 && <span className="prep-meta-item">辩位 {positionPlan.length}</span>}
            <button type="button" className="prep-meta-link" onClick={() => onNavigate('evidence')}>
              去生成检索建议 <PrepIcon name="arrow-right" size={13} />
            </button>
          </div>

          {/* 辩题拆解 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">辩题拆解</h3>
                <p className="prep-section-sub">先把概念、比较标准与主战场定清楚，后面的论点才不会各说各话。</p>
              </div>
            </div>

            <div className="prep-subblock">
              <h4 className="prep-subhead">
                <PrepIcon name="book" size={14} /> 关键定义
              </h4>
              {definitions.length === 0 ? (
                <p className="prep-muted">尚未给出关键概念定义，可重新生成提纲补充。</p>
              ) : (
                <div className="prep-def-list">
                  {definitions.map((def, index) => (
                    <div key={`${def.term || 'def'}-${index}`} className="prep-def-row">
                      <div className="prep-def-term">{def.term || '未命名概念'}</div>
                      <div className="prep-def-body">
                        <p>{def.definition || '—'}</p>
                        {def.note && <span className="prep-def-note">备注：{def.note}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="prep-subblock">
              <h4 className="prep-subhead">
                <PrepIcon name="scale" size={14} /> 判准与判准防御
              </h4>
              {criterion && criterion.main ? (
                <div className="prep-criterion">
                  <div className="prep-criterion-main">
                    <span className="prep-criterion-label">主判准</span>
                    <p>{criterion.main}</p>
                  </div>
                  {criterion.defense && criterion.defense.trim() && (
                    <div className="prep-criterion-defense">
                      <span className="prep-criterion-label">
                        <PrepIcon name="shield" size={12} /> 判准防御
                      </span>
                      <p>{criterion.defense}</p>
                    </div>
                  )}
                  {criterion.opponentCriterion && criterion.opponentCriterion.trim() && (
                    <div className="prep-criterion-defense prep-criterion-opponent">
                      <span className="prep-criterion-label">
                        <PrepIcon name="target" size={12} /> 预判对方判准与拆法
                      </span>
                      <p>{criterion.opponentCriterion}</p>
                    </div>
                  )}
                  {Array.isArray(criterion.alternatives) && criterion.alternatives.length > 0 && (
                    <div className="prep-criterion-alt">
                      <span className="prep-criterion-label">备选判准</span>
                      <div className="prep-chip-row">
                        {criterion.alternatives.map((alt, i) => (
                          <span key={i} className="prep-chip prep-chip-violet">
                            {alt}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {(!criterion.defense || !criterion.defense.trim()) && (
                    <p className="prep-lc-missing">
                      <PrepIcon name="info" size={12} /> 待补判准防御：为什么我方判准更合题、对方判准怎么拆（可重新生成提纲补齐）。
                    </p>
                  )}
                  {(!criterion.opponentCriterion || !criterion.opponentCriterion.trim()) && (
                    <p className="prep-lc-missing">
                      <PrepIcon name="info" size={12} /> 待补对方判准预判：对方可能立什么比较标准，我方如何拆。
                    </p>
                  )}
                </div>
              ) : (
                <p className="prep-muted">尚未明确主判准——“这场比赛比什么才算我方赢”还没有答案，可重新生成提纲或先和队友讨论。</p>
              )}
            </div>

            <div className="prep-subblock">
              <h4 className="prep-subhead">
                <PrepIcon name="flag" size={14} /> 主要战场
              </h4>
              {battlefields.length === 0 ? (
                <p className="prep-muted">尚未确定主要战场。</p>
              ) : (
                <div className="prep-battlefield-grid">
                  {battlefields.map((bf, index) => {
                    const adv = bf.advantage || 'neutral';
                    return (
                      <div key={`${bf.name || 'bf'}-${index}`} className={`prep-battlefield prep-adv-${adv}`}>
                        <div className="prep-battlefield-head">
                          <span className="prep-battlefield-name">{bf.name || `战场 ${index + 1}`}</span>
                          <span className={`prep-prio prep-prio-adv-${adv}`}>{ADVANTAGE_LABEL[adv] || '均势'}</span>
                        </div>
                        {bf.note && <p className="prep-battlefield-note">{bf.note}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* 论点树 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">论点树</h3>
                <p className="prep-section-sub">
                  每个论点包含主张、机制、逻辑链自检（充分性 / 必要性 / 清晰性）与证据需求；已由共享资料覆盖的需求会标绿。
                </p>
              </div>
              {totalNeeds > 0 && (
                <div className="prep-coverage">
                  <div className="prep-coverage-head">
                    <span>证据需求覆盖</span>
                    <strong>
                      {coveredNeeds}/{totalNeeds}
                    </strong>
                  </div>
                  <div className="prep-coverage-bar" role="progressbar" aria-valuemin={0} aria-valuemax={totalNeeds} aria-valuenow={coveredNeeds} aria-label="证据需求覆盖率">
                    <div className="prep-coverage-fill" style={{ width: `${totalNeeds ? (coveredNeeds / totalNeeds) * 100 : 0}%` }} />
                  </div>
                </div>
              )}
            </div>

            {args.length === 0 ? (
              <p className="prep-muted">提纲中还没有论点。可以重新生成提纲，或检查模型输出后重试。</p>
            ) : (
              <div className="prep-arg-list">
                {args.map((arg, index) => {
                  const needs = Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : [];
                  const covered = needs.filter(isNeedCovered).length;
                  const suggestionCount = suggestionCountByArg.get(arg.id) || 0;
                  return (
                    <article key={arg.id || `arg-${index}`} className="prep-arg-card" data-prep-argument={arg.id || ''}>
                      <div className="prep-arg-head">
                        <div className="prep-arg-head-main">
                          <span className="prep-arg-index">论点 {index + 1}</span>
                          <span className={`prep-prio prep-prio-${arg.priority || 'support'}`}>{priorityLabel(arg.priority)}</span>
                          <h4 className="prep-arg-title">{arg.title || '未命名论点'}</h4>
                        </div>
                        <div className="prep-arg-head-side">
                          {needs.length > 0 && (
                            <span className={`prep-chip prep-chip-sm ${covered === needs.length ? 'prep-chip-green' : 'prep-chip-amber'}`}>
                              需求 {covered}/{needs.length}
                            </span>
                          )}
                          {suggestionCount > 0 && (
                            <button
                              type="button"
                              className="prep-link-btn"
                              onClick={() => onNavigate('evidence', { type: 'evidence-argument', id: arg.id })}
                            >
                              {suggestionCount} 条检索建议 <PrepIcon name="arrow-right" size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="prep-kv">
                        <span className="prep-kv-label">主张</span>
                        <p className="prep-kv-text">{arg.claim || '—'}</p>
                      </div>
                      <div className="prep-kv">
                        <span className="prep-kv-label">机制</span>
                        <p className="prep-kv-text">{arg.mechanism || '—'}</p>
                      </div>

                      <LogicChainCells logicChain={arg.logicChain} />

                      <div className="prep-needs">
                        <div className="prep-needs-head">
                          <span className="prep-needs-title">
                            <PrepIcon name="search" size={13} /> 证据需求
                          </span>
                          <span className="prep-needs-count">
                            {covered}/{needs.length} 已覆盖
                          </span>
                        </div>
                        {needs.length === 0 ? (
                          <p className="prep-muted">尚未拆分证据需求；可重新生成提纲，让模型为这个论点列出需要什么证据。</p>
                        ) : (
                          <ul className="prep-need-list">
                            {needs.map((need, i) => {
                              const coveredFlag = isNeedCovered(need);
                              const mats = getNeedMaterials(need);
                              return (
                                <li key={need.id || `need-${i}`} className={`prep-need ${coveredFlag ? 'is-covered' : ''}`}>
                                  <div className="prep-need-row">
                                    <span className={`prep-need-badge ${coveredFlag ? 'is-covered' : 'is-open'}`}>
                                      {coveredFlag ? (
                                        <>
                                          <PrepIcon name="check" size={11} strokeWidth={2.4} /> 已覆盖
                                        </>
                                      ) : (
                                        '待覆盖'
                                      )}
                                    </span>
                                    <span className="prep-need-desc">{need.description || '未命名证据需求'}</span>
                                    {need.type && <span className="prep-tag prep-tag-muted">{need.type}</span>}
                                  </div>
                                  {mats.length > 0 && (
                                    <div className="prep-need-mats">
                                      <span className="prep-need-mats-label">关联资料</span>
                                      {mats.map((m) => {
                                        const safe = safeHttpUrl(m.url);
                                        const chip = (
                                          <>
                                            <PrepIcon name="link" size={11} />
                                            {truncate(m.title || '未命名资料', 28)}
                                          </>
                                        );
                                        return safe ? (
                                          <a key={m.id} className="prep-need-mat" href={safe} target="_blank" rel="noreferrer" title={m.title}>
                                            {chip}
                                          </a>
                                        ) : (
                                          <span key={m.id} className="prep-need-mat" title={m.title}>
                                            {chip}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {needs.length > 0 && covered < needs.length && (
                          <div className="prep-need-cta">
                            <button type="button" className="prep-link-btn" onClick={() => onNavigate('evidence', { type: 'evidence-argument', id: arg.id })}>
                              <PrepIcon name="search" size={13} /> 去找「{arg.title || '该论点'}」的证据
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 预判对方 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">预判对方论点</h3>
                <p className="prep-section-sub">
                  提前想好对方会拿什么论据、可能用什么反数据对冲（counterData），以及我方怎么回应；标注“必须回应”的优先准备。
                </p>
              </div>
              {opposing.length > 0 && <span className="prep-section-count">{opposing.length} 条</span>}
            </div>
            {opposing.length === 0 ? (
              <p className="prep-muted">尚未生成预判对方论点，可重新生成提纲。</p>
            ) : (
              <div className="prep-opp-list">
                {opposing.map((opp, index) => (
                  <article key={opp.id || `opp-${index}`} className="prep-opp-card">
                    <div className="prep-opp-head">
                      <span className="prep-arg-index">对方 {index + 1}</span>
                      <span className={`prep-prio prep-prio-opp-${opp.priority || 'should'}`}>{opposingPriorityLabel(opp.priority)}</span>
                      <h4 className="prep-opp-title">{opp.title || '未命名预判'}</h4>
                    </div>
                    <div className="prep-kv">
                      <span className="prep-kv-label">对方可能证据</span>
                      <p className="prep-kv-text">{opp.evidence || '—'}</p>
                    </div>
                    <div className={`prep-kv prep-kv-counter ${opp.counterData?.trim() ? '' : 'is-missing'}`}>
                      <span className="prep-kv-label">
                        <PrepIcon name="swap" size={12} /> 数据对冲 / 口径拆解
                      </span>
                      {opp.counterData?.trim() ? (
                        <p className="prep-kv-text">{opp.counterData}</p>
                      ) : (
                        <p className="prep-kv-text prep-lc-missing">
                          <PrepIcon name="info" size={12} /> 待补：对方可能拿什么反数据／基数、年份、人均、存量增量如何拆（可重新生成提纲补齐）。
                        </p>
                      )}
                    </div>
                    <div className="prep-kv prep-kv-response">
                      <span className="prep-kv-label">我方回应</span>
                      <p className="prep-kv-text">{opp.response || '—'}</p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* 质询问题 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">质询问题（摸 · 打 · 结 · 堵）</h3>
                <p className="prep-section-sub">
                  三辩/质询位按「摸（简单是非题探前提/底线）→ 打（追占比/数据/举证）→ 结（当场锚定小结）→ 堵（跑偏回避时拉回）」设计；每组写清锚点与拉回话术。
                </p>
              </div>
              {crossEx.length > 0 && (
                <span className="prep-section-count">
                  {crossEx.length} 组{stageDone > 0 ? ` · 已分阶段 ${stageDone}` : ' · 未分阶段'}
                </span>
              )}
            </div>
            {crossEx.length === 0 ? (
              <p className="prep-muted">尚未生成质询问题，可重新生成提纲。</p>
            ) : (
              <ol className="prep-cross-list">
                {crossEx.map((item, index) => (
                  <li key={item.id || `cross-${index}`} className="prep-cross-item">
                    <div className="prep-cross-head">
                      <span className="prep-cross-num">Q{index + 1}</span>
                      <CrossStageBadge stage={item.stage} size="sm" />
                      {item.target?.trim() && (
                        <span className="prep-cross-target" title="建议盘问对象与理由">
                          <PrepIcon name="user" size={12} /> {item.target}
                        </span>
                      )}
                    </div>
                    <div className="prep-cross-q">
                      <p>{item.question || '—'}</p>
                    </div>
                    {item.anchor?.trim() && (
                      <div className="prep-cross-sub prep-cross-anchor">
                        <span className="prep-cross-label">
                          <PrepIcon name="target" size={12} /> 锚点 / 小结句
                        </span>
                        <p>{item.anchor}</p>
                      </div>
                    )}
                    <div className="prep-cross-sub">
                      <span className="prep-cross-label">预期回答</span>
                      <p>{item.expectedAnswer || '—'}</p>
                    </div>
                    <div className="prep-cross-sub prep-cross-follow">
                      <span className="prep-cross-label">追问</span>
                      <p>{item.followUp || '—'}</p>
                    </div>
                    {item.pullBack?.trim() && (
                      <div className="prep-cross-sub prep-cross-pullback">
                        <span className="prep-cross-label">
                          <PrepIcon name="shield" size={12} /> 对方回避 / 跑偏时拉回
                        </span>
                        <p>{item.pullBack}</p>
                      </div>
                    )}
                    {(!item.stage || !item.anchor?.trim()) && (
                      <p className="prep-lc-missing">
                        <PrepIcon name="info" size={12} /> 待补：这一问属于摸／打／结／堵哪一步、锚定结论是什么（旧数据或未生成可重新生成提纲）。
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* 底线与让步 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">底线与让步</h3>
                <p className="prep-section-sub">
                  二辩/三辩摸底线用：我方哪 1–2 句话绝不能松口；哪些点可以战略性让掉、换取什么战场或对方承认。
                </p>
              </div>
              <span className="prep-section-count">
                底线 {redLines.length} · 让步 {concessions.length}
              </span>
            </div>
            {redLines.length === 0 && concessions.length === 0 ? (
              <p className="prep-muted">尚未整理底线口供与可让步项，可重新生成提纲补齐。</p>
            ) : (
              <div className="prep-redcon-grid">
                <div className="prep-redlines">
                  <h4 className="prep-subhead">
                    <PrepIcon name="shield" size={14} /> 底线口供（不能松口）
                  </h4>
                  {redLines.length === 0 ? (
                    <p className="prep-muted">尚未整理底线口供。</p>
                  ) : (
                    <div className="prep-redline-list">
                      {redLines.map((r, i) => (
                        <article key={r.id || `red-${i}`} className="prep-redline-item">
                          <div className="prep-redline-head">
                            <span className="prep-redline-num">{i + 1}</span>
                            <p className="prep-redline-statement">{r.statement || '—'}</p>
                          </div>
                          {r.why && (
                            <div className="prep-redline-row">
                              <span className="prep-cross-label">为什么不能松</span>
                              <p>{r.why}</p>
                            </div>
                          )}
                          {r.pushBack && (
                            <div className="prep-redline-row prep-redline-push">
                              <span className="prep-cross-label">对方压迫时怎么顶回去</span>
                              <p>{r.pushBack}</p>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
                <div className="prep-concessions">
                  <h4 className="prep-subhead">
                    <PrepIcon name="swap" size={14} /> 可让步项（换取什么）
                  </h4>
                  {concessions.length === 0 ? (
                    <p className="prep-muted">尚未整理可让步项。</p>
                  ) : (
                    <div className="prep-concession-list">
                      {concessions.map((c, i) => (
                        <article key={c.id || `con-${i}`} className="prep-concession-item">
                          <div className="prep-concession-item-title">
                            <PrepIcon name="check" size={12} /> {c.item || '—'}
                          </div>
                          {c.exchangeFor && (
                            <div className="prep-redline-row">
                              <span className="prep-cross-label">换取</span>
                              <p>{c.exchangeFor}</p>
                            </div>
                          )}
                          {c.script && (
                            <div className="prep-redline-row prep-concession-script">
                              <span className="prep-cross-label">让步话术</span>
                              <p>{c.script}</p>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 辩位分工 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">辩位分工</h3>
                <p className="prep-section-sub">
                  按培训技术动作分工：一辩定义/判准/陈词，二辩质询·阐释·铺垫，三辩摸打结堵+小结，四辩打扫战场/逻辑总结/价值升华，自由辩弹药库。
                </p>
              </div>
              {positionPlan.length > 0 && <span className="prep-section-count">{positionPlan.length} 个辩位</span>}
            </div>
            {positionPlan.length === 0 ? (
              <p className="prep-muted">尚未生成辩位分工，可重新生成提纲补齐（或去「智能引导」查看培训技术动作卡）。</p>
            ) : (
              <div className="prep-pos-grid">
                {positionPlan.map((pos, index) => {
                  const actions = Array.isArray(pos.actions) ? pos.actions : [];
                  const pitfalls = Array.isArray(pos.pitfalls) ? pos.pitfalls : [];
                  return (
                    <article key={pos.id || `pos-${index}`} className="prep-pos-card">
                      <div className="prep-pos-head">
                        <span className="prep-pos-role">{pos.position || `辩位 ${index + 1}`}</span>
                        {pos.focus && <span className="prep-pos-focus">{pos.focus}</span>}
                      </div>
                      {actions.length > 0 && (
                        <ul className="prep-pos-actions">
                          {actions.map((a, i) => (
                            <li key={i}>{a}</li>
                          ))}
                        </ul>
                      )}
                      {pitfalls.length > 0 && (
                        <div className="prep-pos-pitfalls">
                          <span className="prep-cross-label">常见坑</span>
                          <ul>
                            {pitfalls.map((p, i) => (
                              <li key={i}>{p}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 模考计划 */}
          <section className="prep-card prep-outline-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">模考计划</h3>
                <p className="prep-section-sub">
                  正赛前至少 3 场模辩：用模辩练现挂、检验预判与数据对冲、暴露问题后回补提纲与共享资料。
                </p>
              </div>
              {mootRounds.length > 0 && <span className="prep-section-count">{mootRounds.length} 轮模考</span>}
            </div>
            {mootRounds.length === 0 && mootRules.length === 0 ? (
              <p className="prep-muted">尚未生成模考计划，可重新生成提纲补齐；也可到「智能引导」查看默认模考建议。</p>
            ) : (
              <DrillPlanBlock drillPlan={{ rounds: mootRounds, rules: mootRules }} emptyText="尚无模考计划。" />
            )}
          </section>

          <div className="prep-outline-foot">
            <div className="prep-outline-foot-text">
              <PrepIcon name="sparkles" size={15} />
              <span>提纲是“骨架”：下一步把每条证据需求变成检索词（正查 / 反查 / 口径核实），再到「共享资料」核实入库。</span>
            </div>
            <div className="prep-outline-foot-actions">
              <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate('evidence')}>
                <PrepIcon name="search" size={14} /> 去生成检索建议
              </button>
              <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => onNavigate('materials', { type: 'material-form' })}>
                <PrepIcon name="plus" size={14} /> 添加共享资料
              </button>
              <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => onNavigate('validation')}>
                <PrepIcon name="chart" size={14} /> 去培训验证
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
