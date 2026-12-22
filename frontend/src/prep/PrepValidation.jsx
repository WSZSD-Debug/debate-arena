import { useCallback, useEffect, useState } from 'react';
import * as prepApi from './prepApi';
import {
  debateStatusLabel,
  formatFullTime,
  formatPercent,
  formatScore,
  formatTime,
  levelOfScore,
  levelTone,
  safeHttpUrl,
  truncate,
} from './prepUtils';
import { PrepEmpty, PrepIcon, PrepInlineError, PrepLoading, PrepScoreRing, PrepSpinner } from './PrepUi';

/**
 * 8 项指标（权重合计 1，与 backend/src/prep/validation.js 的 WEIGHTS 一致）。
 * 培训校准（v2）：新增 mechanismCoverage 机制举证覆盖（评委「不听没有机理层面举证的论断」）；
 * argumentCoverage 降为 5%；readiness 复用 5 维引导分（setup/framework/research/clash/drill）。
 */
const METRIC_DEFS = [
  { key: 'readiness', label: '备赛就绪度', kind: 'score', weight: 0.2, icon: 'target', tone: 'teal', desc: '复用 5 维备赛引导的 readiness 加权得分（0–100：辩题设定 10% · 拆题立论 30% · 资料证据 20% · 攻防质询 25% · 辩位演练 15%），反映备赛侧完成度。' },
  { key: 'evidenceCoverage', label: '证据需求覆盖', kind: 'ratio', weight: 0.15, icon: 'layers', tone: 'violet', desc: '已被共享资料覆盖的证据需求 / 全部证据需求；证明材料是否真的找齐。' },
  { key: 'searchedSuggestionRate', label: '检索执行率', kind: 'ratio', weight: 0.1, icon: 'search', tone: 'blue', desc: '已执行检索的建议 / 全部检索建议；反映正查／反查／口径核实建议是否被落实。' },
  { key: 'prepCitationShare', label: '备赛资料引用占比', kind: 'ratio', weight: 0.2, icon: 'link', tone: 'teal', desc: '可追溯到本房间共享资料的有效引用 / 全部有效引用；反映备赛资料在实战中的使用率。' },
  { key: 'citationValidity', label: '引用有效率', kind: 'ratio', weight: 0.15, icon: 'shield', tone: 'green', desc: '有效引用 /（有效引用 + 无效引用）；无效引用即模型编造、资料库中不存在的编号。' },
  { key: 'argumentCoverage', label: '论点覆盖', kind: 'ratio', weight: 0.05, icon: 'flag', tone: 'blue', desc: '在实战发言中被关键词命中或引用了关联材料的论点 / 全部论点（启发式）。' },
  { key: 'mechanismCoverage', label: '机制举证覆盖', kind: 'ratio', weight: 0.05, icon: 'bulb', tone: 'amber', desc: '论点机制（mechanism）关键词在我方发言中被命中的论点数 / 全部论点；对应评委「只听有机理举证的论断」（启发式）。' },
  { key: 'opponentHitRate', label: '攻防预判命中率', kind: 'ratio', weight: 0.1, icon: 'swap', tone: 'rose', desc: '对方发言命中了我方预判关键词（含数据对冲）的条目 / 全部预判（启发式）。' },
];

const COMPOSITE_HINT = {
  起步: '准备与实战之间还有明显落差，优先补证据需求、逻辑链与攻防预判。',
  成形: '基础已具备，建议针对下方低分项逐项补齐，再打一场验证对比。',
  扎实: '备赛成果已在实战中较好体现，继续打磨机制举证、引用可追溯性与攻防命中。',
  可上场: '备赛与实战衔接良好，可重点复盘表达、临场反应等自动指标之外的部分。',
};

const toPct = (def, raw) => {
  const n = Number(raw);
  if (Number.isNaN(n)) return 0;
  return def.kind === 'score' ? Math.min(100, Math.max(0, n)) : Math.min(100, Math.max(0, n * 100));
};

const toDisplay = (def, raw) => {
  const n = Number(raw);
  if (Number.isNaN(n)) return def.kind === 'score' ? '0' : '0%';
  return def.kind === 'score' ? formatScore(n) : formatPercent(n);
};

/**
 * 培训验证：选择竞技场辩论 → 取详情 → POST validation → 展示综合得分、指标条、明细、建议、历史报告与口径说明。
 * 验证是“备赛 → 实战”的闭环，不修改竞技场数据，也不是竞技场的前置依赖。
 */
