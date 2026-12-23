/**
 * 终端渲染：把房间 / 引导 / 提纲 / 检索建议 / 资料 / 模拟开赛 / 复盘渲染成可读文本。
 * 所有渲染函数返回字符串数组（便于测试与快照）；颜色由 style 对象控制（--no-color 时不加 ANSI）。
 */
const {
  SIDE_LABEL,
  FORMATS,
  DEBATE_TYPES,
  CRED_LABEL,
  ADVANTAGE_LABEL,
  PRIORITY_LABEL,
  OPP_PRIORITY_LABEL,
  STAGE_LABEL,
  STAGE_ORDER,
  STAGE_DESC,
  KIND_LABEL,
  makeStyle,
  displayWidth,
  padEnd,
  wrapText,
  bar,
  kvLines,
  table,
  shortId,
  shortTitle,
  formatTime,
} = require('./common');

function makeRenderer(color = true) {
  const s = makeStyle(color);
  const line = (ch = '─', n = 68) => ch.repeat(n);
  const h1 = (text) => [s.bold(s.cyan(`\n${line('═')}`)), s.bold(s.cyan(`  ${text}`)), s.bold(s.cyan(line('═')))];
  const h2 = (text) => ['', s.bold(s.yellow(`▌${text}`)), s.gray(line('─', Math.min(68, 8 + displayWidth(text) * 2)))];
  const bullet = (text, { indent = 0, mark = '·' } = {}) => {
    const prefix = ' '.repeat(indent) + `${s.gray(mark)} `;
    const wrapped = wrapText(text, 86 - indent);
    return wrapped.map((w, i) => (i === 0 ? prefix + w : ' '.repeat(indent + 2) + w));
  };
  const labeled = (label, value, width = 12) => kvLines([[s.gray(label), value]], { labelWidth: width, width: 88 });
  return { s, line, h1, h2, bullet, labeled };
}

function renderRoom(room, r) {
  const { s, h1, bullet } = r;
  const out = [...h1('备赛房间')];
  out.push(...kvLines([
    ['房间', `${s.bold(room.name)} ${s.gray(`（${room.id}｜邀请码 ${room.code}）`)}`],
    ['辩题', room.topic || s.yellow('（未填写）')],
    ['持方', `${SIDE_LABEL[room.side] || room.side}（${room.side}）`],
    ['赛制', room.format || '—'],
    ['辩题类型', `${DEBATE_TYPES[room.debateType] || room.debateType}（${room.debateType}）`],
    ['成员', (room.members || []).map(m => `${m.name}${m.role === 'owner' ? '·队长' : ''}`).join('、') || '—'],
    ['更新', formatTime(room.updatedAt)],
  ], { labelWidth: 10, width: 88 }));
  out.push('');
  out.push(...bullet(`当前房间已设为工作台当前房间。下一步：${s.cyan('guide')} 查看进度。`));
  return out;
}

function renderRoomList(rooms, r, currentId) {
  const { s, h1 } = r;
  const out = [...h1('备赛房间列表')];
  if (!rooms.length) {
    out.push('  （还没有房间）新建：room create "辩题" --side affirmative');
    return out;
  }
  const rows = rooms.map((x, i) => [
    String(i + 1),
    (x.id === currentId ? '▶ ' : '  ') + shortId(x.id, 14),
    x.code || '—',
    shortTitle(x.topic || x.name, 30),
    SIDE_LABEL[x.side] || x.side || '—',
    `${x.materialCount ?? 0} 资料`,
    formatTime(x.updatedAt).slice(5),
  ]);
  out.push(...table(['#', '房间ID', '邀请码', '辩题', '持方', '资料', '更新'], rows, { width: 98 }));
  out.push('', s.gray('  room use <序号|房间ID|邀请码> 切换当前房间；room show 查看当前房间详情。'));
  return out;
}

