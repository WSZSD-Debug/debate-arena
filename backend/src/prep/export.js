/**
 * 备赛文档导出：把房间数据渲染为结构化 Markdown（GET /rooms/:id/export）。
 * 包含：标题信息 / 辩题拆解 / 论点提纲（含证据需求覆盖状态）/ 预判对方论点与回应 /
 * 质询问题 / 证据检索建议 / 共享资料清单 / 验证报告摘要 / 下一步建议。
 */
const {
  SIDE_LABEL,
  FORMATS,
  DEBATE_TYPE_LABEL,
  MATERIAL_TYPES,
  ARG_PRIORITY_LABEL,
  OPP_PRIORITY_LABEL,
  ADVANTAGE_LABEL,
  CREDIBILITY_LABEL,
  CROSS_STAGE_LABEL,
  asString,
  truncate,
} = require('./constants');
const { serializeRoom } = require('./serialize');
const { buildGuide } = require('./guide');

const QUERY_KIND_LABEL = { support: '正查', counter: '反查', verify: '口径核实' };

function oneLine(text) {
  return asString(text).replace(/\s+/g, ' ').trim();
}

function mdCell(text) {
  return oneLine(text).replace(/\|/g, '\\|') || '—';
}

function mdText(text) {
  return asString(text).trim() || '—';
}

function mdLink(title, url) {
  const u = asString(url).trim();
  if (!u) return mdCell(title || '—');
  return `[${mdCell(title || u)}](<${u.replace(/\s/g, '%20')}>)`;
}

function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return asString(iso) || '—';
  try {
    return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  } catch {
    return iso;
  }
}

function shortId(id) {
  return asString(id).trim() || '—';
}

/** 导出文件名：备赛-<topic简称>-<持方>.md（去掉 Windows 非法字符） */
function buildExportFilename(room) {
  const sideShort = SIDE_LABEL[room.side] || '正方';
  const rawTopic = asString(room.topic)
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '')
    .trim();
  let shortTopic = rawTopic.slice(0, 24);
  if (rawTopic.length > 24) shortTopic += '…';
  if (!shortTopic) shortTopic = '辩题';
  return `备赛-${shortTopic}-${sideShort}.md`;
}