export default function PrepValidation({ room, memberId, notify, onRoomUpdate, onNavigate, onLaunch }) {
  const [debates, setDebates] = useState([]);
  const [debatesLoading, setDebatesLoading] = useState(true);
  const [debatesError, setDebatesError] = useState('');
  const [selectedDebateId, setSelectedDebateId] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const [selectedReportId, setSelectedReportId] = useState('');

  const applyDebates = useCallback((list) => {
    const sorted = [...list].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    setDebates(sorted);
    setSelectedDebateId((prev) => {
      if (prev && sorted.some((d) => d.id === prev)) return prev;
      const finished = sorted.find((d) => d.status === 'finished');
      return (finished || sorted[0])?.id || '';
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    prepApi
      .listArenaDebates()
      .then((res) => {
        if (!cancelled) applyDebates(Array.isArray(res?.debates) ? res.debates : []);
      })
      .catch((err) => {
        if (!cancelled) setDebatesError(err?.message || '加载竞技场辩论列表失败。');
      })
      .finally(() => {
        if (!cancelled) setDebatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyDebates]);

  const handleRefreshDebates = async () => {
    if (debatesLoading) return;
    setDebatesLoading(true);
    setDebatesError('');
    try {
      const res = await prepApi.listArenaDebates();
      applyDebates(Array.isArray(res?.debates) ? res.debates : []);
    } catch (err) {
      setDebatesError(err?.message || '加载竞技场辩论列表失败。');
    } finally {
      setDebatesLoading(false);
    }
  };

  const selectedDebate = debates.find((d) => d.id === selectedDebateId) || null;

  // 报告最多保留 20 份，直接排序即可（避免无谓的 memo 依赖问题）
  const reportList = Array.isArray(room?.validationReports) ? room.validationReports : [];
  const reports = [...reportList].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  const selectedReport = reports.find((r) => r.id === selectedReportId) || reports[0] || null;

  const handleGenerate = async () => {
    if (generating) return;
    if (!selectedDebateId) {
      setGenError('请先选择一场竞技场辩论。');
      return;
    }
    setGenerating(true);
    setGenError('');
    try {
      const detail = await prepApi.getArenaDebate(selectedDebateId);
      const debate = detail?.debate;
      if (!debate) throw new Error('未获取到辩论详情，可能这场辩论已被删除，请刷新列表。');
      const history = Array.isArray(debate.history) ? debate.history : [];
      const payload = {
        id: debate.id || selectedDebateId,
        topic: debate.topic || '',
        rounds: Array.isArray(debate.rounds) ? debate.rounds : [],
        history,
        library: Array.isArray(debate.library) ? debate.library : [],
      };
      const res = await prepApi.createValidationReport(room.id, memberId, payload);
      if (res?.room) onRoomUpdate(res.room);
      let newReportId = res?.report?.id || '';
      if (!newReportId && Array.isArray(res?.room?.validationReports) && res.room.validationReports.length > 0) {
        const list = res.room.validationReports;
        newReportId = list[list.length - 1]?.id || '';
      }
      if (newReportId) setSelectedReportId(newReportId);
      notify(
        'success',
        history.length > 0
          ? '验证报告已生成，并已追加到历史报告。'
          : '验证报告已生成（该辩论暂无发言记录，引用与命中类指标可能为 0）。',
      );
    } catch (err) {
      setGenError(err?.message || '生成验证报告失败，请稍后重试。');
    } finally {
      setGenerating(false);
    }
  };

  /* ============ 报告数据整理 ============ */
  const metrics = selectedReport?.metrics || {};
  const weights = selectedReport?.weights || {};
  const counts = selectedReport?.counts || {};
  const breakdown = selectedReport?.breakdown || {};
  const citeBreakdown = breakdown.citations || {};

  const composite = Number(metrics.composite) || 0;
  const compositeLevel = levelOfScore(composite);

  const argRows = Array.isArray(breakdown.arguments) ? breakdown.arguments : [];
  const needRows = Array.isArray(breakdown.needs) ? breakdown.needs : [];
  const oppRows = Array.isArray(breakdown.opposing) ? breakdown.opposing : [];
  const unmatched = Array.isArray(citeBreakdown.unmatchedSources) ? citeBreakdown.unmatchedSources : [];
  const reportSuggestions = Array.isArray(selectedReport?.suggestions) ? selectedReport.suggestions : [];
  const reportNotes = Array.isArray(selectedReport?.notes) ? selectedReport.notes : [];

  const argTotal = counts.arguments ?? argRows.length;
  const argMatched = counts.argumentsMatched ?? argRows.filter((a) => a.matchedInDebate).length;
  const mechTotal = argRows.length;
  const mechMatched = counts.mechanismMatched ?? argRows.filter((a) => a.mechanismMatched).length;
  const needTotal = counts.needs ?? needRows.length;
  const needCovered = counts.needsCovered ?? needRows.filter((n) => n.covered).length;
  const oppTotal = counts.opposing ?? oppRows.length;
  const oppHits = counts.opponentHits ?? oppRows.filter((o) => o.hit).length;
  const validCitations = counts.validCitations ?? citeBreakdown.valid ?? 0;
  const invalidCitations = counts.invalidCitations ?? citeBreakdown.invalid ?? 0;
  const traceableCitations = counts.traceableCitations ?? citeBreakdown.traceable ?? 0;
  const suggestionTotal = counts.suggestions ?? 0;
  const suggestionSearched = counts.suggestionsSearched ?? 0;
  const speeches = counts.speeches ?? 0;

  const selectIdleHint = (() => {
    if (!selectedDebate) return '';
    if (selectedDebate.currentRound === 0) return '该辩论尚未产生发言，引用与命中类指标可能为 0；仍可生成报告。';
    if (selectedDebate.status === 'running') return '该辩论尚未结束，报告将基于当前已完成的发言计算；结束后可再次生成对比。';
    if (selectedDebate.status === 'finished') return '该辩论已结束，可基于完整发言记录生成报告。';
    return '';
  })();

  return (
    <div className="prep-validation">
      <div className="prep-tab-head">
        <div className="prep-tab-head-main">
          <h2 className="prep-tab-title">
            <PrepIcon name="chart" size={20} /> 培训验证
          </h2>
          <p className="prep-tab-desc">
            按六场培训与实战赛评委述票口径，把本房间的备赛成果与一场竞技场实战对照：综合得分、证据覆盖、检索执行、引用可追溯性、论点覆盖、机制举证覆盖与攻防预判命中。
          </p>
        </div>
      </div>

      <div className="prep-val-top">
        {/* 选择与生成 */}
        <section className="prep-card prep-val-generate" data-prep-anchor="validation-select">
          <div className="prep-val-note">
            <PrepIcon name="info" size={15} />
            <span>
              验证是“备赛 → 实战”的<strong>闭环</strong>，不是竞技场的前置依赖：它只读取已完成的辩论记录，不会修改或回写辩论；生成后可回到提纲、证据与资料补强，再打一场对比提升。
            </span>
          </div>

          {debatesError && (
            <PrepInlineError text={`加载辩论列表失败：${debatesError}`} onClose={() => setDebatesError('')} />
          )}

          {debatesLoading && debates.length === 0 && <PrepLoading compact label="正在加载竞技场辩论列表…" />}

          {!debatesLoading && !debatesError && debates.length === 0 && (
            <PrepEmpty
              icon="chart"
              title="竞技场还没有辩论记录"
              desc="先去竞技场完成至少一场辩论（可以点右上角「用备赛资料开赛」带上本房间共享资料），再回来生成验证报告。"
            >
              <button type="button" className="prep-btn prep-btn-primary" onClick={onLaunch}>
                <PrepIcon name="play" size={14} /> 用备赛资料开赛
              </button>
              <button type="button" className="prep-btn prep-btn-ghost" onClick={handleRefreshDebates}>
                <PrepIcon name="refresh" size={14} /> 刷新列表
              </button>
            </PrepEmpty>
          )}

          {debates.length > 0 && (
            <>
              <div className="prep-val-select-row">
                <div className="prep-field prep-val-select-field">
                  <label className="prep-label" htmlFor="prep-val-debate">
                    选择竞技场辩论
                    <span className="prep-label-hint">共 {debates.length} 场</span>
                  </label>
                  <select
                    id="prep-val-debate"
                    className="prep-select"
                    value={selectedDebateId}
                    onChange={(e) => setSelectedDebateId(e.target.value)}
                    disabled={generating}
                  >
                    {debates.map((d) => (
                      <option key={d.id} value={d.id}>
                        {truncate(d.topic || '未命名辩题', 36)} · {debateStatusLabel(d.status)} · {d.currentRound ?? 0}/{d.totalRounds ?? 0} 轮
                      </option>
                    ))}
                  </select>
                </div>
                <div className="prep-val-select-actions">
                  <button type="button" className="prep-btn prep-btn-ghost" onClick={handleRefreshDebates} disabled={debatesLoading || generating}>
                    <PrepIcon name="refresh" size={14} className={debatesLoading ? 'prep-spin' : ''} /> {debatesLoading ? '刷新中…' : '刷新列表'}
                  </button>
                  <button type="button" className="prep-btn prep-btn-primary" onClick={handleGenerate} disabled={generating || !selectedDebateId}>
                    {generating ? (
                      <>
                        <PrepSpinner size={14} /> 生成中…
                      </>
                    ) : (
                      <>
                        <PrepIcon name="sparkles" size={14} /> 生成验证报告
                      </>
                    )}
                  </button>
                </div>
              </div>

              {selectedDebate && (
                <div className="prep-val-selected">
                  <span className={`prep-chip prep-chip-sm ${selectedDebate.status === 'finished' ? 'prep-chip-green' : selectedDebate.status === 'running' ? 'prep-chip-teal' : 'prep-chip-amber'}`}>
                    {debateStatusLabel(selectedDebate.status)}
                  </span>
                  <span className="prep-meta-item">
                    已进行 {selectedDebate.currentRound ?? 0}/{selectedDebate.totalRounds ?? 0} 轮
                  </span>
                  {selectedDebate.createdAt && (
                    <span className="prep-meta-item">
                      <PrepIcon name="clock" size={13} /> 创建于 {formatTime(selectedDebate.createdAt)}
                    </span>
                  )}
                  <span className="prep-meta-item prep-val-debate-id">辩论 ID：{selectedDebate.id}</span>
                </div>
              )}
              {selectIdleHint && (
                <div className="prep-val-hint-line">
                  <PrepIcon name="info" size={14} /> {selectIdleHint}
                </div>
              )}
            </>
          )}

          <PrepInlineError text={genError} onClose={() => setGenError('')} />

          {generating && (
            <div className="prep-progress-card" role="status" aria-live="polite">
              <PrepSpinner size={18} />
              <div className="prep-progress-text">
                <strong>正在读取辩论记录并计算验证指标…</strong>
                <span>会依次读取辩论详情、匹配论点与证据需求、核对引用来源，通常几秒内完成。</span>
              </div>
            </div>
          )}

          <p className="prep-val-generate-note">
            <PrepIcon name="shield" size={13} /> 报告会追加到本房间的验证历史（最多保留 20 份）；同一场辩论可重复生成，用于不同备赛阶段的对比。
          </p>
        </section>

        {/* 历史报告 */}
        <section className="prep-card prep-val-history">
          <div className="prep-section-head">
            <div>
              <h3 className="prep-section-title">
                <PrepIcon name="history" size={17} /> 历史报告
              </h3>
              <p className="prep-section-sub">点击切换查看；最新报告排在最前。</p>
            </div>
            <span className="prep-section-count">{reports.length} 份</span>
          </div>
          {reports.length === 0 ? (
            <p className="prep-muted">还没有历史报告。生成第一份后会自动出现在这里，方便对比不同阶段的准备效果。</p>
          ) : (
            <ul className="prep-history-list">
              {reports.map((r) => {
                const active = selectedReport?.id === r.id;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      className={`prep-history-item ${active ? 'is-active' : ''}`}
                      onClick={() => setSelectedReportId(r.id)}
                      aria-pressed={active}
                    >
                      <span className="prep-history-main">
                        <span className="prep-history-topic">{r.topic || '未命名辩论'}</span>
                        <span className="prep-history-meta">
                          {formatTime(r.createdAt) || '时间未知'}
                          {r.debateId ? ` · ${r.debateId}` : ''}
                        </span>
                      </span>
                      <span className="prep-history-score">
                        <strong>{formatScore(r.metrics?.composite)}</strong>
                        <span>综合</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {!selectedReport && !generating && (
        <div className="prep-card">
          <PrepEmpty
            icon="chart"
            title="生成第一份验证报告"
            desc="选择一场竞技场辩论并点击「生成验证报告」，这里会展示综合得分、7 项指标条、论点/需求/对方命中明细、不可追溯来源与改进建议。"
          >
            {debates.length === 0 ? (
              <button type="button" className="prep-btn prep-btn-ghost" onClick={handleRefreshDebates}>
                <PrepIcon name="refresh" size={14} /> 刷新辩论列表
              </button>
            ) : (
              <button type="button" className="prep-btn prep-btn-primary" onClick={handleGenerate} disabled={generating || !selectedDebateId}>
                <PrepIcon name="sparkles" size={14} /> 生成验证报告
              </button>
            )}
          </PrepEmpty>
        </div>
      )}

      {selectedReport && (
        <>
          {/* 综合得分 */}
          <section className="prep-card prep-report-hero">
            <div className="prep-report-hero-main">
              <div className="prep-report-kicker">
                <PrepIcon name="chart" size={14} /> 综合得分 · 备赛 → 实战闭环
              </div>
              <h3 className="prep-report-topic">{selectedReport.topic || '未命名辩论'}</h3>
              <div className="prep-report-meta">
                <span>
                  <PrepIcon name="clock" size={13} /> {formatFullTime(selectedReport.createdAt) || '时间未知'}
                </span>
                {selectedReport.debateId && <span>辩论 ID：{selectedReport.debateId}</span>}
                <span>报告 ID：{selectedReport.id}</span>
              </div>
              <div className="prep-report-level-row">
                <span className={`prep-level prep-level-${levelTone(compositeLevel)}`}>{compositeLevel}</span>
                <span className="prep-report-level-hint">{COMPOSITE_HINT[compositeLevel] || COMPOSITE_HINT.起步}</span>
              </div>
              <div className="prep-report-formula">
                综合得分 = 8 项指标按权重加权（满分 100）：就绪度 20% · 证据覆盖 15% · 检索执行 10% · 备赛引用占比 20% · 引用有效率 15% · 论点覆盖 5% · 机制举证覆盖 5% · 攻防命中 10%
              </div>
            </div>
            <div className="prep-report-hero-ring">
              <PrepScoreRing value={composite} size={132} stroke={10} gradId="prep-ring-report" label={`综合得分 ${formatScore(composite)} 分，满分 100`}>
                <span className="prep-ring-num prep-ring-num-lg">{formatScore(composite)}</span>
                <span className="prep-ring-unit">/100</span>
              </PrepScoreRing>
              <span className="prep-report-hero-ring-label">综合得分</span>
            </div>
          </section>

          {/* 数据概览 */}
          <div className="prep-count-strip">
            <div className="prep-count-item">
              <span className="prep-count-num">{speeches}</span>
              <span className="prep-count-label">发言条数</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num prep-stat-num-teal">
                {argMatched}
                <span className="prep-stat-den">/{argTotal}</span>
              </span>
              <span className="prep-count-label">论点命中</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num prep-stat-num-amber">
                {mechMatched}
                <span className="prep-stat-den">/{mechTotal}</span>
              </span>
              <span className="prep-count-label">机制举证命中</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num prep-stat-num-violet">
                {needCovered}
                <span className="prep-stat-den">/{needTotal}</span>
              </span>
              <span className="prep-count-label">需求覆盖</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num prep-stat-num-green">{validCitations}</span>
              <span className="prep-count-label">有效引用</span>
            </div>
            <div className={`prep-count-item ${invalidCitations > 0 ? 'is-warn' : ''}`}>
              <span className="prep-count-num">{invalidCitations}</span>
              <span className="prep-count-label">无效引用</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num">{traceableCitations}</span>
              <span className="prep-count-label">可追溯引用</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num prep-stat-num-amber">
                {oppHits}
                <span className="prep-stat-den">/{oppTotal}</span>
              </span>
              <span className="prep-count-label">对方论点命中</span>
            </div>
            <div className="prep-count-item">
              <span className="prep-count-num">
                {suggestionSearched}
                <span className="prep-stat-den">/{suggestionTotal}</span>
              </span>
              <span className="prep-count-label">已检索建议</span>
            </div>
          </div>

          {/* 指标条 */}
          <section className="prep-card prep-report-metrics">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">各项指标</h3>
                <p className="prep-section-sub">百分比指标统一按 0–100% 展示；低于 60% 的指标标为“待提升”，可作为下一轮备赛重点。</p>
              </div>
            </div>
            <div className="prep-metric-grid">
              {METRIC_DEFS.map((def) => {
                const raw = metrics[def.key];
                const pct = toPct(def, raw);
                const weight = Number(weights[def.key] ?? def.weight);
                const low = pct < 60;
                return (
                  <div key={def.key} className={`prep-metric prep-metric-${def.tone} ${low ? 'is-low' : ''}`}>
                    <div className="prep-metric-head">
                      <span className="prep-metric-label">
                        <PrepIcon name={def.icon} size={14} /> {def.label}
                      </span>
                      <span className="prep-metric-weight">权重 {Math.round(weight * 100)}%</span>
                    </div>
                    <div className="prep-metric-value-row">
                      <span className="prep-metric-value">{toDisplay(def, raw)}</span>
                      {low && <span className="prep-metric-flag">待提升</span>}
                    </div>
                    <div
                      className="prep-metric-bar"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(pct)}
                      aria-label={def.label}
                    >
                      <div className={`prep-metric-fill prep-metric-fill-${def.tone}`} style={{ width: `${pct}%` }} />
                    </div>
                    <p className="prep-metric-desc">{def.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 明细 */}
          <div className="prep-report-grid">
            {/* 论点覆盖明细 */}
            <section className="prep-card prep-bd-section">
              <div className="prep-section-head">
                <div>
                  <h3 className="prep-section-title">论点覆盖与机制举证明细</h3>
                  <p className="prep-section-sub">“发言命中”= 我方发言出现论点关键词；“机制举证”= 发言中出现该论点机制的关键词；“引用关联资料”= 引用了关联到该论点的共享资料。</p>
                </div>
                <span className="prep-section-count">{argRows.length} 个论点</span>
              </div>
              {argRows.length === 0 ? (
                <p className="prep-muted">本房间还没有论点提纲，无法评估论点覆盖与机制举证。生成提纲后重新生成报告即可。</p>
              ) : (
                <ul className="prep-bd-list">
                  {argRows.map((a, i) => (
                    <li key={a.id || `arg-${i}`} className="prep-bd-row">
                      <div className="prep-bd-title-row">
                        <span className={`prep-bd-dot ${a.matchedInDebate ? 'is-ok' : 'is-miss'}`} aria-hidden="true">
                          <PrepIcon name={a.matchedInDebate ? 'check' : 'close'} size={11} strokeWidth={2.4} />
                        </span>
                        <span className="prep-bd-title">{a.title || '未命名论点'}</span>
                      </div>
                      <div className="prep-bd-tags">
                        <span className={`prep-bd-status ${a.matchedInDebate ? 'is-ok' : 'is-miss'}`}>{a.matchedInDebate ? '发言命中' : '发言未命中'}</span>
                        <span className={`prep-bd-status ${a.mechanismMatched ? 'is-ok' : 'is-miss'}`}>{a.mechanismMatched ? '机制已举证' : '机制未讲出'}</span>
                        <span className={`prep-bd-status ${a.evidenceCited ? 'is-ok' : 'is-miss'}`}>{a.evidenceCited ? '引用了关联资料' : '未引用关联资料'}</span>
                        <span className="prep-bd-status is-muted">关联资料 {a.linkedMaterialCount ?? 0} 条</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 证据需求 */}
            <section className="prep-card prep-bd-section">
              <div className="prep-section-head">
                <div>
                  <h3 className="prep-section-title">证据需求明细</h3>
                  <p className="prep-section-sub">“资料已覆盖”= 已有共享资料关联到该需求；“实战已引用”= 相关引用出现在发言中。</p>
                </div>
                <span className="prep-section-count">{needRows.length} 条需求</span>
              </div>
              {needRows.length === 0 ? (
                <p className="prep-muted">提纲中还没有证据需求，或尚未生成提纲；先在提纲中拆分需求并添加资料后重新验证。</p>
              ) : (
                <ul className="prep-bd-list">
                  {needRows.map((n, i) => (
                    <li key={n.id || `need-${i}`} className="prep-bd-row">
                      <div className="prep-bd-title-row">
                        <span className={`prep-bd-dot ${n.covered ? 'is-ok' : 'is-miss'}`} aria-hidden="true">
                          <PrepIcon name={n.covered ? 'check' : 'close'} size={11} strokeWidth={2.4} />
                        </span>
                        <span className="prep-bd-title prep-bd-title-soft">{n.description || '未命名证据需求'}</span>
                      </div>
                      <div className="prep-bd-tags">
                        <span className={`prep-bd-status ${n.covered ? 'is-ok' : 'is-miss'}`}>{n.covered ? '资料已覆盖' : '资料未覆盖'}</span>
                        <span className={`prep-bd-status ${n.citedInDebate ? 'is-ok' : 'is-miss'}`}>{n.citedInDebate ? '实战已引用' : '实战未引用'}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* 对方论点命中 */}
          <section className="prep-card prep-bd-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">对方论点命中</h3>
                <p className="prep-section-sub">检查对方发言是否出现我方预判的关键词；命中会记录首个轮次、发言人与片段（启发式，可能存在同义表达漏判）。</p>
              </div>
              <span className="prep-section-count">
                命中 {oppHits}/{oppTotal}
              </span>
            </div>
            {oppRows.length === 0 ? (
              <p className="prep-muted">还没有预判对方论点；可先在「论点提纲」中生成预判并重新验证。</p>
            ) : (
              <ul className="prep-opp-hit-list">
                {oppRows.map((o, i) => (
                  <li key={o.id || `opp-${i}`} className={`prep-opp-hit ${o.hit ? 'is-hit' : ''}`}>
                    <div className="prep-opp-hit-head">
                      <span className={`prep-bd-status ${o.hit ? 'is-ok' : 'is-miss'}`}>{o.hit ? '预判命中' : '未命中'}</span>
                      <span className="prep-opp-hit-title">{o.title || '未命名预判'}</span>
                    </div>
                    {o.hit ? (
                      <div className="prep-opp-hit-body">
                        <div className="prep-opp-hit-meta">
                          {o.hitRound !== undefined && o.hitRound !== null && <span className="prep-chip prep-chip-sm">第 {o.hitRound} 轮</span>}
                          {o.hitBy && <span className="prep-chip prep-chip-sm prep-chip-amber">{o.hitBy}</span>}
                        </div>
                        {o.hitSnippet && <blockquote className="prep-opp-hit-snippet">“{o.hitSnippet}”</blockquote>}
                      </div>
                    ) : (
                      <p className="prep-opp-hit-miss">对方发言中未出现该预判的关键词；可能是对方没打这个点，也可能是同义表达未被关键词规则识别。</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 引用与不可追溯来源 */}
          <section className="prep-card prep-bd-section">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">引用与可追溯性</h3>
                <p className="prep-section-sub">有效引用 = 编号在资料库中存在；可追溯 = 来源链接或标题能对应到本房间共享资料。不可追溯来源列出有效但未匹配到备赛资料的引用。</p>
              </div>
              <div className="prep-cite-summary">
                <span className="prep-chip prep-chip-sm prep-chip-green">有效 {validCitations}</span>
                <span className={`prep-chip prep-chip-sm ${invalidCitations > 0 ? 'prep-chip-red' : ''}`}>无效 {invalidCitations}</span>
                <span className="prep-chip prep-chip-sm prep-chip-teal">可追溯 {traceableCitations}</span>
              </div>
            </div>
            {invalidCitations > 0 && (
              <div className="prep-inline-note prep-inline-note-warn">
                <PrepIcon name="warning" size={15} />
                <span>本场出现 {invalidCitations} 条无效引用：模型引用了资料库中不存在的编号（编造引用），建议复盘辩手的检索与引用行为。</span>
              </div>
            )}
            {unmatched.length === 0 ? (
              <p className="prep-muted">
                {validCitations > 0
                  ? '没有不可追溯来源：所有有效引用都能对应到本房间的共享资料。'
                  : '本场没有有效引用，暂无可追溯性数据；可在下一场前把关键资料加入共享资料并关联论点，鼓励辩手引用。'}
              </p>
            ) : (
              <>
                <p className="prep-unmatched-intro">
                  以下 {unmatched.length} 个来源被有效引用，但未匹配到本房间共享资料（可能来自辩手联网搜索、资料库中的旧资料，或标题差异）：
                </p>
                <ul className="prep-unmatched-list">
                  {unmatched.map((s, i) => {
                    const safe = safeHttpUrl(s.url);
                    return (
                      <li key={`${s.id || 'src'}-${i}`}>
                        <span className="prep-cite-id">[{s.id || `S${i + 1}`}]</span>
                        {safe ? (
                          <a href={safe} target="_blank" rel="noreferrer" title={s.url}>
                            {s.title || '未命名来源'} <PrepIcon name="external" size={11} />
                          </a>
                        ) : (
                          <span>{s.title || '未命名来源'}</span>
                        )}
                        {s.url && <span className="prep-unmatched-url">{s.url}</span>}
                      </li>
                    );
                  })}
                </ul>
                <p className="prep-panel-hint">
                  若这些来源对论证重要，建议补充到「共享资料」并标注关联论点；下次验证时即可计入“备赛资料引用占比”。
                </p>
              </>
            )}
          </section>

          {/* 改进建议 */}
          <section className="prep-card prep-report-suggest">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">
                  <PrepIcon name="bulb" size={17} /> 改进建议
                </h3>
                <p className="prep-section-sub">根据低分项自动生成；建议结合下方“评估方式”一起看。</p>
              </div>
            </div>
            {reportSuggestions.length === 0 ? (
              <p className="prep-muted">本报告没有自动改进建议，可根据指标条与明细自行复盘。</p>
            ) : (
              <ol className="prep-suggest-list">
                {reportSuggestions.map((s, i) => (
                  <li key={i}>
                    <span className="prep-suggest-num">{i + 1}</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
            )}
            <div className="prep-report-suggest-actions">
              <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate('outline')}>
                <PrepIcon name="layers" size={14} /> 回提纲补强
              </button>
              <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => onNavigate('evidence')}>
                <PrepIcon name="search" size={14} /> 去证据检索
              </button>
              <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => onNavigate('materials')}>
                <PrepIcon name="folder" size={14} /> 去共享资料
              </button>
            </div>
          </section>

          {/* 口径说明与评估方式 */}
          <section className="prep-card prep-report-notes">
            <div className="prep-section-head">
              <div>
                <h3 className="prep-section-title">
                  <PrepIcon name="book" size={17} /> 口径说明与评估方式
                </h3>
                <p className="prep-section-sub">自动指标可复算、可对比；涉及表达与临场的部分建议结合人工/评委 rubric。</p>
              </div>
            </div>
            {reportNotes.length > 0 && (
              <>
                <h4 className="prep-subhead">报告口径说明</h4>
                <ul className="prep-note-list">
                  {reportNotes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              </>
            )}
            <h4 className="prep-subhead">评估方式与边界</h4>
            <ul className="prep-note-list">
              <li>
                <strong>自动指标：</strong>基于本房间的提纲（含逻辑链、预判与数据对冲、摸打结堵质询、底线让步、辩位分工与模考计划）、证据需求、共享资料与辩论记录（发言文本、引用编号、来源）计算；权重见“各项指标”，综合得分 = 100 × Σ(指标 × 权重)，保留 1 位小数。培训口径：机制举证覆盖对应评委「不听没有机理层面举证的论断」。
              </li>
              <li>
                <strong>启发式边界：</strong>论点覆盖、机制举证覆盖与对方命中采用关键词/引用匹配，可能漏掉同义表达或反讽，也可能因关键词重合误判；机制举证只判「机制关键词是否说出」，不判机制逻辑是否正确。引用可追溯性依赖“链接或标题匹配”，标题差异可能造成误判。指标用于发现落差，不替代人工判断。
              </li>
              <li>
                <strong>人工/评委 rubric（按六场培训与实战赛评委述票口径）：</strong>定义与判准合题性、机制举证深度、数据实证与数据对冲/口径、交锋回应与战场推进、技术动作（三辩摸打结堵、四辩打扫战场）、底线与团队/价值回扣等无法自动衡量的部分，建议由 3 名评委/队内互评按 1–5 分独立打分，与自动报告交叉印证。
              </li>
              <li>
                <strong>使用闭环：</strong>查看低分项与明细 → 回到论点提纲 / 证据检索 / 共享资料补强 → 下一场辩论后再次生成报告，对比指标变化；历史报告会保留最近 20 份。
              </li>
              <li>
                <strong>边界：</strong>验证不是竞技场的前置依赖，只读取已完成的辩论记录，不修改辩论与房间资料，也不会影响竞技场运行。
              </li>
            </ul>
            <p className="prep-report-disclaimer">
              注：本报告为备赛辅助与培训反馈工具，不构成比赛判罚或胜负结论；请结合真实赛制、评委标准与队内讨论使用。
            </p>
          </section>
        </>
      )}
    </div>
  );
}