function renderGuide(guide, r, { compact = false } = {}) {
  const { s, h1, h2, bullet } = r;
  const out = [...h1('智能引导 · 备赛进度')];
  const scoreColor = guide.readiness >= 80 ? s.green : guide.readiness >= 60 ? s.yellow : s.red;
  out.push(`  就绪度 ${scoreColor(bar(guide.readiness, 24))} ${s.bold(String(guide.readiness))} / 100  ${s.bold(guide.level)}`);
  out.push(`  ${s.gray(`辩题类型：${guide.meta?.typeLabel || '—'}｜持方：${guide.meta?.sideLabel || '—'}｜评估：确定性规则，不调用模型`)}`);
  out.push('', s.bold('  五维得分'));
  for (const d of guide.dimensions || []) {
    out.push(`  ${padEnd(d.label, 8)} ${bar(d.score, 16)} ${padEnd(String(d.score), 5)} ${s.gray(`权重 ${Math.round((d.weight || 0) * 100)}% · ${d.hint || ''}`)}`);
  }
  out.push('', s.bold('  八步进度'));
  for (const st of guide.steps || []) {
    const icon = st.status === 'done' ? s.green('✓') : st.status === 'doing' ? s.yellow('▶') : s.gray('○');
    out.push(`  ${icon} ${padEnd(st.title, 22)} ${s.gray(st.description || '')}`);
  }
  if (!compact) {
    if ((guide.nextActions || []).length) {
      out.push('', s.bold('  建议下一步'));
      guide.nextActions.forEach((a, i) => {
        out.push(`  ${i + 1}. ${s.bold(a.title)}`);
        if (a.detail) out.push(`     ${s.gray(a.detail)}`);
      });
    }
    if ((guide.questions || []).length) {
      out.push('', s.bold('  待回答的引导问题'));
      for (const q of guide.questions) {
        out.push(`  ${s.yellow('?')} ${q.question}`);
        if (q.why) out.push(`    ${s.gray(q.why)}`);
      }
    }
    if ((guide.researchPlan || []).length) {
      out.push('', s.bold('  资料收集路线图（按培训顺序）'));
      for (const p of guide.researchPlan) {
        out.push(`  ${s.cyan(p.phase)} ${s.bold(p.title)}`);
        for (const t of (p.tasks || []).slice(0, 4)) out.push(...bullet(t, { indent: 4 }));
        if (p.sourcePriority?.length) out.push(`     ${s.gray(`来源优先级：${p.sourcePriority.join(' > ')}`)}`);
        for (const tip of (p.tips || []).slice(0, 2)) out.push(`     ${s.gray(`提示：${tip}`)}`);
      }
    }
    if ((guide.trainingCards || []).length) {
      out.push('', s.bold('  培训技术动作卡（按六场队内培训逐字稿校准）'));
      for (const c of guide.trainingCards) {
        out.push(`  ${s.bold(c.role)} ${s.gray('·')} ${s.cyan(c.label || '')}`);
        for (const a of (c.actions || []).slice(0, 5)) out.push(...bullet(a, { indent: 4, mark: '→' }));
        if ((c.pitfalls || []).length) out.push(`     ${s.red('常见坑：')}${c.pitfalls.join('；')}`);
      }
    }
    if (guide.drillPlan?.rounds?.length) {
      out.push('', s.bold('  模考计划'));
      for (const rd of guide.drillPlan.rounds) {
        out.push(`  ${s.cyan(rd.name)}：${rd.goal}`);
        for (const t of (rd.tasks || []).slice(0, 3)) out.push(...bullet(t, { indent: 4, mark: '→' }));
        if ((rd.checkpoints || []).length) out.push(`     ${s.gray(`检查点：${rd.checkpoints.join('；')}`)}`);
      }
      for (const rule of guide.drillPlan.rules || []) out.push(...bullet(rule, { indent: 2, mark: '•' }));
    }
  }
  return out;
}

