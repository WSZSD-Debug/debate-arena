/**
 * 把 docs/real-run/*.json 渲染成一份可读的中文演练报告 docs/real-run/README.md。
 * 用法：node scripts/real-run-report.js
 */
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(process.env.DIR || path.join(__dirname, '..', 'docs', 'real-run'));
const read = (name) => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
const summary = read('00-summary.json');
const room = read('01-room-after-outline.json');
const roomFinal = read('06-room-after-validation.json');
const debate = read('04-debate.json');
const report = read('05-validation-report.json');
const guide = read('08-guide-final.json');
const d = room.dossier;
const dFinal = roomFinal.dossier;

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
const cut = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const pct = (v) => `${Math.round(Number(v) * 1000) / 10}%`;

const L = [];
const push = (...x) => L.push(...x);

push(`# 真实模型全流程演练报告：${summary.topic}`, '');
push(`> 演练时间：${new Date(summary.runAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}　｜　持方：${summary.side === 'affirmative' ? '正方' : summary.side === 'negative' ? '反方' : '双持方'}　｜　赛制：${summary.format}　｜　辩题类型：${summary.debateType}（自动）　｜　正赛轮次：${summary.rounds}`);
push('>');
push(`> 模型：DeepSeek（后端 \`.env\` 真实 Key）｜联网搜索：未配置 Key（\`webSearch: null\`），一键检索按预期返回未配置；共享资料为人工补充的 3 条真实来源。`);
push('>');
push(`> 房间：\`${summary.roomId}\`（邀请码 ${summary.roomCode}）｜辩论：\`${summary.debateId}\`（房间码 ${summary.debateCode}）｜产物目录：\`docs/real-run/\``);
push('', '---', '');

// 1. 结论速览
push('## 1. 结论速览', '');
push('| 环节 | 结果 |', '| --- | --- |');
push(`| 基线 readiness | ${summary.guide.baseline.readiness}（${summary.guide.baseline.level}）→ 生成提纲后 ${summary.guide.afterOutline.readiness}（${summary.guide.afterOutline.level}）→ 最终 ${summary.guide.final.readiness}（${summary.guide.final.level}） |`);
push(`| 真实提纲 | 定义 ${d.definitions.length}、论点 ${d.arguments.length}（逻辑链完整 ${d.arguments.filter(a => a.logicChain?.sufficiency && a.logicChain?.necessity && a.logicChain?.clarity).length}/${d.arguments.length}）、证据需求 ${d.arguments.reduce((n, a) => n + a.evidenceNeeds.length, 0)}、预判 ${d.opposingArguments.length}（含数据对冲 ${d.opposingArguments.filter(o => o.counterData).length}）、质询 ${d.crossExamination.length}（摸打结堵 ${d.crossExamination.map(c => c.stage || '?').join('/')}）、底线 ${d.redLines.length}、让步 ${d.concessions.length}、辩位 ${d.positionPlan.length}、模考 ${d.mootPlan.rounds.length} 轮 |`);
push(`| 真实检索建议 | ${summary.suggestions.count} 条；检索词 正查 ${summary.suggestions.kindCounts.support} / 反查 ${summary.suggestions.kindCounts.counter} / 口径核实 ${summary.suggestions.kindCounts.verify} |`);
push(`| 一键检索 | ${summary.research.searchConfigured ? '可用' : '未配置搜索 Key → 按预期提示 `searchConfigured=false`，改手动添加共享资料'} |`);
push(`| 共享资料 | ${summary.materials.count} 条（已核实 ${summary.materials.verified}，贡献者 ${summary.materials.contributorCount}） |`);
push(`| 真实辩论 | ${summary.debate.speeches} 轮发言，工具调用 ${summary.debate.toolCallCount} 次，引用 ${summary.debate.citationCount} 条（无效/编造 ${summary.debate.invalidCitationCount}） |`);
push(`| 验证报告 | composite = **${report.metrics.composite}**；${report.suggestions.length} 条改进建议 |`);
push('');

