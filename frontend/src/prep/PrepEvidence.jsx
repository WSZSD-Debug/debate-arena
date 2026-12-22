import { useState } from 'react';
import * as prepApi from './prepApi';
import {
  copyText,
  formatFullTime,
  modelConfigHint,
  queryKindCounts,
  queryKindMeta,
  safeHttpUrl,
  truncate,
  withModelHint,
} from './prepUtils';
import { PrepEmpty, PrepIcon, PrepInlineError, PrepSpinner } from './PrepUi';

const resultKey = (suggestionId, kind, query) => `${suggestionId || ''}::${kind}::${query || ''}`;

/** 单条检索结果反馈：成功新增列表 / 未配置搜索 / 失败 */
function ResearchResult({ result, onManualAdd }) {
  if (!result) return null;
  if (result.searchConfigured === false) {
    return (
      <div className="prep-research-result is-warn">
        <PrepIcon name="warning" size={13} />
        <div className="prep-research-result-body">
          <span>
            <strong>未配置联网搜索：</strong>
            {result.message}
          </span>
          <span>可复制检索词，到「共享资料」手动添加这条证据。</span>
          <div className="prep-research-result-actions">
            <button type="button" className="prep-btn prep-btn-secondary prep-btn-xs" onClick={onManualAdd}>
              <PrepIcon name="plus" size={12} /> 去共享资料手动添加
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (result.error) {
    return (
      <div className="prep-research-result is-error">
        <PrepIcon name="warning" size={13} />
        <div className="prep-research-result-body">
          <span>检索失败：{result.error}</span>
        </div>
      </div>
    );
  }
  const added = Array.isArray(result.added) ? result.added : [];
  return (
    <div className={`prep-research-result ${added.length > 0 ? 'is-ok' : 'is-muted'}`}>
      <PrepIcon name={added.length > 0 ? 'check-circle' : 'info'} size={13} />
      <div className="prep-research-result-body">
        <span>
          {added.length > 0 ? `本次检索新增 ${added.length} 条资料` : '本次检索没有新增资料'}
          {result.duplicates ? `（去重 ${result.duplicates} 条，已复用并关联）` : ''}，已写入共享资料。
        </span>
        {added.length > 0 && (
          <ul className="prep-research-added">
            {added.map((m, i) => {
              const safe = safeHttpUrl(m?.url);
              return (
                <li key={m?.id || `added-${i}`}>
                  <PrepIcon name="link" size={11} />
                  {safe ? (
                    <a href={safe} target="_blank" rel="noreferrer" title={m?.url || ''}>
                      {m?.title || '未命名资料'}
                    </a>
                  ) : (
                    <span>{m?.title || '未命名资料'}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * 证据检索：生成检索建议、按论点分组、检索词一键检索、来源优先级、反面检索、核验提示、状态与结果反馈。
 */
export default function PrepEvidence({ room, modelConfig, memberId, notify, onRoomUpdate, onNavigate, onRefresh, syncing }) {
  const dossier = room?.dossier || {};
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const opposing = Array.isArray(dossier.opposingArguments) ? dossier.opposingArguments : [];
  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  const materials = Array.isArray(room?.materials) ? room.materials : [];
  const stats = room?.stats || {};

  const hasOutline = Boolean(dossier.generatedAt || args.length > 0 || opposing.length > 0 || suggestions.length > 0);

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [researchResults, setResearchResults] = useState({});
  const [searchMissing, setSearchMissing] = useState(null);
  const configHint = modelConfigHint(modelConfig);

  // 数据量很小（建议通常 4–20 条），直接计算即可，避免无谓的 memo 依赖问题
  const materialById = new Map();
  for (const m of materials) materialById.set(m.id, m);

  const groups = (() => {
    const argMap = new Map(args.map((a) => [a.id, a]));
    const map = new Map();
    for (const s of suggestions) {
      const key = argMap.has(s.argumentId) ? s.argumentId : '__none__';
      if (!map.has(key)) map.set(key, { key, argument: argMap.get(key) || null, items: [] });
      map.get(key).items.push(s);
    }
    const order = args.map((a) => a.id).filter((id) => map.has(id));
    if (map.has('__none__')) order.push('__none__');
    return order.map((k) => map.get(k));
  })();

  const searchedCount = stats.searchedSuggestionCount ?? suggestions.filter((s) => s.status === 'searched').length;
  const suggestionCount = stats.suggestionCount ?? suggestions.length;

  let needTotal = 0;
  let needCovered = 0;
  for (const arg of args) {
    const needs = Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : [];
    for (const need of needs) {
      needTotal += 1;
      const covered = need.covered !== undefined ? Boolean(need.covered) : materials.some((m) => m.needId === need.id);
      if (covered) needCovered += 1;
    }
  }
  if (stats.needCount !== undefined) needTotal = stats.needCount;
  if (stats.coveredNeedCount !== undefined) needCovered = stats.coveredNeedCount;

  const runGenerate = async () => {
    if (generating) return;
    setGenerating(true);
    setGenError('');
    setConfirmRegen(false);
    try {
      const res = await prepApi.generateEvidenceSuggestions(room.id, { modelConfig, memberId });
      if (!res || !res.room) throw new Error('后端未返回更新后的房间数据，请重试。');
      onRoomUpdate(res.room);
      setResearchResults({});
      notify('success', '证据检索建议已生成；可逐个检索词「一键检索」，结果会自动加入共享资料。');
    } catch (err) {
      setGenError(withModelHint(err?.message || '生成证据检索建议失败，请稍后重试。'));
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateClick = () => {
    if (generating) return;
    if (!hasOutline) {
      setGenError('请先在「论点提纲」中生成提纲，再生成证据检索建议。');
      return;
    }
    setGenError('');
    if (suggestions.length > 0) {
      setConfirmRegen(true);
      return;
    }
    runGenerate();
  };

  const handleCopyQuery = async (query, label = '检索词') => {
    const ok = await copyText(query || '');
    if (ok) notify('success', `${label}已复制，可粘贴到搜索引擎或共享资料。`);
    else notify('error', '复制失败，请手动选择文本复制。');
  };

  const goManualAdd = () => onNavigate('materials', { type: 'material-form' });

  const runResearch = async (suggestion, query, kind) => {
    if (!query || !query.trim()) return;
    if (busyKey) return;
    const key = resultKey(suggestion.id, kind, query);
    setBusyKey(key);
    setResearchResults((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    try {
      const res = await prepApi.researchPrep(room.id, {
        query,
        argumentId: suggestion.argumentId || undefined,
        needId: suggestion.needId || undefined,
        suggestionId: suggestion.id || undefined,
        memberId,
      });
      if (res?.room) onRoomUpdate(res.room);

      if (res?.ok === false) {
        if (res.searchConfigured === false) {
          const message = res.message || '后端未配置联网搜索服务。';
          setSearchMissing({ message });
          setResearchResults((prev) => ({
            ...prev,
            [key]: { kind, query, searchConfigured: false, message },
          }));
          notify('warn', '后端未配置联网搜索，无法一键检索；可复制检索词到「共享资料」手动添加。');
        } else {
          const message = res.message || res.error || '检索失败，请稍后重试。';
          setResearchResults((prev) => ({ ...prev, [key]: { kind, query, error: message } }));
          notify('error', `检索失败：${message}`);
        }
        return;
      }

      const added = Array.isArray(res?.added) ? res.added : [];
      const duplicates = Number(res?.duplicates) || 0;
      setResearchResults((prev) => ({ ...prev, [key]: { kind, query, ok: true, added, duplicates } }));
      if (added.length > 0) {
        notify('success', `检索完成：新增 ${added.length} 条资料${duplicates ? `，去重 ${duplicates} 条` : ''}，已加入共享资料。`);
      } else {
        notify('info', `检索完成：没有新增资料${duplicates ? `（${duplicates} 条已存在，已复用并关联）` : ''}。`);
      }
    } catch (err) {
      const message = err?.message || '检索失败，请稍后重试。';
      setResearchResults((prev) => ({ ...prev, [key]: { kind, query, error: message } }));
      notify('error', `检索失败：${message}`);
    } finally {
      setBusyKey(null);
    }
  };

  const renderSuggestion = (s, index) => {
    const queries = Array.isArray(s.queries) ? s.queries : [];
    const sourcePriority = Array.isArray(s.sourcePriority) ? s.sourcePriority : [];
    const linkedMats = (Array.isArray(s.materialIds) ? s.materialIds : [])
      .map((id) => materialById.get(id))
      .filter(Boolean);
    const searched = s.status === 'searched';
    const counterQuery = s.counterSearch || '';
    const counterKey = counterQuery ? resultKey(s.id, 'counter', counterQuery) : '';
    const counterResult = counterKey ? researchResults[counterKey] : null;
    const kindCounts = queryKindCounts(queries);
    const kindSummary = ['support', 'counter', 'verify']
      .filter((k) => kindCounts[k] > 0)
      .map((k) => `${queryKindMeta(k).label} ${kindCounts[k]}`)
      .join(' · ');

    return (
      <article key={s.id || `sugg-${index}`} className="prep-sugg-card">
        <div className="prep-sugg-head">
          <div className="prep-sugg-head-main">
            <span className="prep-sugg-index">{String(index + 1).padStart(2, '0')}</span>
            <div className="prep-sugg-head-text">
              <span className="prep-sugg-need-label">证据需求</span>
              <h4 className="prep-sugg-need">{s.needDescription || '未命名证据需求'}</h4>
              {s.argumentTitle && (
                <span className="prep-sugg-arg">
                  <PrepIcon name="layers" size={12} /> 对应论点：{s.argumentTitle}
                </span>
              )}
              {kindSummary && (
                <span className="prep-query-kind-summary" title="每条证据需求按「正查 + 反查/数据对冲 + 口径核实」三类设计检索词">
                  <PrepIcon name="filter" size={12} /> {kindSummary}
                </span>
              )}
            </div>
          </div>
          <span className={`prep-status ${searched ? 'prep-status-done' : 'prep-status-todo'}`}>
            {searched ? (
              <>
                <PrepIcon name="check" size={11} strokeWidth={2.4} /> 已检索
              </>
            ) : (
              '待检索'
            )}
          </span>
        </div>

        {queries.length === 0 ? (
          <p className="prep-muted">该建议暂无检索词，可尝试重新生成检索建议。</p>
        ) : (
          <div className="prep-query-list">
            {queries.map((q, qi) => {
              const query = q?.query || '';
              const key = resultKey(s.id, 'query', query);
              const result = researchResults[key];
              const busy = busyKey === key;
              const kindMeta = queryKindMeta(q?.kind);
              return (
                <div key={`${query}-${qi}`} className={`prep-query-block prep-query-kind-${kindMeta.key}`}>
                  <div className="prep-query-row">
                    <div className="prep-query-main">
                      <span className={`prep-qkind prep-qkind-${kindMeta.tone}`} title={kindMeta.desc}>
                        {kindMeta.label}
                      </span>
                      <span className="prep-query-chip">
                        <PrepIcon name="search" size={12} />
                        <span>{query}</span>
                      </span>
                      {q?.purpose && <span className="prep-query-purpose">{q.purpose}</span>}
                    </div>
                    <div className="prep-query-actions">
                      <button
                        type="button"
                        className="prep-icon-btn prep-icon-btn-sm"
                        onClick={() => handleCopyQuery(query, `${kindMeta.label}检索词`)}
                        title="复制检索词"
                        aria-label={`复制检索词：${query}`}
                      >
                        <PrepIcon name="copy" size={13} />
                      </button>
                      <button
                        type="button"
                        className="prep-btn prep-btn-secondary prep-btn-xs"
                        onClick={() => runResearch(s, query, 'query')}
                        disabled={Boolean(busyKey)}
                        title={`调用后端联网搜索（${kindMeta.label}），并把结果加入共享资料`}
                      >
                        {busy ? (
                          <>
                            <PrepSpinner size={12} /> 检索中…
                          </>
                        ) : (
                          <>
                            <PrepIcon name="search" size={12} /> 一键检索
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                  {result && <ResearchResult result={result} onManualAdd={goManualAdd} />}
                </div>
              );
            })}
          </div>
        )}

        {sourcePriority.length > 0 && (
          <div className="prep-sugg-block">
            <div className="prep-sugg-block-head">
              <PrepIcon name="shield" size={13} /> 来源优先级
            </div>
            <div className="prep-priority-chips">
              {sourcePriority.map((sp, i) => (
                <span key={`${sp}-${i}`} className="prep-priority-chip">
                  <span className="prep-priority-order">{i + 1}</span>
                  {sp}
                </span>
              ))}
            </div>
          </div>
        )}

        {counterQuery && (
          <div className="prep-sugg-block prep-sugg-counter">
            <div className="prep-sugg-block-head">
              <PrepIcon name="swap" size={13} /> 反面检索提示
            </div>
            <div className="prep-sugg-counter-row">
              <p className="prep-sugg-counter-text">{counterQuery}</p>
              <div className="prep-query-actions">
                <button
                  type="button"
                  className="prep-icon-btn prep-icon-btn-sm"
                  onClick={() => handleCopyQuery(counterQuery, '反面检索词')}
                  title="复制反面检索词"
                  aria-label="复制反面检索词"
                >
                  <PrepIcon name="copy" size={13} />
                </button>
                <button
                  type="button"
                  className="prep-btn prep-btn-ghost prep-btn-xs"
                  onClick={() => runResearch(s, counterQuery, 'counter')}
                  disabled={Boolean(busyKey)}
                  title="用反面检索词执行一次联网搜索，检查是否存在反例或反方证据"
                >
                  {busyKey === counterKey ? (
                    <>
                      <PrepSpinner size={12} /> 检索中…
                    </>
                  ) : (
                    <>
                      <PrepIcon name="search" size={12} /> 按反面提示检索
                    </>
                  )}
                </button>
              </div>
            </div>
            {counterResult && <ResearchResult result={counterResult} onManualAdd={goManualAdd} />}
          </div>
        )}

        {s.verificationTips && (
          <div className="prep-sugg-block prep-sugg-verify">
            <div className="prep-sugg-block-head">
              <PrepIcon name="warning" size={13} /> 核验提示
            </div>
            <p>{s.verificationTips}</p>
          </div>
        )}

        {linkedMats.length > 0 && (
          <div className="prep-sugg-linked">
            <span className="prep-sugg-linked-label">已关联资料（{linkedMats.length}）</span>
            <div className="prep-sugg-linked-list">
              {linkedMats.map((m) => {
                const safe = safeHttpUrl(m.url);
                const chip = (
                  <>
                    <PrepIcon name="link" size={11} />
                    {truncate(m.title || '未命名资料', 30)}
                    {m.verified && <PrepIcon name="check-circle" size={11} />}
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
          </div>
        )}
        {searched && linkedMats.length === 0 && (
          <p className="prep-sugg-empty-note">
            已标记为“已检索”，但暂未关联到具体资料（可能检索结果均被去重、已删除，或来自旧的检索记录）。
          </p>
        )}
      </article>
    );
  };

  return (
    <div className="prep-evidence">
      <div className="prep-tab-head">
        <div className="prep-tab-head-main">
          <h2 className="prep-tab-title">
            <PrepIcon name="search" size={20} /> 证据检索
          </h2>
          <p className="prep-tab-desc">
            把每条证据需求变成可执行的检索：按「正查（正面证据）+ 反查（数据对冲/反例）+ 口径核实（一手来源/年份/样本/指标）」设计检索词 → 一键检索 → 结果进入共享资料。
          </p>
        </div>
        <div className="prep-tab-actions">
          <button type="button" className="prep-btn prep-btn-ghost" onClick={onRefresh} disabled={syncing}>
            <PrepIcon name="refresh" size={14} className={syncing ? 'prep-spin' : ''} /> 刷新
          </button>
          <button
            type="button"
            className="prep-btn prep-btn-primary"
            onClick={handleGenerateClick}
            disabled={generating || !hasOutline}
            title={!hasOutline ? '请先在「论点提纲」中生成提纲' : '基于当前提纲生成检索建议'}
          >
            {generating ? (
              <>
                <PrepSpinner size={14} /> 生成中…
              </>
            ) : (
              <>
                <PrepIcon name="sparkles" size={14} /> {suggestions.length > 0 ? '重新生成建议' : '生成证据检索建议'}
              </>
            )}
          </button>
        </div>
      </div>

      {configHint && hasOutline && (
        <div className="prep-hint-warn">
          <PrepIcon name="warning" size={15} />
          <span>{configHint} 已有的检索建议与一键检索不受影响。</span>
        </div>
      )}

      <PrepInlineError text={genError} onClose={() => setGenError('')} />

      {!hasOutline && (
        <div className="prep-card">
          <PrepEmpty
            icon="layers"
            title="先生成论点提纲，再生成检索建议"
            desc="证据检索建议依赖提纲中的论点与证据需求：系统会为每条需求给出正查、反查（数据对冲）、口径核实三类检索词，以及来源优先级与核验要点。"
          >
            <button type="button" className="prep-btn prep-btn-primary" onClick={() => onNavigate('outline')}>
              <PrepIcon name="layers" size={15} /> 去生成论点提纲
            </button>
            <button type="button" className="prep-btn prep-btn-ghost" onClick={goManualAdd}>
              <PrepIcon name="plus" size={14} /> 或者先手动添加共享资料
            </button>
          </PrepEmpty>
        </div>
      )}

      {hasOutline && confirmRegen && (
        <div className="prep-confirm" role="alert">
          <PrepIcon name="warning" size={16} />
          <div className="prep-confirm-text">
            <strong>重新生成会覆盖当前检索建议</strong>：已有检索词、来源优先级、核验提示与“已检索”状态会被新建议替换；已检索入库的共享资料不会丢失。是否继续？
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

      {searchMissing && (
        <div className="prep-hint-warn prep-hint-warn-block">
          <PrepIcon name="warning" size={16} />
          <div className="prep-hint-warn-body">
            <strong>后端未配置联网搜索，无法一键检索。</strong>
            <span>{searchMissing.message}</span>
            <span>
              可以复制检索词，在「共享资料」里手动添加对应证据；管理员在后端配置搜索服务（如 Tavily / Serper）并重启后端后，即可恢复一键检索。
            </span>
            <div className="prep-hint-warn-actions">
              <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={goManualAdd}>
                <PrepIcon name="plus" size={13} /> 去共享资料手动添加
              </button>
              <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={() => setSearchMissing(null)}>
                知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {hasOutline && generating && (
        <div className="prep-progress-card" role="status" aria-live="polite">
          <PrepSpinner size={18} />
          <div className="prep-progress-text">
            <strong>{suggestions.length > 0 ? '正在重新生成证据检索建议…' : 'AI 正在生成证据检索建议…'}</strong>
            <span>
              {suggestions.length > 0
                ? '完成后会替换当前建议；期间可继续查看下方旧建议。'
                : '正在为每条证据需求设计正查 / 反查 / 口径核实三类检索词、来源优先级与核验要点，通常需要 20–60 秒，请稍候。'}
            </span>
          </div>
        </div>
      )}

      {hasOutline && !generating && suggestions.length === 0 && (
        <div className="prep-card">
          <PrepEmpty
            icon="search"
            title="还没有证据检索建议"
            desc="基于当前提纲中的论点与证据需求，AI 会给出具体检索词（正查 / 反查 / 口径核实）、来源优先级、反面检索提示与核验要点；点击「一键检索」即可把搜索结果写入共享资料。"
          >
            <button type="button" className="prep-btn prep-btn-primary" onClick={runGenerate}>
              <PrepIcon name="sparkles" size={15} /> 生成证据检索建议
            </button>
            <button type="button" className="prep-btn prep-btn-ghost" onClick={() => onNavigate('outline')}>
              <PrepIcon name="layers" size={14} /> 查看论点提纲
            </button>
          </PrepEmpty>
        </div>
      )}

      {hasOutline && suggestions.length > 0 && (
        <>
          <div className="prep-outline-meta">
            <span className="prep-chip prep-chip-sm prep-chip-teal">检索建议 {suggestionCount} 条</span>
            <span className="prep-meta-item">
              已检索 {searchedCount}/{suggestionCount}
            </span>
            <span className="prep-meta-item">
              证据需求覆盖 {needCovered}/{needTotal}
            </span>
            {dossier.suggestionsGeneratedAt && (
              <span className="prep-meta-item">
                <PrepIcon name="clock" size={13} /> 生成于 {formatFullTime(dossier.suggestionsGeneratedAt)}
              </span>
            )}
            <button type="button" className="prep-meta-link" onClick={() => onNavigate('outline')}>
              查看论点提纲 <PrepIcon name="arrow-right" size={13} />
            </button>
          </div>

          <div className="prep-inline-note">
            <PrepIcon name="info" size={15} />
            <span>
              点「一键检索」会调用后端联网搜索并把结果加入共享资料。每类检索词带标签：<strong>正查</strong>（证明我方论点）、<strong>反查</strong>（找对方可能引用的反数据/反例做对冲）、<strong>口径核实</strong>（核对一手来源、年份、样本与指标）。每条建议还附有<strong>核验提示</strong>与<strong>反面检索</strong>；<strong>数据必须亲自核实，AI 只做填充不编数据</strong>。没有搜索配置也能复制检索词手动添加。
            </span>
          </div>

          <div className="prep-sugg-groups">
            {groups.map((group) => {
              const groupSearched = group.items.filter((s) => s.status === 'searched').length;
              return (
                <section
                  key={group.key}
                  className="prep-sugg-group"
                  data-prep-evidence-group={group.key === '__none__' ? '' : group.key}
                >
                  <div className="prep-sugg-group-head">
                    <div className="prep-sugg-group-title-wrap">
                      <span className="prep-sugg-group-kicker">
                        <PrepIcon name="layers" size={14} /> 论点
                      </span>
                      <h3 className="prep-sugg-group-title">{group.argument?.title || '未关联到具体论点'}</h3>
                      {group.argument?.priority && (
                        <span className={`prep-prio prep-prio-${group.argument.priority}`}>{group.argument.priority === 'core' ? '核心论点' : group.argument.priority === 'support' ? '支撑论点' : '备用论点'}</span>
                      )}
                    </div>
                    <span className="prep-sugg-group-meta">
                      {group.items.length} 条建议 · 已检索 {groupSearched}
                    </span>
                  </div>
                  {group.argument?.claim && <p className="prep-sugg-group-claim">主张：{group.argument.claim}</p>}
                  <div className="prep-sugg-list">{group.items.map((s, i) => renderSuggestion(s, i))}</div>
                </section>
              );
            })}
          </div>

          <div className="prep-outline-foot">
            <div className="prep-outline-foot-text">
              <PrepIcon name="bulb" size={15} />
              <span>检索只是起点：把关键资料标记为“已核实”（口径、时间、一手来源），按论点/证据需求关联，检查缺口是否清零；最后去「培训验证」检验实战引用、机制举证与防对冲情况。</span>
            </div>
            <div className="prep-outline-foot-actions">
              <button type="button" className="prep-btn prep-btn-secondary prep-btn-sm" onClick={() => onNavigate('materials')}>
                <PrepIcon name="folder" size={14} /> 查看共享资料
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