function renderOutline(room, r, { section } = {}) {
  const { s, h1, h2, bullet } = r;
  const d = room.dossier || {};
  const args = d.arguments || [];
  const out = [...h1(`论点提纲 · v${d.outlineVersion || 0}`)];
  const want = (name) => !section || section === name;
  if (!args.length && !(d.definitions || []).length) {
    out.push('  （还没有提纲）生成：outline generate  （真实模型约 30–120 秒；--mock 可离线演示）');
    return out;
  }
  out.push(s.gray(`  生成时间：${d.generatedAt ? formatTime(d.generatedAt) : '—'}｜定义 ${(d.definitions || []).length}｜论点 ${args.length}｜预判 ${(d.opposingArguments || []).length}｜质询 ${(d.crossExamination || []).length}｜建议 ${(d.evidenceSuggestions || []).length}`));

  if (want('definitions') && (d.definitions || []).length) {
    out.push(...h2('定义与取位'));
    d.definitions.forEach((x, i) => {
      out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(x.term)}：${x.definition}`);
      if (x.note) out.push(`      ${s.gray(x.note)}`);
    });
  }
  if (want('criterion') && d.criterion) {
    out.push(...h2('判准'));
    if (d.criterion.main) out.push(...bullet(`${s.bold('主判准：')}${d.criterion.main}`, { mark: '★' }));
    for (const alt of d.criterion.alternatives || []) out.push(...bullet(`备选：${alt}`));
    if (d.criterion.defense) out.push(...bullet(`${s.bold('判准防御：')}${d.criterion.defense}`));
    if (d.criterion.opponentCriterion) out.push(...bullet(`${s.bold('预判对方判准与拆法：')}${d.criterion.opponentCriterion}`));
  }
  if (want('battlefields') && (d.battlefields || []).length) {
    out.push(...h2('战场'));
    d.battlefields.forEach((b, i) => {
      const adv = b.advantage ? ` ${s.gray(`〔${ADVANTAGE_LABEL[b.advantage] || b.advantage}〕`)}` : '';
      out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(b.name)}${adv}`);
      if (b.note) out.push(...bullet(b.note, { indent: 4 }));
    });
  }
  if (want('arguments') && args.length) {
    out.push(...h2('论点树（主张 → 机制 → 逻辑链 → 证据需求）'));
    args.forEach((a, i) => {
      out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(a.title)}  ${s.gray(`〔${PRIORITY_LABEL[a.priority] || a.priority || '—'}｜${shortId(a.id, 14)}〕`)}`);
      if (a.claim) out.push(...bullet(`${s.gray('主张：')}${a.claim}`, { indent: 4 }));
      if (a.mechanism) out.push(...bullet(`${s.gray('机制：')}${a.mechanism}`, { indent: 4 }));
      const lc = a.logicChain || {};
      if (lc.sufficiency || lc.necessity || lc.clarity) {
        out.push(`     ${s.gray('逻辑链自检：')}${lc.sufficiency ? s.green('充分✓') : s.red('充分✗')} ${lc.necessity ? s.green('必要✓') : s.red('必要✗')} ${lc.clarity ? s.green('清晰✓') : s.red('清晰✗')}`);
        if (lc.sufficiency) out.push(`       ${s.gray(`充分：${lc.sufficiency}`)}`);
        if (lc.necessity) out.push(`       ${s.gray(`必要：${lc.necessity}`)}`);
        if (lc.clarity) out.push(`       ${s.gray(`清晰：${lc.clarity}`)}`);
      }
      const needs = a.evidenceNeeds || [];
      if (needs.length) {
        out.push(`     ${s.gray('证据需求：')}`);
        needs.forEach((n) => {
          const flag = n.covered ? s.green('✓已覆盖') : s.yellow('○缺口');
          out.push(`       ${flag} ${n.description} ${s.gray(`〔${n.type || '其他'}｜${shortId(n.id, 14)}〕`)}${n.materialIds?.length ? s.gray(` ← 资料 ${n.materialIds.map(x => shortId(x, 10)).join('、')}`) : ''}`);
        });
      }
    });
  }
  if (want('opposing') && (d.opposingArguments || []).length) {
    out.push(...h2('预判对方论点与回应'));
    d.opposingArguments.forEach((o, i) => {
      out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(o.title)}  ${s.gray(`〔${OPP_PRIORITY_LABEL[o.priority] || o.priority || '—'}〕`)}`);
      if (o.evidence) out.push(...bullet(`${s.gray('对方可能论据：')}${o.evidence}`, { indent: 4 }));
      if (o.counterData) out.push(...bullet(`${s.gray('数据对冲/口径拆解：')}${o.counterData}`, { indent: 4 }));
      if (o.response) out.push(...bullet(`${s.gray('我方回应：')}${o.response}`, { indent: 4 }));
    });
  }
  if (want('cross') && (d.crossExamination || []).length) {
    out.push(...h2('质询设计（摸—打—结—堵）'));
    const byStage = new Map(STAGE_ORDER.map(x => [x, []]));
    for (const c of d.crossExamination || []) {
      const st = STAGE_LABEL[c.stage] ? c.stage : '其他';
      if (!byStage.has(st)) byStage.set(st, []);
      byStage.get(st).push(c);
    }
    for (const [st, list] of byStage) {
      if (!list.length) continue;
      out.push(`  ${s.cyan(`【${st}】`)} ${s.gray(STAGE_DESC[st] || '')}`);
      for (const c of list) {
        out.push(`    ${s.bold(c.question)}`);
        if (c.anchor) out.push(...bullet(`${s.gray('锚点：')}${c.anchor}`, { indent: 6, mark: '◆' }));
        if (c.expectedAnswer) out.push(...bullet(`${s.gray('预期回答：')}${c.expectedAnswer}`, { indent: 6 }));
        if (c.followUp) out.push(...bullet(`${s.gray('追问：')}${c.followUp}`, { indent: 6 }));
        if (c.pullBack) out.push(...bullet(`${s.gray('拉回：')}${c.pullBack}`, { indent: 6 }));
        if (c.target) out.push(...bullet(`${s.gray('盘问对象：')}${c.target}`, { indent: 6 }));
      }
    }
  }
  if (want('redlines')) {
    if ((d.redLines || []).length) {
      out.push(...h2('底线口供（redLines）'));
      d.redLines.forEach((x, i) => {
        out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(x.statement)}`);
        if (x.why) out.push(...bullet(`${s.gray('为什么：')}${x.why}`, { indent: 4 }));
        if (x.pushBack) out.push(...bullet(`${s.gray('顶回去：')}${x.pushBack}`, { indent: 4 }));
      });
    }
    if ((d.concessions || []).length) {
      out.push(...h2('可让步项（concessions）'));
      d.concessions.forEach((x) => {
        out.push(`  ${s.cyan('↔')} ${s.bold(x.item)}`);
        if (x.exchangeFor) out.push(...bullet(`${s.gray('换取：')}${x.exchangeFor}`, { indent: 4 }));
        if (x.script) out.push(...bullet(`${s.gray('话术：')}${x.script}`, { indent: 4 }));
      });
    }
  }
  if (want('plan')) {
    if ((d.positionPlan || []).length) {
      out.push(...h2('辩位分工'));
      for (const p of d.positionPlan) {
        out.push(`  ${s.cyan(p.position)}：${p.focus || ''}`);
        for (const a of p.actions || []) out.push(...bullet(a, { indent: 4, mark: '→' }));
        if (p.pitfalls?.length) out.push(`     ${s.red('常见坑：')}${p.pitfalls.join('；')}`);
      }
    }
    if (d.mootPlan?.rounds?.length) {
      out.push(...h2('模考计划'));
      for (const rd of d.mootPlan.rounds) {
        out.push(`  ${s.bold(rd.name)}：${rd.goal || ''}`);
        for (const t of (rd.tasks || []).slice(0, 4)) out.push(...bullet(t, { indent: 4, mark: '→' }));
        if (rd.checkpoints?.length) out.push(`     ${s.gray(`检查点：${rd.checkpoints.join('；')}`)}`);
      }
      for (const rule of d.mootPlan.rules || []) out.push(...bullet(rule, { indent: 2, mark: '•' }));
    }
  }
  if (want('suggestions') && (d.evidenceSuggestions || []).length) {
    out.push(...h2('证据检索建议（正查 / 反查 / 口径核实）'));
    d.evidenceSuggestions.forEach((sug, i) => {
      out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(sug.needDescription || sug.argumentTitle || '—')}  ${s.gray(`〔${sug.argumentTitle || ''}｜${sug.status === 'searched' ? s.green('已检索') : s.yellow('待检索')}〕`)}`);
      for (const q of sug.queries || []) {
        out.push(`     ${s.gray(`[${KIND_LABEL[q.kind] || q.kind || '正查'}]`)} ${q.query}`);
        if (q.purpose) out.push(`        ${s.gray(q.purpose)}`);
      }
      if (sug.sourcePriority?.length) out.push(`     ${s.gray(`来源优先级：${sug.sourcePriority.join(' > ')}`)}`);
      if (sug.counterSearch) out.push(...bullet(`${s.gray('反面检索：')}${sug.counterSearch}`, { indent: 5 }));
      if (sug.verificationTips) out.push(...bullet(`${s.gray('核验提示：')}${sug.verificationTips}`, { indent: 5 }));
    });
  }
  if (!section) {
    out.push('', s.gray('  ⚠ 数据与出处必须亲自核实：AI 生成的提纲与检索词只是草稿，不能当作事实引用。'));
    out.push(s.gray('  执行检索：research <检索词> --suggestion <序号>｜手动补资料：materials add ...｜验证：debate run → validate'));
  }
  return out;
}