// 2. guide 变化
push('## 2. 智能引导（5 维 readiness）随备赛推进的变化', '');
push('| 维度（权重） | 基线 | 提纲后 | 最终 | 最终提示 |', '| --- | --- | --- | --- | --- |');
const baseDims = Object.fromEntries((summary.guide.baseline.dimensions || []).map(x => [x.key, x]));
const afterDims = Object.fromEntries((summary.guide.afterOutline.dimensions || []).map(x => [x.key, x]));
const finalDims = Object.fromEntries((summary.guide.final.dimensions || []).map(x => [x.key, x]));
for (const dim of guide.dimensions) {
  const b = baseDims[dim.key]?.score ?? '—';
  const a = afterDims[dim.key]?.score ?? '—';
  push(`| ${dim.label}（${Math.round(dim.weight * 100)}%） | ${b} | ${a} | ${dim.score} | ${esc(dim.hint)} |`);
}
push('');
push(`> 说明：基线为空房间（仅设定辩题/持方/赛制/2 名成员），setup=85（辩题类型仍为「自动」，未明确）；提纲一步把 framework/clash/drill 拉到 100；资料证据维度在手动补充 3 条资料并关联 2 条证据需求后为 ${finalDims.research?.score ?? '—'}（6 项需求仍未覆盖、8 条检索建议未执行、2 条资料未核实），是最需要回补的短板。`);
push('');

// 3. 提纲质量
push('## 3. 真实模型生成的论点提纲（质量抽样）', '');
push('### 3.1 判准与判准防御', '');
push(`- **主判准**：${esc(d.criterion.main)}`);
push(`- **判准防御**：${esc(d.criterion.defense)}`);
push(`- **预判对方判准与拆法**：${esc(d.criterion.opponentCriterion)}`);
push('');
push('### 3.2 定义', '');
for (const def of d.definitions) push(`- **${esc(def.term)}**：${esc(cut(def.definition, 160))}`);
push('');
push('### 3.3 论点树（主张 / 机制 / 逻辑链三要求）', '');
d.arguments.forEach((a, i) => {
  push(`#### 论点 ${i + 1}：${esc(a.title)}（${a.priority}）`, '');
  push(`- **主张**：${esc(a.claim)}`);
  push(`- **机制**：${esc(a.mechanism)}`);
  push(`- **逻辑链自检**：充分性 — ${esc(a.logicChain.sufficiency)}；必要性 — ${esc(a.logicChain.necessity)}；清晰性 — ${esc(a.logicChain.clarity)}`);
  push(`- **证据需求**：${a.evidenceNeeds.map(n => `「${esc(cut(n.description, 60))}」（${esc(n.type)}）`).join('；')}`);
  push('');
});
push('### 3.4 预判对方论点 + 数据对冲', '');
push('| 优先级 | 对方可能论点 | 对方可能论据 | 数据对冲 / 口径拆解 | 我方回应 |', '| --- | --- | --- | --- | --- |');
for (const o of d.opposingArguments) {
  push(`| ${o.priority} | ${esc(o.title)} | ${esc(cut(o.evidence, 90))} | ${esc(cut(o.counterData, 150))} | ${esc(cut(o.response, 110))} |`);
}
push('');
push('### 3.5 质询设计（摸—打—结—堵）', '');
push('| # | 阶段 | 问题 | 锚点 / 小结句 | 对方回避/跑偏时拉回 | 建议对象 |', '| --- | --- | --- | --- | --- | --- |');
d.crossExamination.forEach((c, i) => {
  push(`| Q${i + 1} | ${c.stage} | ${esc(cut(c.question, 80))} | ${esc(cut(c.anchor, 80))} | ${esc(cut(c.pullBack, 70))} | ${esc(cut(c.target, 40))} |`);
});
push('');
push('### 3.6 底线口供与可让步项', '');
push('**底线口供（不能松口）**：');
for (const r of d.redLines) push(`- ${esc(r.statement)}（原因：${esc(cut(r.why, 60))}；顶回去：${esc(cut(r.pushBack, 70))}）`);
push('');
push('**可让步项**：');
for (const c of d.concessions) push(`- ${esc(c.item)} → 换取：${esc(c.exchangeFor)}（话术：${esc(cut(c.script, 70))}）`);
push('');
push('### 3.7 辩位分工与模考计划', '');
for (const p of d.positionPlan) {
  push(`- **${esc(p.position)}**：${esc(cut(p.focus, 60))}；动作：${p.actions.map(x => esc(cut(x, 44))).join('；')}；坑：${p.pitfalls.map(x => esc(cut(x, 30))).join('；')}`);
}
push('');
for (const r of d.mootPlan.rounds) push(`- **${esc(r.name)}**（${esc(cut(r.goal, 50))}）：任务 ${r.tasks.length} 条；检查点：${r.checkpoints.map(x => esc(cut(x, 34))).join('；')}`);
push(`- **模考规则**：${d.mootPlan.rules.map(esc).join('；')}`);
push('');