function buildExportMarkdown(rawRoom, { now = new Date().toISOString() } = {}) {
  const room = serializeRoom(rawRoom);
  const dossier = room.dossier || {};
  const members = room.members || [];
  const materials = room.materials || [];
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const opposing = Array.isArray(dossier.opposingArguments) ? dossier.opposingArguments : [];
  const cross = Array.isArray(dossier.crossExamination) ? dossier.crossExamination : [];
  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  const definitions = Array.isArray(dossier.definitions) ? dossier.definitions : [];
  const battlefields = Array.isArray(dossier.battlefields) ? dossier.battlefields : [];
  const redLines = Array.isArray(dossier.redLines) ? dossier.redLines : [];
  const concessions = Array.isArray(dossier.concessions) ? dossier.concessions : [];
  const positionPlan = Array.isArray(dossier.positionPlan) ? dossier.positionPlan : [];
  const mootPlan = dossier.mootPlan && typeof dossier.mootPlan === 'object' ? dossier.mootPlan : { rounds: [], rules: [] };
  const mootRounds = Array.isArray(mootPlan.rounds) ? mootPlan.rounds : [];
  const mootRules = Array.isArray(mootPlan.rules) ? mootPlan.rules : [];
  const reports = Array.isArray(room.validationReports) ? room.validationReports : [];
  const guide = buildGuide(room);
  const sideLabel = SIDE_LABEL[room.side] || '正方';
  const typeLabel = DEBATE_TYPE_LABEL[room.debateType] || room.debateType || '未设置';
  const formatLabel = FORMATS.includes(room.format) ? room.format : '其他';

  const argById = new Map(args.map(a => [a.id, a]));
  const materialById = new Map(materials.map(m => [m.id, m]));
  const needById = new Map();
  for (const a of args) {
    for (const n of Array.isArray(a.evidenceNeeds) ? a.evidenceNeeds : []) needById.set(n.id, { ...n, argumentTitle: a.title });
  }

  const lines = [];
  const push = (...xs) => lines.push(...xs);

  // ---------- 标题 ----------
  push(`# 备赛手册：${oneLine(room.topic) || '未命名辩题'}`, '');
  push(`> **队伍**：${oneLine(room.name) || '—'}　｜　**持方**：${sideLabel}　｜　**赛制**：${formatLabel}　｜　**辩题类型**：${typeLabel}`);
  push(`> **房间码**：${room.code || '—'}　｜　**成员**：${members.length ? members.map(m => `${oneLine(m.name)}${m.role === 'owner' ? '（创建者）' : ''}`).join('、') : '—'}`);
  push(`> **导出时间**：${formatTime(now)}　｜　**备赛就绪度**：${guide.readiness}/100（${guide.level}）`);
  push('', '---', '');

  // ---------- 一、辩题拆解 ----------
  push('## 一、辩题拆解', '');
  push('### 1. 定义', '');
  if (definitions.length) {
    push('| 术语 | 定义 | 备注 |', '| --- | --- | --- |');
    for (const d of definitions) push(`| ${mdCell(d.term)} | ${mdCell(d.definition)} | ${mdCell(d.note || '')} |`);
  } else {
    push('（尚未填写定义）');
  }
  push('', '### 2. 判准', '');
  if (dossier.criterion && asString(dossier.criterion.main).trim()) {
    push(`- **主判准**：${mdText(dossier.criterion.main)}`);
    const alts = Array.isArray(dossier.criterion.alternatives) ? dossier.criterion.alternatives.filter(Boolean) : [];
    if (alts.length) push(`- **备选/防守判准**：${alts.map(a => mdText(a)).join('；')}`);
    push(`- **判准防御**：${dossier.criterion && asString(dossier.criterion.defense).trim() ? mdText(dossier.criterion.defense) : '（尚未填写判准防御：为什么我方判准更合题）'}`);
    push(`- **预判对方判准**：${dossier.criterion && asString(dossier.criterion.opponentCriterion).trim() ? mdText(dossier.criterion.opponentCriterion) : '（尚未预判对方判准）'}`);
  } else {
    push('（尚未确定主判准）');
    push(`- **判准防御**：${dossier.criterion && asString(dossier.criterion.defense).trim() ? mdText(dossier.criterion.defense) : '（尚未填写判准防御：为什么我方判准更合题）'}`);
    push(`- **预判对方判准**：${dossier.criterion && asString(dossier.criterion.opponentCriterion).trim() ? mdText(dossier.criterion.opponentCriterion) : '（尚未预判对方判准）'}`);
  }
  push('', '### 3. 战场', '');
  if (battlefields.length) {
    for (const b of battlefields) {
      const adv = b.advantage && ADVANTAGE_LABEL[b.advantage] ? `（${ADVANTAGE_LABEL[b.advantage]}）` : '';
      push(`- **${mdText(b.name)}**${adv}${b.note ? `：${mdText(b.note)}` : ''}`);
    }
  } else {
    push('（尚未梳理战场）');
  }
  push('');

  // ---------- 二、论点提纲 ----------
  push('## 二、论点提纲', '');
  if (args.length) {
    args.forEach((arg, i) => {
      push(`### ${i + 1}. [${ARG_PRIORITY_LABEL[arg.priority] || '支撑'}] ${mdText(arg.title)}`, '');
      push(`- **主张**：${mdText(arg.claim)}`);
      push(`- **机制**：${mdText(arg.mechanism)}`);
      const lc = arg.logicChain && typeof arg.logicChain === 'object' ? arg.logicChain : {};
      const lcLabel = { sufficiency: '充分性', necessity: '必要性', clarity: '清晰性' };
      const lcParts = ['sufficiency', 'necessity', 'clarity'].map(k => {
        const v = asString(lc[k]).trim();
        return `${lcLabel[k]}：${v ? mdText(v) : '待补'}`;
      });
      push(`- **逻辑链自检**：${lcParts.join(' ｜ ')}`);
      const needs = Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : [];
      if (needs.length) {
        push('- **证据需求**：');
        for (const n of needs) {
          const linked = (n.materialIds || []).map(id => materialById.get(id)).filter(Boolean);
          const covered = n.covered && linked.length > 0;
          const mark = covered ? 'x' : ' ';
          const detail = covered
            ? `已覆盖：${linked.map(m => mdCell(m.title)).join('、')}`
            : '未覆盖';
          push(`  - [${mark}] ${mdText(n.description)}${n.type ? `（${mdText(n.type)}）` : ''} — ${detail}${covered ? '' : '（待补充）'}`);
        }
      } else {
        push('- **证据需求**：（尚未拆解）');
      }
      push('');
    });
  } else {
    push('（尚未生成论点提纲）', '');
  }

  // ---------- 预判对方论点 ----------
  push('### 预判对方论点与回应', '');
  if (opposing.length) {
    for (const o of opposing) {
      push(`- **[${OPP_PRIORITY_LABEL[o.priority] || '应当回应'}] ${mdText(o.title)}**`);
      push(`  - 对方可能引用的论据：${mdText(o.evidence)}`);
      push(`  - 数据对冲/口径拆解：${asString(o.counterData).trim() ? mdText(o.counterData) : '（尚未准备数据对冲：对方可能用什么反数据、口径怎么拆）'}`);
      push(`  - 我方回应：${mdText(o.response)}`);
    }
  } else {
    push('（尚未预判对方论点）');
  }
  push('');

  // ---------- 质询问题 ----------
  push('### 质询问题（摸—打—结—堵）', '');
  if (cross.length) {
    cross.forEach((c, i) => {
      const stage = asString(c.stage).trim();
      const stageMark = CROSS_STAGE_LABEL[stage] ? `[${stage}] ` : '';
      push(`${i + 1}. ${stageMark}**问**：${mdText(c.question)}`);
      if (CROSS_STAGE_LABEL[stage]) push(`   - 阶段：${CROSS_STAGE_LABEL[stage]}`);
      push(`   - 锚点：${asString(c.anchor).trim() ? mdText(c.anchor) : '（尚未写锚点/小结句）'}`);
      push(`   - 拉回话术：${asString(c.pullBack).trim() ? mdText(c.pullBack) : '（尚未写拉回话术）'}`);
      push(`   - 建议对象：${asString(c.target).trim() ? mdText(c.target) : '（尚未指定盘问对象）'}`);
      push(`   - 预期回答：${mdText(c.expectedAnswer)}`);
      push(`   - 追问：${mdText(c.followUp)}`);
    });
  } else {
    push('（尚未设计质询问题）');
  }
  push('');

  // ---------- 底线与让步 ----------
  push('### 底线与让步', '');
  push('**底线口供（绝不能松口）**', '');
  if (redLines.length) {
    for (const r of redLines) {
      push(`- **${mdText(r.statement)}**`);
      push(`  - 为什么不能松口：${asString(r.why).trim() ? mdText(r.why) : '（尚未填写）'}`);
      push(`  - 对方压迫时怎么顶回去：${asString(r.pushBack).trim() ? mdText(r.pushBack) : '（尚未填写）'}`);
    }
  } else {
    push('（尚未确定底线口供）');
  }
  push('', '**可让步项与交换条件**', '');
  if (concessions.length) {
    for (const c of concessions) {
      push(`- **让**：${mdText(c.item)}`);
      push(`  - 换取：${asString(c.exchangeFor).trim() ? mdText(c.exchangeFor) : '（尚未填写交换条件）'}`);
      push(`  - 让步话术：${asString(c.script).trim() ? mdText(c.script) : '（尚未填写）'}`);
    }
  } else {
    push('（尚未准备可让步项）');
  }
  push('');

  // ---------- 辩位分工 ----------
  push('### 辩位分工', '');
  if (positionPlan.length) {
    for (const p of positionPlan) {
      push(`- **${mdText(p.position)}**：${asString(p.focus).trim() ? mdText(p.focus) : '（尚未填写本辩位重点）'}`);
      const acts = Array.isArray(p.actions) ? p.actions.filter(Boolean) : [];
      push(`  - 关键动作：${acts.length ? acts.map(a => mdText(a)).join('；') : '（尚未填写）'}`);
      const pits = Array.isArray(p.pitfalls) ? p.pitfalls.filter(Boolean) : [];
      push(`  - 避坑：${pits.length ? pits.map(a => mdText(a)).join('；') : '（尚未填写）'}`);
    }
  } else {
    push('（尚未安排辩位分工）');
  }
  push('');

  // ---------- 模考计划 ----------
  push('### 模考计划', '');
  if (mootRounds.length) {
    for (const r of mootRounds) {
      push(`- **${mdText(r.name)}**：${asString(r.goal).trim() ? mdText(r.goal) : '（尚未填写目标）'}`);
      const tasks = Array.isArray(r.tasks) ? r.tasks.filter(Boolean) : [];
      if (tasks.length) push(`  - 任务：${tasks.map(t => mdText(t)).join('；')}`);
      const cps = Array.isArray(r.checkpoints) ? r.checkpoints.filter(Boolean) : [];
      push(`  - 检查点：${cps.length ? cps.map(c => mdText(c)).join('；') : '（尚未填写检查点）'}`);
    }
    if (mootRules.length) push(`- **模考规则**：${mootRules.map(r => mdText(r)).join('；')}`);
  } else {
    push('（尚未制定模考计划）');
  }
  push('');

  // ---------- 三、证据检索建议 ----------
  push('## 三、证据检索建议', '');
  if (suggestions.length) {
    for (const s of suggestions) {
      const arg = argById.get(s.argumentId);
      const need = s.needId ? needById.get(s.needId) : null;
      push(`### 论点「${mdText(arg ? arg.title : s.argumentTitle)}」— ${need ? `证据需求：${mdText(need.description)}` : `证据需求：${mdText(s.needDescription)}`}`, '');
      push(`- **状态**：${s.status === 'searched' ? '已检索' : '待检索'}`);
      if (s.queries && s.queries.length) {
        push('- **检索词**：');
        for (const q of s.queries) {
          const kindLabel = QUERY_KIND_LABEL[q.kind] || '正查';
          push(`  - [${kindLabel}] \`${oneLine(q.query)}\`${q.purpose ? ` — ${mdText(q.purpose)}` : ''}`);
        }
      }
      if (s.sourcePriority && s.sourcePriority.length) push(`- **来源优先级**：${s.sourcePriority.map(x => mdText(x)).join(' > ')}`);
      if (s.counterSearch) push(`- **反面检索**：${mdText(s.counterSearch)}`);
      if (s.verificationTips) push(`- **核验提示**：${mdText(s.verificationTips)}`);
      const linked = (s.materialIds || []).map(id => materialById.get(id)).filter(Boolean);
      if (linked.length) push(`- **已关联资料**：${linked.map(m => mdCell(m.title)).join('、')}`);
      push('');
    }
  } else {
    push('（尚未生成证据检索建议）', '');
  }

  // ---------- 四、共享资料清单 ----------
  push('## 四、共享资料清单', '');
  if (materials.length) {
    push('| # | 标题 | 类型 | 来源 | 链接 | 作者 | 核实 | 关联论点/证据需求 | 点赞/评论 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    materials.forEach((m, i) => {
      const arg = m.argumentId ? argById.get(m.argumentId) : null;
      const need = m.needId ? needById.get(m.needId) : null;
      const links = [];
      if (arg) links.push(`论点：${arg.title}`);
      if (need) links.push(`需求：${need.description}`);
      if (m.suggestionId && !arg) links.push(`建议：${m.suggestionId}`);
      const sourceLabel = m.source === 'search' ? '联网检索' : m.source === 'import' ? '导入' : '手动添加';
      const cred = m.credibility && CREDIBILITY_LABEL[m.credibility] ? `（${CREDIBILITY_LABEL[m.credibility]}）` : '';
      push(`| ${i + 1} | ${mdCell(m.title)} | ${mdCell(m.type || '其他')} | ${sourceLabel} | ${mdLink(m.url ? '打开链接' : '', m.url)} | ${mdCell(m.authorName)} | ${m.verified ? '已核实' : '未核实'}${cred} | ${mdCell(links.join('；') || '—')} | ${(m.likes || []).length}/${(m.comments || []).length} |`);
    });
  } else {
    push('（尚无共享资料）');
  }
  push('');

  // ---------- 五、验证报告摘要 ----------
  push('## 五、验证报告摘要', '');
  if (reports.length) {
    const report = reports[reports.length - 1];
    const m = report.metrics || {};
    push(`- **最近一份报告**：${formatTime(report.createdAt)}（关联辩论：${mdText(report.debateId)}，共 ${reports.length} 份历史报告）`);
    push(`- **综合得分**：${m.composite ?? '—'} / 100`);
    push(`- **备赛就绪度**：${m.readiness ?? '—'} / 100`);
    const pct = v => (typeof v === 'number' ? `${Math.round(v * 100)}%` : '—');
    push(`- **证据覆盖率**：${pct(m.evidenceCoverage)}　｜　**检索执行率**：${pct(m.searchedSuggestionRate)}`);
    push(`- **备赛资料引用占比**：${pct(m.prepCitationShare)}　｜　**引用有效率**：${pct(m.citationValidity)}`);
    push(`- **论点覆盖**：${pct(m.argumentCoverage)}　｜　**机制举证覆盖**：${pct(m.mechanismCoverage)}　｜　**攻防预判命中率**：${pct(m.opponentHitRate)}`);
    const sugs = Array.isArray(report.suggestions) ? report.suggestions : [];
    if (sugs.length) {
      push('', '**改进建议**：');
      sugs.forEach((s, i) => push(`${i + 1}. ${mdText(s)}`));
    }
    if (report.notes && report.notes.length) {
      push('', `> 口径说明：${mdText(report.notes[0])}（完整口径见验证报告）`);
    }
  } else {
    push('（尚未生成验证报告；可在「培训验证」中选择一场竞技场辩论生成）');
  }
  push('');

  // ---------- 六、下一步建议 ----------
  push('## 六、下一步建议', '');
  if (guide.nextActions.length) {
    for (const a of guide.nextActions) push(`${a.priority}. **${mdText(a.title)}**：${mdText(a.detail)}`);
  } else {
    push('（暂无）');
  }
  push('', '---', '', `> 由 debate-arena 备赛工作台生成 · 房间 ${room.code || room.id} · ${formatTime(now)}`, '');

  return { markdown: lines.join('\n'), filename: buildExportFilename(room) };
}

module.exports = { buildExportMarkdown, buildExportFilename, MATERIAL_TYPES };