function renderSuggestions(room, r) {
  const { s, h1 } = r;
  const sugs = room.dossier?.evidenceSuggestions || [];
  const out = [...h1('证据检索建议')];
  if (!sugs.length) {
    out.push('  （还没有检索建议）先生成提纲，再运行：suggestions generate');
    return out;
  }
  const searched = sugs.filter(x => x.status === 'searched').length;
  out.push(`  共 ${sugs.length} 条｜已检索 ${s.green(String(searched))}${s.gray(`｜待检索 ${sugs.length - searched}`)}`);
  const rows = sugs.map((sug, i) => [
    String(i + 1),
    sug.status === 'searched' ? '✓' : '○',
    shortTitle(sug.argumentTitle || '—', 18),
    shortTitle(sug.needDescription || '—', 34),
    String((sug.queries || []).length),
    (sug.materialIds || []).length,
  ]);
  out.push(...table(['#', '状态', '论点', '证据需求', '检索词', '已关联资料'], rows, { width: 90 }));
  out.push('', s.gray('  查看某条全部检索词：suggestions show <序号>；一键检索：research --suggestion <序号>；生成：suggestions generate；离线演示：--mock。'));
  return out;
}

function renderSuggestionDetail(room, index, r) {
  const { s, h1 } = r;
  const sugs = room.dossier?.evidenceSuggestions || [];
  const sug = sugs[index];
  if (!sug) return [`找不到第 ${index + 1} 条检索建议`];
  const out = [...h1(`检索建议 #${index + 1} · ${sug.needDescription || sug.argumentTitle}`)];
  out.push(...kvLines([
    ['论点', `${sug.argumentTitle || '—'}（${sug.argumentId || '—'}）`],
    ['证据需求', `${sug.needDescription || '—'}（${sug.needId || '—'}）`],
    ['状态', sug.status === 'searched' ? s.green('已检索') : s.yellow('待检索')],
    ['关联资料', (sug.materialIds || []).join('、') || '—'],
    ['来源优先级', (sug.sourcePriority || []).join(' > ') || '—'],
  ], { labelWidth: 10, width: 88 }));
  const kinds = { support: '正查', counter: '反查/数据对冲', verify: '口径核实' };
  for (const k of ['support', 'counter', 'verify']) {
    const qs = (sug.queries || []).filter(q => (q.kind || 'support') === k);
    if (!qs.length) continue;
    out.push('', s.bold(`  ${kinds[k]}`));
    qs.forEach((q, i) => {
      out.push(`   ${i + 1}. ${q.query}`);
      if (q.purpose) out.push(`      ${s.gray(q.purpose)}`);
    });
  }
  if (sug.counterSearch) out.push('', s.bold('  反面检索'), ...wrapText(sug.counterSearch, 86).map(x => `  ${x}`));
  if (sug.verificationTips) out.push('', s.bold('  核验提示'), ...wrapText(sug.verificationTips, 86).map(x => `  ${x}`));
  out.push('', s.gray(`  一键检索：research --suggestion ${index + 1}`));
  return out;
}