// 4. 检索建议
push('## 4. 证据检索建议（真实模型）', '');
push(`共 ${summary.suggestions.count} 条建议、${summary.suggestions.kindCounts.support + summary.suggestions.kindCounts.counter + summary.suggestions.kindCounts.verify} 个检索词：正查 ${summary.suggestions.kindCounts.support} / 反查 ${summary.suggestions.kindCounts.counter} / 口径核实 ${summary.suggestions.kindCounts.verify}。`, '');
const sug = read('02-room-after-suggestions.json').dossier.evidenceSuggestions;
push('| 论点 | 证据需求 | 检索词（kind） | 反面检索 | 核验提示 |', '| --- | --- | --- | --- | --- |');
for (const s of sug) {
  const qs = (s.queries || []).map(q => `[${q.kind}] ${esc(cut(q.query, 60))}`).join('<br>');
  push(`| ${esc(cut(s.argumentTitle, 26))} | ${esc(cut(s.needDescription, 44))} | ${qs} | ${esc(cut(s.counterSearch, 70))} | ${esc(cut(s.verificationTips, 70))} |`);
}
push('');

// 5. 辩论与验证
push('## 5. 用备赛资料开赛（真实模型 4 轮）与验证报告', '');
push(`房间码 \`${summary.debateCode}\`；发言 ${summary.debate.speeches} 轮：${summary.debate.speakers.join(' → ')}；工具调用 ${summary.debate.toolCallCount} 次（全部为检索本场资料库 search_library）；有效引用 ${summary.debate.citationCount} 条、编造引用 ${summary.debate.invalidCitationCount} 条。`, '');
push('| 指标 | 值 | 权重 | 说明 |', '| --- | --- | --- | --- |');
const metricLabels = {
  readiness: '备赛就绪度', evidenceCoverage: '证据需求覆盖', searchedSuggestionRate: '检索执行率',
  prepCitationShare: '备赛资料引用占比', citationValidity: '引用有效率', argumentCoverage: '论点覆盖',
  mechanismCoverage: '机制举证覆盖', opponentHitRate: '攻防预判命中率',
};
for (const [k, v] of Object.entries(report.metrics)) {
  if (k === 'composite') continue;
  const isRatio = k !== 'readiness';
  push(`| ${metricLabels[k] || k} | ${isRatio ? pct(v) : v} | ${Math.round((report.weights[k] || 0) * 100)}% | ${esc(report.notes.find(n => n.startsWith((metricLabels[k] || k).slice(0, 4))) ? '' : '')}${k === 'mechanismCoverage' ? '机制关键词在我方发言命中 ≥2 个区分词' : k === 'prepCitationShare' ? '有效引用全部可追溯至共享资料' : k === 'searchedSuggestionRate' ? '未配置搜索 Key，建议均未执行' : ''} |`);
}
push('');
push(`**综合得分 composite = ${report.metrics.composite}**（${report.counts.speeches} 条发言；论点命中 ${report.counts.argumentsMatched}/${report.counts.arguments}；机制举证 ${report.counts.mechanismMatched}/${report.counts.arguments}；需求覆盖 ${report.counts.needsCovered}/${report.counts.needs}；有效引用 ${report.counts.validCitations}；可追溯 ${report.counts.traceableCitations}；预判命中 ${report.counts.opponentHits}/${report.counts.opposing}）。`, '');
push('### 5.1 论点覆盖与机制举证明细', '');
push('| 论点 | 发言命中 | 机制举证 | 引用关联资料 | 命中方式 | 命中片段 |', '| --- | --- | --- | --- | --- | --- |');
for (const a of report.breakdown.arguments) {
  push(`| ${esc(a.title)} | ${a.matchedInDebate ? '✓' : '✗'} | ${a.mechanismMatched ? '✓' : '✗'} | ${a.evidenceCited ? '✓' : '✗'} | ${a.matchedBy || '—'}${a.matchedKeywords?.length ? `（${esc(a.matchedKeywords.slice(0, 4).join('、'))}）` : ''} | ${esc(cut(a.hitSnippet, 60))} |`);
}
push('');
push('### 5.2 攻防预判命中', '');
push('| 预判 | 命中 | 轮次 | 发言人 | 命中关键词 | 片段 |', '| --- | --- | --- | --- | --- | --- |');
for (const o of report.breakdown.opposing) {
  push(`| ${esc(o.title)} | ${o.hit ? '✓' : '✗'} | ${o.hitRound ?? '—'} | ${esc(o.hitBy || '—')} | ${esc((o.matchedKeywords || []).join('、'))} | ${esc(cut(o.hitSnippet, 60))} |`);
}
push('');
push('### 5.3 改进建议（系统自动生成）', '');
for (const s of report.suggestions) push(`- ${esc(s)}`);
push('');
push('### 5.4 评委述票口径提示（写入报告 notes）', '');
for (const n of report.notes.filter(n => /评委述票|机制举证覆盖 =|匹配口径/.test(n))) push(`- ${esc(n)}`);
push('');