function renderMaterials(room, r, { verbose = false } = {}) {
  const { s, h1, bullet } = r;
  const mats = room.materials || [];
  const out = [...h1('共享资料')];
  const verified = mats.filter(m => m.verified).length;
  out.push(`  共 ${mats.length} 条｜已核实 ${s.green(String(verified))}｜待核实 ${s.yellow(String(mats.length - verified))}｜证据需求 ${room.stats?.coveredNeedCount ?? 0}/${room.stats?.needCount ?? 0} 已覆盖`);
  if (!mats.length) {
    out.push('', '  （还没有共享资料）添加：materials add --title "标题" --content "摘录/要点" --url "https://..." --need <证据需求序号> --type 统计数据');
    return out;
  }
  if (!verbose) {
    const rows = mats.map((m, i) => [
      String(i + 1),
      m.verified ? s.green('✓') : '○',
      shortTitle(m.title, 36),
      m.type || '其他',
      m.credibility ? (CRED_LABEL[m.credibility] || m.credibility) : '—',
      shortTitle(m.needId ? (m.needId || '') : '—', 13),
      (m.likes || []).length + (m.comments || []).length ? `${(m.likes || []).length}赞/${(m.comments || []).length}评` : '—',
    ]);
    out.push(...table(['#', '核实', '标题', '类型', '可信', '关联需求', '互动'], rows, { width: 92 }));
  } else {
    mats.forEach((m, i) => {
      out.push(`  ${s.cyan(`[${i + 1}]`)} ${s.bold(m.title)} ${s.gray(`〔${m.id}〕`)}`);
      out.push(`     ${s.gray(`类型 ${m.type || '其他'}｜可信度 ${CRED_LABEL[m.credibility] || '—'}｜${m.verified ? s.green('已核实') : s.yellow('未核实')}｜作者 ${m.authorName || '—'}｜${formatTime(m.createdAt)}`)}`);
      if (m.url) out.push(`     ${s.gray('链接：')}${m.url}`);
      if ((m.tags || []).length) out.push(`     ${s.gray('标签：')}${m.tags.join('、')}`);
      if (m.argumentId || m.needId || m.suggestionId) {
        out.push(`     ${s.gray('关联：')}${[m.argumentId && `论点 ${m.argumentId}`, m.needId && `需求 ${m.needId}`, m.suggestionId && `建议 ${m.suggestionId}`].filter(Boolean).join('｜')}`);
      }
      out.push(...bullet(m.content || '（无正文）', { indent: 5 }));
      for (const c of m.comments || []) out.push(`     ${s.cyan('评论')} ${c.authorName}：${c.text} ${s.gray(`[${formatTime(c.at)}]`)}`);
    });
  }
  out.push('', s.gray('  操作：materials show <序号>（详情）｜materials add ...｜materials verify <序号> --cred high｜materials link <序号> --need <需求序号> [--suggestion <建议序号>]｜materials like <序号>｜materials comment <序号> "内容"｜materials delete <序号>'));
  return out;
}

function renderSearchResult(res, r) {
  const { s } = r;
  const out = [];
  if (!res.ok) {
    out.push(s.yellow(`  ! 未检索：${res.message || '搜索服务未配置或不可用'}`));
    return out;
  }
  out.push(s.green(`  ✓ 检索「${res.query}」新增 ${res.added?.length || 0} 条资料${res.duplicates ? `，同 URL 去重 ${res.duplicates} 条` : ''}`));
  (res.added || []).forEach((m, i) => {
    out.push(`    ${s.cyan(`[${i + 1}]`)} ${m.title}`);
    if (m.url) out.push(`       ${s.gray(m.url)}`);
  });
  if (res.title) out.push(s.gray(`  标题：${res.title}`));
  return out;
}

function renderDebate(debate, r, { full = false } = {}) {
  const { s, h1, bullet } = r;
  const out = [...h1(`模拟开赛 · ${debate.label || `${debate.rounds?.length || 0} 轮`}`)];
  out.push(...kvLines([
    ['辩论ID', s.gray(debate.id || '—')],
    ['辩题', debate.topic || '—'],
    ['持方', `${SIDE_LABEL[debate.side] || debate.side || '—'}｜赛制 ${debate.format || '—'}`],
    ['预设', `${debate.label || '—'}${debate.materialsCount != null ? `｜带入备赛资料 ${debate.materialsCount} 条` : ''}`],
    ['模型', `${debate.modelLabel || '—'}${debate.mock ? s.yellow('（离线演示，内容仅用于跑通流程）') : ''}`],
    ['状态', debate.status === 'finished' ? s.green('已完成') : debate.status === 'partial' ? s.yellow(`部分完成 ${debate.history?.length || 0}/${debate.rounds?.length || 0}`) : s.yellow(debate.status || '—')],
  ], { labelWidth: 8, width: 88 }));
  if (debate.error) out.push(s.red(`  错误：${debate.error}`));
  const hist = debate.history || [];
  if (!hist.length) {
    out.push('', '  （还没有发言记录）开赛：debate run --preset standard');
    return out;
  }
  for (const h of hist) {
    out.push('', s.bold(`  ── 第 ${h.round} 轮 · ${h.speaker} ──`));
    const cites = (h.citations || []).map(c => `[${c.id}]${c.title ? ` ${shortTitle(c.title, 24)}` : ''}`);
    const meta = [];
    meta.push(cites.length ? `${s.green('引用')} ${cites.join('；')}` : s.gray('无引用'));
    if ((h.invalidCitations || []).length) meta.push(s.red(`编造/越界引用 ${h.invalidCitations.join('、')}`));
    const tools = (h.toolCalls || []).map(t => t.name);
    if (tools.length) meta.push(s.gray(`工具 ${tools.join('→')}`));
    if (h.timeLimit) meta.push(s.gray(`限时 ${h.timeLimit} 字`));
    out.push(`  ${meta.join(' ｜ ')}`);
    const text = full ? h.content : h.content;
    out.push(...wrapText(text, 86).map(x => `  ${x}`));
  }
  const invalid = hist.reduce((n, h) => n + (h.invalidCitations || []).length, 0);
  const valid = hist.reduce((n, h) => n + (h.citations || []).length, 0);
  out.push('', s.gray(`  合计：${hist.length} 轮发言｜有效引用 ${valid} 处｜无效引用 ${invalid} 处`));
  out.push(s.gray('  下一步：validate 生成培训验证报告（用当前房间的共享资料/提纲对照这场辩论）。'));
  return out;
}

const METRIC_LABELS = {
  readiness: '备赛就绪度',
  evidenceCoverage: '证据覆盖率',
  searchedSuggestionRate: '检索执行率',
  prepCitationShare: '备赛资料引用占比',
  citationValidity: '引用有效率',
  argumentCoverage: '论点覆盖',
  mechanismCoverage: '机制举证覆盖',
  opponentHitRate: '攻防预判命中率',
};
const METRIC_ORDER = ['readiness', 'evidenceCoverage', 'searchedSuggestionRate', 'prepCitationShare', 'citationValidity', 'argumentCoverage', 'mechanismCoverage', 'opponentHitRate'];
const METRIC_FMT = {
  readiness: (v) => `${v}/100`,
  evidenceCoverage: (v) => `${Math.round(v * 100)}%`,
  searchedSuggestionRate: (v) => `${Math.round(v * 100)}%`,
  prepCitationShare: (v) => `${Math.round(v * 100)}%`,
  citationValidity: (v) => `${Math.round(v * 100)}%`,
  argumentCoverage: (v) => `${Math.round(v * 100)}%`,
  mechanismCoverage: (v) => `${Math.round(v * 100)}%`,
  opponentHitRate: (v) => `${Math.round(v * 100)}%`,
};