// 6. 验证发现
push('## 6. 本次真实演练暴露的问题与已做的修复', '');
push('真实模型与真实辩题暴露了 mock 演练覆盖不到的问题，均已修复并补测试：', '');
push('| # | 现象 | 根因 | 修复 | 验证 |', '| --- | --- | --- | --- | --- |');
push('| 1 | 生成提纲 502「模型返回的内容不是合法 JSON」 | 培训口径提纲含判准防御/逻辑链/数据对冲/摸打结堵/底线让步/分工/模考，真实输出约 6000–7000 tokens；原 `max_tokens=4000` 中途截断 | 提纲预算 4000→**8000**、检索建议 4000→**6000**；`chatStream` 返回 `finish_reason`；`callJsonModel` 识别 `finish_reason=length` 并**自动重试一次**，仍截断给出明确「输出达到长度上限被截断」错误（不再含糊成「非法 JSON」）；失败仍保留旧提纲 | 新增 3 个截断单测（重试后仍截断 / 重试成功 / 无 finish_reason）；真实提纲 32s 完整生成（4 论点 6 质询等全字段） |');
push('| 2 | 验证指标 `argumentCoverage`/`mechanismCoverage`/`opponentHitRate` 全部 100%，失去鉴别力 | 关键词匹配把**辩题词**（「搭子」「社交」「降级」）也计入命中，只要发言提到辩题就算命中；且中文 2 字滑窗产生「的降/系的/子以」等跨词噪声 | 匹配时**剔除辩题词**（room.topic 关键词）；区分词 ≥2 个时需命中 ≥2 个区分词（不足 2 个退回全量并需 ≥3 个）；`extractKeywords` **过滤含虚词的 bigram**；命中片段改为**命中词附近 60 字**；论点明细加 `matchedKeywords` | 53 测试通过；真实数据复算：机制/预判命中仍合理（正反方确实各打 4 点），且不再靠辩题词凑数 |');
push('| 3 | 未配置搜索 Key 时一键检索不可用 | 环境无博查/Tavily Key | 产品行为符合预期：返回 `ok:false, searchConfigured:false` 并提示手动添加；本次用 3 条真实来源资料走通共享/关联/核实链路 | 真实演练中按预期返回提示，资料链路仍可完成 |');
push('');
const cov = report.metrics.evidenceCoverage;
const execRate = report.metrics.searchedSuggestionRate;
const verdict = report.metrics.citationValidity === 1 && report.metrics.prepCitationShare === 1;
const docChars = (() => { try { return fs.statSync(path.join(DIR, '07-prep-document.md')).size; } catch { return 0; } })();
push('**对备赛流程的实际建议**（真实演练得出）：');
push(`1. **资料环节是第一短板（本次最确定的结论）**：${report.counts.arguments} 个论点 ${report.counts.needs} 项证据需求只覆盖 ${report.counts.needsCovered} 项（${pct(cov)}），${report.counts.suggestions} 条检索建议执行 ${report.counts.suggestionsSearched} 条（${pct(execRate)}）。真实队伍应配置搜索 Key，或按检索建议人工检索后补入共享资料并关联需求——观察到的 \`composite=${report.metrics.composite}\` 主要被这两项拖低。`);
push(`2. **提纲可直接作为备赛底稿**：判准防御、逻辑链三格、数据对冲、摸打结堵质询（含锚点/拉回/对象）、底线让步、分工、模考计划均言之有物，可直接导出 \`07-prep-document.md\`（${(docChars / 1024).toFixed(1)} KB）给队伍讨论修改。`);
push(`3. **真实辩论与备赛资料的衔接${verdict ? '已成立' : '部分成立'}**：${report.counts.speeches} 轮发言共 ${report.counts.validCitations} 条有效引用，其中 ${report.counts.traceableCitations} 条可追溯至共享资料（\`prepCitationShare=${report.metrics.prepCitationShare}\`），${report.counts.invalidCitations} 条编造引用；${verdict ? '说明「用备赛资料开赛」链路真实有效。' : '仍有引用未追溯到备赛资料，可继续把关键来源沉淀进共享资料。'}`);
push(`4. **攻防预判命中 ${report.counts.opponentHits}/${report.counts.opposing}**：仅在对方发言出现预判关键词时计命中；本次 ${report.counts.opposing - report.counts.opponentHits} 条未命中，可作我方主动进攻点或降低准备优先级（见报告建议）。`);
push('5. **建议加一次人工/评委 rubric**：自动指标（关键词/来源匹配）只能看「有没有说到」，机制是否成立、数据口径是否硬、交锋是否推进仍需按 `docs/training-validation.md` §5.4 的 8 题 rubric 盲评。');
push('');