function renderReview(review, r, { showDelta = true, showDetails = true, showNotes = true } = {}) {
  const { s, h1, h2, bullet } = r;
  const room = review.room;
  const latest = review.latest;
  const out = [...h1('复盘 · 培训验证与回补建议')];
  out.push(`  ${s.bold(room.name)}｜${room.topic}`);
  if (!latest) {
    out.push('', '  （还没有验证报告）先完成一场模拟开赛：debate run，再运行：validate');
    return out;
  }
  const composite = Number(latest.metrics.composite);
  const color = composite >= 85 ? s.green : composite >= 70 ? s.yellow : s.red;
  out.push(`  报告 ${latest.id}｜生成于 ${formatTime(latest.createdAt)}｜关联辩论 ${s.gray(latest.debateId || '—')}`);
  out.push(`  ${s.bold('综合落地分')} ${color(bar(composite, 24))} ${color(s.bold(String(composite)))} / 100  ${s.bold(reviewLevelText(composite))}`);
  if (review.previous) {
    out.push(`  ${s.gray(`历史上一份报告 ${review.previous.id} 为 ${review.previous.metrics.composite} 分（报告总数 ${review.all.length}）`)}`);
  }
  out.push('', s.bold('  指标明细（权重 / 达标线 / 环比）'));
  for (const key of METRIC_ORDER) {
    const v = latest.metrics?.[key];
    const w = Math.round((latest.weights?.[key] || 0) * 100);
    const raw = METRIC_FMT[key] ? METRIC_FMT[key](v) : String(v);
    const target = key === 'readiness' ? 80 : ({ evidenceCoverage: 60, searchedSuggestionRate: 60, prepCitationShare: 40, citationValidity: 90, argumentCoverage: 80, mechanismCoverage: 60, opponentHitRate: 50 }[key] ?? null);
    const curPct = key === 'readiness' ? Number(v) : Number(v) * 100;
    const ok = target === null ? null : curPct >= target;
    const mark = ok === null ? '' : ok ? s.green('✓') : s.red('✗');
    let delta = '';
    if (showDelta && review.previous && review.delta && review.delta[key] !== undefined) {
      const d = review.delta[key];
      const dText = key === 'readiness' ? `${d > 0 ? '+' : ''}${d}` : `${d > 0 ? '+' : ''}${Math.round(d * 100)}pt`;
      delta = d === 0 ? s.gray('（持平）') : d > 0 ? s.green(`（${dText}）`) : s.red(`（${dText}）`);
    }
    out.push(`  ${mark} ${padEnd(METRIC_LABELS[key], 10)} ${s.bold(padEnd(raw, 7))} ${s.gray(`权重 ${w}%${target !== null ? `｜达标线 ${target}%` : ''}`)}${delta}`);
  }
  const counts = latest.counts || {};
  out.push('', s.gray(`  计数：发言 ${counts.speeches ?? 0}｜论点命中 ${counts.argumentsMatched ?? 0}/${counts.arguments ?? 0}｜机制举证 ${counts.mechanismMatched ?? 0}/${counts.arguments ?? 0}｜需求覆盖 ${counts.needsCovered ?? 0}/${counts.needs ?? 0}｜检索建议 ${counts.suggestionsSearched ?? 0}/${counts.suggestions ?? 0}｜有效引用 ${counts.validCitations ?? 0}｜无效引用 ${counts.invalidCitations ?? 0}｜可追溯 ${counts.traceableCitations ?? 0}｜预判命中 ${counts.opponentHits ?? 0}/${counts.opposing ?? 0}`));

  if (showDetails && latest.breakdown) {
    const b = latest.breakdown;
    if ((b.arguments || []).length) {
      out.push(...h2('论点覆盖与机制举证明细'));
      const rows = (b.arguments || []).map((a, i) => [
        String(i + 1),
        a.matchedInDebate ? s.green('✓') : s.red('✗'),
        a.mechanismMatched ? s.green('✓') : s.red('✗'),
        a.evidenceCited ? s.green('✓') : '—',
        shortTitle(a.title, 30),
        a.matchedRound ? `第${a.matchedRound}轮` : '—',
        a.matchedBy === 'citation' ? '引用命中' : a.matchedBy === 'keyword' ? '关键词命中' : a.matchedBy === 'title-fragment' ? '标题片段命中' : '—',
      ]);
      out.push(...table(['#', '覆盖', '机制', '引用', '论点', '轮次', '命中方式'], rows, { width: 92 }));
      for (const a of b.arguments || []) {
        if (a.hitSnippet) out.push(`   ${s.gray(`· ${shortTitle(a.title, 26)}：…${a.hitSnippet.replace(/\s+/g, ' ').slice(0, 70)}…`)}`);
      }
    }
    if ((b.needs || []).length) {
      out.push(...h2('证据需求覆盖明细'));
      for (const n of b.needs || []) {
        const mark = n.citedInDebate ? s.green('✓引用于辩论') : n.covered ? s.yellow('△已备资料但未引用') : s.red('✗未覆盖');
        out.push(`  ${mark} ${n.description} ${s.gray(`〔${shortTitle(n.argumentTitle || '', 20)}〕`)}`);
      }
    }
    if ((b.opposing || []).length) {
      out.push(...h2('攻防预判命中明细'));
      for (const o of b.opposing || []) {
        if (o.hit) {
          out.push(`  ${s.green('✓')} ${o.title} ${s.gray(`— 第${o.hitRound}轮 ${o.hitBy || ''} 命中（${(o.matchedKeywords || []).slice(0, 4).join('、')}）`)}`);
          if (o.hitSnippet) out.push(`      ${s.gray(`“${o.hitSnippet.replace(/\s+/g, ' ').slice(0, 90)}”`)}`);
        } else {
          out.push(`  ${s.yellow('○')} ${o.title} ${s.gray('— 对方未触及；可作为我方主动进攻点或降低准备优先级')}`);
        }
      }
    }
    if (b.citations && (b.citations.invalid > 0 || (b.citations.unmatchedSources || []).length)) {
      out.push(...h2('引用异常'));
      if (b.citations.invalid > 0) out.push(`  ${s.red(`无效/编造引用 ${b.citations.invalid} 处：必须回看发言，禁止编造来源编号。`)}`);
      for (const u of b.citations.unmatchedSources || []) out.push(`  ${s.yellow('!')} 无法追溯到备赛共享资料：${u.title || u.url || u.id || '—'}`);
    }
  }

  if ((review.actions || []).length) {
    out.push(...h2('需要回补（低分项 → 动作）'));
    for (const a of review.actions) {
      out.push(`  ${s.red('▸')} ${s.bold(a.label)} ${a.value} ${s.gray(`（达标线 ${a.target}）`)}`);
      out.push(`    ${a.action}`);
    }
  } else {
    out.push('', s.green('  ✓ 各项指标达到建议达标线；继续打磨表达、质询与团队配合。'));
  }
  if ((review.suggestions || []).length) {
    out.push(...h2('系统建议（报告原文）'));
    for (const x of review.suggestions) out.push(...bullet(x, { indent: 2, mark: '•' }));
  }
  if ((review.nextActions || []).length) {
    out.push(...h2('工作台下一步'));
    review.nextActions.forEach((a, i) => out.push(`  ${i + 1}. ${a.title} ${s.gray(`→ ${a.command}`)}`));
  }
  if (showNotes) {
    out.push(...h2('复盘笔记'));
    if (!(review.notes || []).length) out.push(`  ${s.gray('（还没有笔记）note "本轮暴露的问题与下一步"')}`);
    for (const n of review.notes || []) out.push(`  ${s.gray(`[${formatTime(n.at)}${n.by ? ` · ${n.by}` : ''}]`)} ${n.text}`);
  }
  out.push('', s.gray('  说明：报告是「备赛 → 实战」的自动体检，不是裁判评分；启发式指标需结合教练/评委 rubric 人工复盘。'));
  out.push(s.gray('  下一步：note "..." 记复盘｜review --export 导出复盘 Markdown｜export 导出完整备赛文档｜修改提纲/资料后重新 debate run → validate 对比环比。'));
  return out;
}