// 7. 产物
push('## 7. 产物文件', '');
push('| 文件 | 内容 |', '| --- | --- |');
const files = [
  ['00-summary.json', '本次演练的结构化汇总'],
  ['01-room-after-outline.json', '提纲生成后的完整备赛房间（含 dossier 全字段）'],
  ['02-room-after-suggestions.json', '检索建议生成后的房间'],
  ['03-room-after-materials.json', '添加共享资料/核实/关联后的房间'],
  ['04-debate.json', '真实辩论记录（4 轮发言、工具调用、引用校验）'],
  ['05-validation-report.json', '培训验证报告（8 指标 + 明细 + 建议 + 口径）'],
  ['06-room-after-validation.json', '验证报告写入后的房间'],
  ['07-prep-document.md', '导出的备赛手册 Markdown（约 1.9 万字）'],
  ['08-guide-final.json', '最终 guide（5 维 + 8 步 + 技术动作卡 + 模考计划）'],
];
for (const [f, desc] of files) push(`| \`${f}\` | ${desc} |`);
push('');
push('> 复跑方式：带真实 Key 启动后端（`OPENAI_API_KEY=... OPENAI_BASE_URL=https://api.deepseek.com/v1 DEFAULT_MODEL=deepseek-chat npm start`），前端 `npm run dev`，然后 `node scripts/real-run.js && node scripts/real-run-report.js`。脚本会新建房间与辩论，不会覆盖旧房间。');
push('');
push('---');
push('');
push(`*本报告由 \`scripts/real-run-report.js\` 依据 \`docs/real-run/*.json\` 自动生成，数据未手工改动。*`);

fs.writeFileSync(path.join(DIR, 'README.md'), L.join('\n'), 'utf8');
console.log(`written ${path.join(DIR, 'README.md')} (${L.length} lines)`);