function reviewLevelText(composite) {
  const v = Number(composite) || 0;
  if (v >= 85) return '优秀';
  if (v >= 70) return '良好';
  if (v >= 55) return '待加强';
  return '需重点回补';
}

function renderDoctor(doc, r) {
  const { s, h1 } = r;
  const out = [...h1('环境自检')];
  out.push(...kvLines([
    ['运行模式', doc.mock ? s.yellow('离线演示（--mock：假模型 + 假搜索，不联网、不花钱）') : '真实模型'],
    ['模型', doc.model || '—'],
    ['Key 来源', doc.keyConfigured ? s.green(doc.keySource || '已配置') : s.red('未检测到可用 API Key（生成类操作会失败；可用 --mock 演示）')],
    ['联网搜索', doc.searchConfigured ? s.green(doc.search || '已配置') : s.yellow(doc.search || '未配置')],
    ['备赛数据', doc.dataFile || ':memory:'],
    ['工作台状态', doc.stateFile],
    ['模拟辩论', doc.debatesDir],
    ['导出目录', doc.outDir],
    ['房间数', `${doc.rooms}${doc.currentRoom ? `（当前 ${doc.currentRoom}）` : ''}`],
    ['仓库', doc.repoRoot],
  ], { labelWidth: 10, width: 92 }));
  out.push('', s.gray('  提示：模型 Key 只从环境变量 / backend/.env / 本机 DeepSeek 配置读取，不写入任何产物；搜索未配置时可用 materials add 手动补资料。'));
  return out;
}

function renderError(err, r) {
  const { s } = r;
  const out = [s.red(`✗ ${err.message || err}`)];
  if (err.hint) out.push(s.gray(`  ${err.hint}`));
  return out;
}

module.exports = {
  makeRenderer,
  renderRoom,
  renderRoomList,
  renderGuide,
  renderOutline,
  renderSuggestions,
  renderSuggestionDetail,
  renderMaterials,
  renderSearchResult,
  renderDebate,
  renderReview,
  renderDoctor,
  renderError,
  reviewLevelText,
  METRIC_LABELS,
  METRIC_ORDER,
  METRIC_FMT,
};
