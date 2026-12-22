/**
 * 备赛提纲 / 证据检索建议的提示词与输出规范化（docs/calibration-spec.md §4）。
 *
 * 方法论（六场队内培训口径）：
 * - 定义：公平合理、能站住、写明判断边界与我方取位，预判对方可能抢的定义；
 * - 判准：主判准 + 备选 + 防御（为什么我方判准更合题/对方判准如何拆）+ 预判对方判准；
 * - 论点：主张—机制—逻辑链三要求（充分性/必要性/清晰性）—证据需求；
 * - 预判对方论点：可能论据 + 数据对冲/口径拆解（counterData）+ 我方回应；
 * - 质询：4–6 组按「摸—打—结—堵」设计，含 stage / anchor / pullBack / target；
 * - 底线与让步：redLines / concessions；辩位分工：positionPlan；模考：mootPlan；
 * - 证据检索建议：每条 queries 含 support（正查）×2–3、counter（反查）×1、verify（口径核实）×1；
 * - 证据需求只写「需要什么证据」，禁止编造具体数据/文献出处/链接；数据须亲自核实，AI 只能做填充。
 *
 * 模型只输出 JSON；后端统一补 id、默认值、截断长度、限制数组长度，并保留已有 id
 * （便于重新生成后检索建议/资料关联不丢）。
 */
const {
  LIMITS,
  PROMPT_LIMITS,
  SIDE_DESC,
  SIDE_LABEL,
  FORMATS,
  DEBATE_TYPE_LABEL,
  MATERIAL_TYPES,
  ARG_PRIORITIES,
  ARG_PRIORITY_LABEL,
  OPP_PRIORITIES,
  ADVANTAGES,
  CROSS_STAGES,
  normalizeCrossStage,
  normalizePosition,
  asString,
  cleanText,
  truncate,
  isPlainObject,
  makeId,
  normText,
  nowIso,
} = require('./constants');
const { PrepError } = require('./errors');
const { serializeRoom, buildMaterialsContext } = require('./serialize');
const { inferDebateType } = require('./guide');

const DEFAULT_SOURCE_PRIORITY = ['官方统计', '权威机构报告', '学术论文', '主流媒体'];
const QUERY_KINDS = ['support', 'counter', 'verify'];
const QUERY_KIND_LABEL = { support: '正查', counter: '反查', verify: '口径核实' };

// 注意：dev-mock.js 通过 system prompt 中的「备赛提纲」「证据检索建议」识别两类备赛请求，修改措辞时请同步。
const OUTLINE_SYSTEM = `你是辩论队的资深备赛教练，负责把辩题拆解成一份可直接上场的论点提纲（备赛提纲）。你熟悉华语辩论的队内培训方法论：
- 一辩 = 定义 + 判准 + 陈词：定义要公平合理、能在常识中站住，写明判断边界与我方取位，并预判对方可能抢的定义；判准 = 主判准 + 备选 + 防御（为什么我方判准更合题、对方判准如何拆）+ 预判对方判准。价值辩围绕判准、价值冲突与机制展开；政策辩按「需（现状问题与需求）—根（问题根源/根属性）—解（方案与可行性）—损（成本与收益比较）」展开。
- 论点 = 主张 — 机制（因果链：为什么 A 会导致 B）— 逻辑链三要求 — 证据需求。逻辑链三要求：充分性（为什么成立/正着说通）、必要性（反着说也通/没有它为何不成立、对方会怎么破）、清晰性（评委能一句话复述的版本）。只拿对自方有利的充分条件不算证明。
- 预判对方论点：对方可能引用的论据 + 数据对冲/口径拆解思路（counterData，如年份/地域/样本/基数/人均/存量增量/总量人均）+ 我方回应（承认/切割/反例/数据反驳）。
- 质询（三辩摸打结堵）：写 4–6 组，按「摸—打—结—堵」设计。摸 = 简单是非问题探对方论点/前提/底线；打 = 追占比/数据/举证/机制；结 = 当场一句话小结锚定（anchor：这一问锚定的结论/小结句）；堵 = 对方回避/跑偏时拉回的话术（pullBack）。每组写明 stage（只能是 摸/打/结/堵）、question、expectedAnswer、followUp、anchor、pullBack，可写 target（建议盘问对象，如对方一辩/二辩/四辩及理由）。不要设计问对方稿里已写明的判准/定义这类蠢问题。
- 底线与让步：redLines（2–4 条：我方绝不能松口的表述 statement、为什么 why、对方压迫时怎么顶回去 pushBack）；concessions（1–3 条：可让步项 item、交换条件 exchangeFor、让步话术 script）。
- 辩位分工：positionPlan 覆盖 一辩/二辩/三辩/四辩（可含自由辩），每个含 position、focus、actions（具体技术动作，引用培训口径：如三辩摸打结堵、四辩打扫战场/逻辑总结/价值升华等）、pitfalls（常见坑）。
- 模考计划：mootPlan 至少 3 轮（定义判准共识 / 数据对冲与预判 / 全真流程与计时）+ rules（≥3 场、换对手/持方、记录问题回补提纲与共享资料、数据亲自核实）。
- 证据需求只写「需要什么证据」（如「近三年全国层面的官方统计数据」「权威机构发布的行业年度报告」），禁止写具体数字。
- 严禁编造具体数据、论文标题、作者、机构报告名称、统计口径或 URL；不确定的内容用概括性表述，并提示需要核实。数据不能由 AI 代写，AI 只做填充，数据必须亲力亲为核实。
- 论证要具体到辩题本身，避免放之四海而皆准的空话；每个论点都要能回答「为什么成立」和「需要什么证据」。
只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或多余文字。`;

const EVIDENCE_SYSTEM = `你是辩论队的证据检索教练，负责把论点提纲转化为可执行的证据检索建议（证据检索建议）。你熟悉队内培训的证据纪律：
- 先按论点与证据需求拆分；每条建议的 queries 必须包含三类：support（正查）2–3 条、counter（反查/数据对冲/失败案例/反对观点）1 条、verify（原始出处/统计口径/年份/一手来源核对）1 条；每条写清 kind 与 purpose（用来证明什么）。
- 正查：为每条需求设计 2–3 个具体、可搜的检索词（含年份/机构/指标词/地域等限定）；反查：找对方可能引用的反数据、失败案例、成本/副作用与反对观点；核验：核对原始出处、发布时间、统计口径（时间/地域/样本/指标定义）、是否一手来源。
- 来源优先级：官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论；政策原文以官方为准。
- 数据要正反两面找、准备数据对冲；区分存量与增量、总量与人均、短期与长期、趋势与基数；警惕二手转述与断章取义。
- 数据须亲自核实，不能由 AI 编造：严禁编造具体数据、文献、报告名称或来源链接；所有检索词只是待检索的方向，结果必须由人核实后写入共享资料。
- 只能针对输入论点提纲中已有的论点和证据需求提出建议；argumentId/needId 必须原样使用输入中的 ID，不要改写。
- query 要具体可搜（如「2025 年全国高校毕业生就业质量报告 就业率 官方」），不要写「查资料」「相关研究」这类空泛词。
只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或多余文字。`;

function buildExistingOutlineContext(dossier) {
  const d = dossier || {};
  const lines = [];
  const defs = Array.isArray(d.definitions) ? d.definitions : [];
  if (defs.length) {
    lines.push('定义：' + defs.map(x => `${x.term}：${truncate(x.definition || '', 80)}`).join('；'));
  }
  if (d.criterion && asString(d.criterion.main).trim()) {
    lines.push(`主判准：${truncate(d.criterion.main, 120)}`);
    if (asString(d.criterion.defense).trim()) lines.push(`判准防御：${truncate(d.criterion.defense, 100)}`);
    if (asString(d.criterion.opponentCriterion).trim()) lines.push(`预判对方判准：${truncate(d.criterion.opponentCriterion, 100)}`);
    if (Array.isArray(d.criterion.alternatives) && d.criterion.alternatives.length) {
      lines.push(`备选判准：${d.criterion.alternatives.map(a => truncate(a, 60)).join('；')}`);
    }
  }
  const args = Array.isArray(d.arguments) ? d.arguments : [];
  if (args.length) {
    lines.push('已有论点：');
    for (const a of args) {
      const needs = (Array.isArray(a.evidenceNeeds) ? a.evidenceNeeds : [])
        .map(n => `${truncate(n.description, 60)}${n.type ? `（${n.type}）` : ''}`)
        .join('；');
      const lc = a.logicChain && typeof a.logicChain === 'object' ? a.logicChain : {};
      const lcNote = ['sufficiency', 'necessity', 'clarity'].some(k => asString(lc[k]).trim())
        ? `｜逻辑链：充分=${truncate(lc.sufficiency || '', 50)}；必要=${truncate(lc.necessity || '', 50)}；清晰=${truncate(lc.clarity || '', 50)}`
        : '';
      lines.push(`- [${ARG_PRIORITY_LABEL[a.priority] || '支撑'}] ${a.title}｜主张：${truncate(a.claim, 80)}｜机制：${truncate(a.mechanism, 120)}${lcNote}${needs ? `｜证据需求：${needs}` : ''}`);
    }
  }
  const opp = Array.isArray(d.opposingArguments) ? d.opposingArguments : [];
  if (opp.length) {
    lines.push('已有预判对方论点：' + opp.map(o => `${truncate(o.title, 40)}（数据对冲：${truncate(o.counterData || '', 50)}；回应：${truncate(o.response, 60)}）`).join('；'));
  }
  const cross = Array.isArray(d.crossExamination) ? d.crossExamination : [];
  if (cross.length) {
    lines.push('已有质询：' + cross.map(c => `[${c.stage || '未分阶段'}]${truncate(c.question, 50)}${c.anchor ? `→锚点：${truncate(c.anchor, 40)}` : ''}`).join('；'));
  }
  if (Array.isArray(d.redLines) && d.redLines.length) {
    lines.push('已有底线：' + d.redLines.map(r => truncate(r.statement || '', 50)).join('；'));
  }
  if (Array.isArray(d.concessions) && d.concessions.length) {
    lines.push('已有让步项：' + d.concessions.map(c => `${truncate(c.item || '', 40)}（换${truncate(c.exchangeFor || '', 40)}）`).join('；'));
  }
  if (Array.isArray(d.positionPlan) && d.positionPlan.length) {
    lines.push('已有辩位分工：' + d.positionPlan.map(p => `${p.position}：${truncate(p.focus || '', 50)}`).join('；'));
  }
  if (d.mootPlan && Array.isArray(d.mootPlan.rounds) && d.mootPlan.rounds.length) {
    lines.push('已有模考计划：' + d.mootPlan.rounds.map(r => truncate(r.name || '', 30)).join('、'));
  }
  let text = lines.join('\n');
  if (text.length > PROMPT_LIMITS.existingChars) text = `${text.slice(0, PROMPT_LIMITS.existingChars)}…（已截断）`;
  return text;
}

function buildOutlineMessages(rawRoom) {
  const room = serializeRoom(rawRoom);
  const typeLabel = DEBATE_TYPE_LABEL[room.debateType] || room.debateType;
  const auto = room.debateType === 'auto';
  const effectiveType = auto ? inferDebateType(room.topic) : room.debateType;
  const materialsCtx = buildMaterialsContext(room.materials, PROMPT_LIMITS) || '（暂无共享资料）';
  const existingCtx = buildExistingOutlineContext(room.dossier) || '（暂无，请从零生成）';

  const user = `请为以下备赛房间生成论点提纲。

【辩题】"${room.topic}"
【持方】${SIDE_LABEL[room.side] || '正方'}（${SIDE_DESC[room.side] || SIDE_DESC.affirmative}）
【赛制】${FORMATS.includes(room.format) ? room.format : '其他'}
【辩题类型】${typeLabel}
【队伍/房间】${room.name}
${auto ? `【类型判定】辩题类型为「自动」：请先判断该辩题属于价值辩还是政策辩（当前可参考：${effectiveType === 'policy' ? '政策辩' : '价值辩'}），并在 criterion.main 与 battlefields 的说明中体现对应框架：价值辩重判准与价值冲突，政策辩重需根解损与损益比较。` : ''}
【已有共享资料】（仅用于了解已有素材；不得据此编造数据，摘要可能被截断）
${materialsCtx}

【已有提纲】（用于增量改写：保留合理部分并补强，不要照抄；若与本次判断冲突，以更高质量的论证为准）
${existingCtx}

请严格按以下 JSON 结构输出（合法 JSON，字段完整，不要输出 JSON 之外的任何文字）：
{
  "definitions": [ { "term": "需界定的关键词", "definition": "公平合理、能站住的定义（明确判断边界）", "note": "我方取位 / 对方可能抢的定义" } ],
  "criterion": {
    "main": "主判准（这场比赛比什么才算我方赢）",
    "alternatives": ["备选/防守判准"],
    "defense": "判准防御：为什么我方判准更合题、对方判准如何拆（2–3 句）",
    "opponentCriterion": "预判对方判准及拆法"
  },
  "battlefields": [ { "name": "战场名称", "note": "为什么这里重要/双方可能怎么打", "advantage": "ours" } ],
  "arguments": [
    {
      "title": "论点标题（短句，≤20字）",
      "claim": "论点主张（一句话说清我方要证明什么）",
      "mechanism": "机制：为什么 A 会导致 B（因果链/价值推导，2–4 句）",
      "logicChain": {
        "sufficiency": "充分性：为什么这个论点成立（正着说通）",
        "necessity": "必要性：反着说也通——没有这个前提为何不成立/对方会怎么破",
        "clarity": "清晰性：评委能一句话复述的版本"
      },
      "evidenceNeeds": [ { "description": "需要什么证据（只写类型/方向/口径，不写具体数字）", "type": "统计数据" } ],
      "priority": "core"
    }
  ],
  "opposingArguments": [
    { "title": "对方可能的论点", "evidence": "对方可能引用的论据类型", "counterData": "数据对冲/口径拆解思路：对方可能用什么反数据，年份/地域/样本/基数/人均如何拆（不写具体数字）", "response": "我方回应思路（承认/切割/反例/数据反驳）", "priority": "must" }
  ],
  "crossExamination": [
    { "stage": "摸", "question": "质询问题（摸：简单是非问题确认前提；打：追占比/数据/举证；结：当场小结锚定；堵：跑偏/回避时拉回）", "anchor": "这一问锚定的结论/小结句", "expectedAnswer": "对方可能的回答", "followUp": "追问", "pullBack": "对方回避/跑偏时的拉回话术", "target": "建议盘问对象（如对方二辩，及理由）" }
  ],
  "redLines": [ { "statement": "我方绝不能松口的 1–2 句话（底线口供）", "why": "为什么不能松口", "pushBack": "对方压迫时怎么顶回去" } ],
  "concessions": [ { "item": "可让步项", "exchangeFor": "换取什么战场/承认", "script": "让步话术" } ],
  "positionPlan": [ { "position": "一辩", "focus": "本辩位核心任务", "actions": ["具体技术动作（引用培训口径：一辩定义判标；二辩质询/阐释/铺垫；三辩摸打结堵；四辩打扫战场/逻辑总结/价值升华；自由辩弹药库）"], "pitfalls": ["本辩位常见坑"] } ],
  "mootPlan": { "rounds": [ { "name": "模辩 1", "goal": "本轮目标", "tasks": ["本轮任务"], "checkpoints": ["检查点"] } ], "rules": ["正赛前 ≥3 场模辩；换不同对手/持方；每场记录暴露问题并回补提纲与共享资料；数据与口径亲自核实"] }
}

要求：
1. 辩题类型为价值辩时：必须给出明确的判准（criterion.main）与判准防御（criterion.defense），预判对方判准（criterion.opponentCriterion）；论点围绕「判准 + 价值冲突 + 机制」展开。政策辩时：按需根解损展开，criterion.main 可写比较标准（如社会总福利/成本收益比较），battlefields 体现现状、根属、方案、损益等战场，判准同样要写防御与对方判准。
2. definitions 给 2–4 个核心概念：每个定义要公平合理、能站住，写明判断边界与我方取位，并在 note 里预判对方可能抢的定义；不要写明显切题、只为自方方便的定义。
3. arguments 给 3–4 个（至少 2 个），按 core/support/reserve 分层；每个论点 1–2 条 evidenceNeeds，只写「需要什么证据」，不要写具体数字、机构报告名或链接。每个论点必须有 mechanism 与 logicChain（sufficiency/necessity/clarity 三项都要写）：逻辑链要完整、清晰、充分必要——正着说通、反着说也通、评委能一句话复述。
4. opposingArguments 给 3–4 个（至少 2 个），优先 must/should；每条必须写 counterData（数据对冲/口径拆解思路，不写具体数字）与可操作的 response（承认/切割/反例/数据反驳）；priority 只能是 must/should/can-concede。
5. crossExamination 给 4–6 组，按「摸—打—结—堵」设计并尽量覆盖四个阶段（stage 只能是 摸/打/结/堵）；每组必须写 anchor（锚点/小结句）与 pullBack（拉回话术），并含 expectedAnswer、followUp；target 可写建议盘问对象及理由（如对方一辩/二辩/四辩）。不要问对方稿里已写明的判准/定义这类蠢问题。
6. redLines 给 2–4 条（statement/why/pushBack 齐备）；concessions 给 1–3 条（item/exchangeFor/script 齐备）。
7. positionPlan 覆盖 一辩/二辩/三辩/四辩，建议加 自由辩；position 只能是 一辩/二辩/三辩/四辩/自由辩；每项写 focus、actions（2–5 条具体技术动作）、pitfalls（1–3 条）。
8. mootPlan 至少 3 轮（分别检验：定义与判准共识 / 数据对冲与攻防预判 / 全真流程与计时，含摸打结堵与打扫战场）；每轮写 name/goal/tasks/checkpoints；rules 至少 3 条（≥3 场、换对手/持方、记录问题回补、数据亲自核实）。
9. definitions 2–4 个；battlefields 给 2–4 个战场；advantage 只能是 "ours" / "theirs" / "neutral"；priority 只能是 core/support/reserve。
10. 所有内容使用中文；禁止输出任何具体统计数据、文献出处、作者、报告名称或链接，避免编造；需要数据支撑处只描述「需要什么证据」。数据不能由 AI 代写或编造。
11. 直接输出 JSON 对象。`;

  return { system: OUTLINE_SYSTEM, user };
}

function buildEvidenceMessages(rawRoom) {
  const room = serializeRoom(rawRoom);
  const dossier = room.dossier || {};
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const typeLabel = DEBATE_TYPE_LABEL[room.debateType] || room.debateType;
  const materialsCtx = buildMaterialsContext(room.materials, {
    ...PROMPT_LIMITS,
    materialsItems: 8,
    materialSnippet: 120,
    maxChars: 1600,
  }) || '（暂无共享资料）';

  const argLines = [];
  args.forEach((a, i) => {
    argLines.push(`【论点 ${i + 1}】`);
    argLines.push(`- argumentId: ${a.id}`);
    argLines.push(`- 标题：${a.title}`);
    argLines.push(`- 主张：${truncate(a.claim, 200)}`);
    argLines.push(`- 机制：${truncate(a.mechanism, 240)}`);
    argLines.push(`- 优先级：${a.priority || 'support'}`);
    const needs = Array.isArray(a.evidenceNeeds) ? a.evidenceNeeds : [];
    if (needs.length) {
      argLines.push('- 证据需求：');
      for (const n of needs) {
        argLines.push(`  - needId: ${n.id} ｜ 描述：${n.description} ｜ 类型：${n.type || '其他'}`);
      }
    } else {
      argLines.push('- 证据需求：（提纲未拆分，请给出 needId: null 的补充建议）');
    }
  });

  const user = `请根据以下论点提纲，为每个论点/证据需求生成证据检索建议。

【辩题】"${room.topic}"
【持方】${SIDE_LABEL[room.side] || '正方'}（${SIDE_DESC[room.side] || SIDE_DESC.affirmative}）
【赛制】${room.format}
【辩题类型】${typeLabel}

【论点提纲】（argumentId / needId 必须原样使用，不要改写或新造）
${argLines.join('\n')}

【已有共享资料】（检索时避免重复；可针对尚未覆盖的证据需求补充）
${materialsCtx}

请严格按以下 JSON 结构输出（合法 JSON，不要输出 JSON 之外的任何文字）：
{
  "suggestions": [
    {
      "argumentId": "原样使用上面给出的 argumentId",
      "needId": "原样使用对应 needId；若该论点没有证据需求则填 null",
      "queries": [
        { "query": "正查：具体可搜的检索词（含年份/机构/指标词/地域）", "purpose": "这条检索用来证明什么", "kind": "support" },
        { "query": "反查：对方可能引用的反数据/失败案例/反对观点/成本副作用", "purpose": "用来找对方的数据对冲点，提前准备回应", "kind": "counter" },
        { "query": "口径核实：原始出处/统计口径/发布时间/一手来源核对", "purpose": "核对年份/地域/样本/指标定义，确认来源可靠", "kind": "verify" }
      ],
      "sourcePriority": ["官方统计", "权威机构报告", "学术论文"],
      "counterSearch": "反面检索思路：用什么检索词找对方可能引用的相反证据/数据对冲与口径拆解",
      "verificationTips": "核验提示：如何确认一手来源、发布时间与统计口径（时间/地域/样本/指标）；区分存量增量与总量人均；警惕二手转述"
    }
  ]
}

要求：
1. 提纲中的每个证据需求给 1 条建议（needId 用输入中的 ID）；若某论点没有 evidenceNeeds，给 1 条 needId 为 null 的建议。
2. 每条建议的 queries 最多 6 条，必须包含三类：support（正查）2–3 条、counter（反查/数据对冲/失败案例/反对观点）1 条、verify（原始出处/统计口径/年份/一手来源核对）1 条；每条必须写 kind（只能是 support / counter / verify）与 purpose（证明什么）。
3. query 要具体可搜，包含年份/机构/指标词/地域等限定；不要写「查资料」「相关研究」这类空泛词。反查用「反对/质疑/失败案例/成本/基数」等词找对方可能引用的数据；口径核实要指向原始发布机构、统计口径与发布时间。
4. sourcePriority 从高到低列 2–5 项，取值建议：官方统计、权威机构报告、学术论文、主流媒体、名人言论；政策原文以官方为准。
5. counterSearch 与 verificationTips 必填，各 1–2 句，具体针对本条证据需求；verificationTips 要提醒一手来源、发布时间、口径（时间/地域/样本/指标）、区分存量增量与总量人均、警惕二手转述。
6. 数据须亲自核实，不能由 AI 编造：全部使用中文；不要编造任何具体数据、文献、报告名称或链接；检索结果需人工核实后才能写入共享资料；不要输出 JSON 之外的文字。`;

  return { system: EVIDENCE_SYSTEM, user };
}

// ------------------------- 模型输出的 ID 规范化 -------------------------

function isSafeId(value, maxLen = 48) {
  const s = asString(value).trim();
  return s.length > 0 && s.length <= maxLen && /^[A-Za-z0-9_-]+$/.test(s);
}

function uniqueId(prefix, used) {
  let id;
  let guard = 0;
  do {
    id = makeId(prefix, 4);
    guard++;
  } while (used.has(id) && guard < 100);
  used.add(id);
  return id;
}

function cleanStringList(raw, maxItems, maxLen) {
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const text = cleanText(item, maxLen);
    if (!text || out.includes(text)) continue;
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** 新数组的 ID 选择：优先保留已有 id → 按业务键匹配旧条目 → 合法新 id → 生成 */
function pickListId(rawId, oldList, used, prefix, keyOf, newKey) {
  const raw = asString(rawId).trim();
  if (isSafeId(raw) && oldList.some(o => o && o.id === raw) && !used.has(raw)) {
    used.add(raw);
    return raw;
  }
  if (newKey) {
    const nk = normText(newKey);
    const old = oldList.find(o => o && o.id && !used.has(o.id) && normText(keyOf(o)) === nk);
    if (old) {
      used.add(old.id);
      return old.id;
    }
  }
  if (isSafeId(raw) && !used.has(raw)) {
    used.add(raw);
    return raw;
  }
  return uniqueId(prefix, used);
}

function normalizeMootPlan(rawMoot, oldMoot, usedRoundIds) {
  const oldRounds = oldMoot && Array.isArray(oldMoot.rounds) ? oldMoot.rounds : [];
  const rounds = [];
  if (isPlainObject(rawMoot)) {
    const rawRounds = Array.isArray(rawMoot.rounds) ? rawMoot.rounds : [];
    for (const raw of rawRounds) {
      if (!isPlainObject(raw)) continue;
      const tasks = cleanStringList(raw.tasks, LIMITS.mootTasks, LIMITS.mootTaskLen);
      const checkpoints = cleanStringList(raw.checkpoints, LIMITS.mootCheckpoints, LIMITS.mootCheckpointLen);
      const goal = cleanText(raw.goal, LIMITS.mootGoal);
      let name = cleanText(raw.name, LIMITS.mootName);
      if (!name && !goal && tasks.length === 0 && checkpoints.length === 0) continue;
      if (!name) name = `模辩 ${rounds.length + 1}`;
      const id = pickListId(raw.id, oldRounds, usedRoundIds, 'moot', o => (o && o.name) || '', name);
      rounds.push({ id, name, goal, tasks, checkpoints });
      if (rounds.length >= LIMITS.mootRounds) break;
    }
  }
  const rules = [];
  if (isPlainObject(rawMoot)) {
    for (const item of cleanStringList(rawMoot.rules, LIMITS.mootRules, LIMITS.mootRuleLen)) rules.push(item);
  }
  return { rounds, rules };
}

/**
 * 规范化 outline 模型输出（docs/calibration-spec.md §4.2）。
 * - 保留已有 ID：优先沿用原论点/需求/预判/质询/红线/让步/辩位/模考轮次的 ID（按 id 或文本匹配）；
 * - 缺失/非法/重复的 ID 自动生成 arg_/need_/opp_/cx_/red_/con_/pos_/moot_ 前缀 ID；
 * - 数组与字符串超限截断；非法枚举归一（stage→''、position→''、priority→默认、kind→support）；
 * - 无有效论点视为模型失败（502）；old 数据缺新字段时也能正常生成。
 */
function normalizeOutlineOutput(parsed, rawRoom) {
  if (!isPlainObject(parsed)) throw new PrepError(502, '模型返回的提纲格式不合法，请重试');
  const room = serializeRoom(rawRoom);
  const existing = room.dossier || {};
  const oldArgs = Array.isArray(existing.arguments) ? existing.arguments : [];
  const oldArgIds = new Set(oldArgs.map(a => a.id));
  const oldArgByTitle = new Map();
  for (const a of oldArgs) {
    const key = normText(a.title);
    if (key && !oldArgByTitle.has(key)) oldArgByTitle.set(key, a);
  }
  const oldNeedIds = new Set();
  const oldNeedsByArg = new Map();
  for (const a of oldArgs) {
    const byDesc = new Map();
    for (const n of Array.isArray(a.evidenceNeeds) ? a.evidenceNeeds : []) {
      if (!n || !n.id) continue;
      oldNeedIds.add(n.id);
      const key = normText(n.description);
      if (key && !byDesc.has(key)) byDesc.set(key, n.id);
    }
    oldNeedsByArg.set(a.id, byDesc);
  }

  // 1) definitions
  const definitions = [];
  for (const raw of Array.isArray(parsed.definitions) ? parsed.definitions : []) {
    if (!isPlainObject(raw)) continue;
    const term = cleanText(raw.term, LIMITS.term);
    if (!term) continue;
    const definition = cleanText(raw.definition, LIMITS.definition);
    const note = cleanText(raw.note, LIMITS.note);
    definitions.push(note ? { term, definition, note } : { term, definition });
    if (definitions.length >= LIMITS.definitions) break;
  }

  // 2) criterion（兼容模型把 criterion 直接写成字符串的情况）；新增 defense / opponentCriterion
  let criterion = null;
  const rawCriterion = typeof parsed.criterion === 'string'
    ? { main: parsed.criterion, alternatives: [] }
    : parsed.criterion;
  if (isPlainObject(rawCriterion)) {
    const main = cleanText(rawCriterion.main, LIMITS.criterionMain);
    const defense = cleanText(rawCriterion.defense, LIMITS.criterionDefense);
    const opponentCriterion = cleanText(rawCriterion.opponentCriterion, LIMITS.criterionOpponent);
    const alternatives = [];
    for (const alt of Array.isArray(rawCriterion.alternatives) ? rawCriterion.alternatives : []) {
      const text = cleanText(alt, LIMITS.criterionAltItem);
      if (!text) continue;
      if (text === main || alternatives.includes(text)) continue;
      alternatives.push(text);
      if (alternatives.length >= LIMITS.criterionAlt) break;
    }
    if (main) {
      criterion = { main, alternatives, defense, opponentCriterion };
    } else if (alternatives.length > 0) {
      // 模型只给了备选判准：把第一条提升为主判准，避免有判准却显示缺失
      criterion = { main: alternatives.shift(), alternatives, defense, opponentCriterion };
    } else if (defense || opponentCriterion) {
      criterion = { main: '', alternatives: [], defense, opponentCriterion };
    }
  }

  // 3) battlefields
  const battlefields = [];
  for (const raw of Array.isArray(parsed.battlefields) ? parsed.battlefields : []) {
    if (!isPlainObject(raw)) continue;
    const name = cleanText(raw.name, LIMITS.battlefieldName);
    if (!name) continue;
    const note = cleanText(raw.note, LIMITS.battlefieldNote);
    const item = { name };
    if (note) item.note = note;
    if (ADVANTAGES.includes(raw.advantage)) item.advantage = raw.advantage;
    battlefields.push(item);
    if (battlefields.length >= LIMITS.battlefields) break;
  }

  // 4) arguments + evidenceNeeds + logicChain（保留旧 ID）
  const usedArgIds = new Set();
  const usedNeedIds = new Set();
  const usedOppIds = new Set();
  const usedCrossIds = new Set();

  const pickArgId = (rawId, title) => {
    const raw = asString(rawId).trim();
    if (isSafeId(raw) && oldArgIds.has(raw) && !usedArgIds.has(raw)) {
      usedArgIds.add(raw);
      return raw;
    }
    const old = oldArgByTitle.get(normText(title));
    if (old && !usedArgIds.has(old.id)) {
      usedArgIds.add(old.id);
      return old.id;
    }
    if (isSafeId(raw) && !usedArgIds.has(raw)) {
      usedArgIds.add(raw);
      return raw;
    }
    return uniqueId('arg', usedArgIds);
  };

  const pickNeedId = (rawId, argId, description) => {
    const raw = asString(rawId).trim();
    if (isSafeId(raw) && oldNeedIds.has(raw) && !usedNeedIds.has(raw)) {
      usedNeedIds.add(raw);
      return raw;
    }
    const byDesc = oldNeedsByArg.get(argId);
    const oldId = byDesc ? byDesc.get(normText(description)) : null;
    if (oldId && !usedNeedIds.has(oldId)) {
      usedNeedIds.add(oldId);
      return oldId;
    }
    if (isSafeId(raw) && !usedNeedIds.has(raw)) {
      usedNeedIds.add(raw);
      return raw;
    }
    return uniqueId('need', usedNeedIds);
  };

  const argumentsOut = [];
  for (const raw of Array.isArray(parsed.arguments) ? parsed.arguments : []) {
    if (!isPlainObject(raw)) continue;
    const title = cleanText(raw.title, LIMITS.argTitle);
    const claim = cleanText(raw.claim, LIMITS.argClaim);
    if (!title && !claim) continue;
    const finalTitle = title || truncate(claim, 40);
    const id = pickArgId(raw.id, finalTitle);
    const evidenceNeeds = [];
    for (const rn of Array.isArray(raw.evidenceNeeds) ? raw.evidenceNeeds : []) {
      const needRaw = isPlainObject(rn) ? rn : { description: rn };
      const description = cleanText(needRaw.description, LIMITS.needDescription);
      if (!description) continue;
      const needId = pickNeedId(needRaw.id, id, description);
      const type = MATERIAL_TYPES.includes(needRaw.type) ? needRaw.type : '其他';
      evidenceNeeds.push({ id: needId, description, type });
      if (evidenceNeeds.length >= LIMITS.needsPerArgument) break;
    }
    const priority = ARG_PRIORITIES.includes(raw.priority) ? raw.priority : 'support';
    const rawLc = isPlainObject(raw.logicChain) ? raw.logicChain : {};
    const logicChain = {
      sufficiency: cleanText(rawLc.sufficiency, LIMITS.logicChainItem),
      necessity: cleanText(rawLc.necessity, LIMITS.logicChainItem),
      clarity: cleanText(rawLc.clarity, LIMITS.logicChainItem),
    };
    argumentsOut.push({
      id,
      title: finalTitle,
      claim,
      mechanism: cleanText(raw.mechanism, LIMITS.argMechanism),
      logicChain,
      evidenceNeeds,
      priority,
    });
    if (argumentsOut.length >= LIMITS.arguments) break;
  }
  if (argumentsOut.length === 0) {
    throw new PrepError(502, '模型没有返回有效的论点（arguments 为空），请重试');
  }

  // 5) opposingArguments（新增 counterData）
  const opposingOut = [];
  for (const raw of Array.isArray(parsed.opposingArguments) ? parsed.opposingArguments : []) {
    if (!isPlainObject(raw)) continue;
    const evidence = cleanText(raw.evidence, LIMITS.opposingEvidence);
    const title = cleanText(raw.title, LIMITS.opposingTitle) || truncate(evidence, 40);
    if (!title) continue;
    const rawId = asString(raw.id).trim();
    let id;
    if (isSafeId(rawId) && !usedOppIds.has(rawId)) {
      id = rawId;
      usedOppIds.add(id);
    } else {
      id = uniqueId('opp', usedOppIds);
    }
    opposingOut.push({
      id,
      title,
      evidence,
      counterData: cleanText(raw.counterData, LIMITS.counterData),
      response: cleanText(raw.response, LIMITS.opposingResponse),
      priority: OPP_PRIORITIES.includes(raw.priority) ? raw.priority : 'should',
    });
    if (opposingOut.length >= LIMITS.opposing) break;
  }

  // 6) crossExamination（新增 stage / anchor / pullBack / target）
  const crossOut = [];
  for (const raw of Array.isArray(parsed.crossExamination) ? parsed.crossExamination : []) {
    if (!isPlainObject(raw)) continue;
    const question = cleanText(raw.question, LIMITS.crossQuestion);
    if (!question) continue;
    const rawId = asString(raw.id).trim();
    let id;
    if (isSafeId(rawId) && !usedCrossIds.has(rawId)) {
      id = rawId;
      usedCrossIds.add(id);
    } else {
      id = uniqueId('cx', usedCrossIds);
    }
    const stage = normalizeCrossStage(raw.stage);
    crossOut.push({
      id,
      stage: CROSS_STAGES.includes(stage) ? stage : '',
      question,
      anchor: cleanText(raw.anchor, LIMITS.crossAnchor),
      expectedAnswer: cleanText(raw.expectedAnswer, LIMITS.crossExpected),
      followUp: cleanText(raw.followUp, LIMITS.crossFollowUp),
      pullBack: cleanText(raw.pullBack, LIMITS.crossPullBack),
      target: cleanText(raw.target, LIMITS.crossTarget),
    });
    if (crossOut.length >= LIMITS.cross) break;
  }

  // 7) redLines / concessions / positionPlan / mootPlan（新增数组，保留旧 id）
  const oldRedLines = Array.isArray(existing.redLines) ? existing.redLines : [];
  const usedRedIds = new Set();
  const redLines = [];
  for (const raw of Array.isArray(parsed.redLines) ? parsed.redLines : []) {
    if (!isPlainObject(raw)) continue;
    const statement = cleanText(raw.statement, LIMITS.redLineStatement);
    if (!statement) continue;
    const id = pickListId(raw.id, oldRedLines, usedRedIds, 'red', o => (o && o.statement) || '', statement);
    redLines.push({
      id,
      statement,
      why: cleanText(raw.why, LIMITS.redLineWhy),
      pushBack: cleanText(raw.pushBack, LIMITS.redLinePushBack),
    });
    if (redLines.length >= LIMITS.redLines) break;
  }

  const oldConcessions = Array.isArray(existing.concessions) ? existing.concessions : [];
  const usedConIds = new Set();
  const concessions = [];
  for (const raw of Array.isArray(parsed.concessions) ? parsed.concessions : []) {
    if (!isPlainObject(raw)) continue;
    const item = cleanText(raw.item, LIMITS.concessionItem);
    if (!item) continue;
    const id = pickListId(raw.id, oldConcessions, usedConIds, 'con', o => (o && o.item) || '', item);
    concessions.push({
      id,
      item,
      exchangeFor: cleanText(raw.exchangeFor, LIMITS.concessionExchangeFor),
      script: cleanText(raw.script, LIMITS.concessionScript),
    });
    if (concessions.length >= LIMITS.concessions) break;
  }

  const oldPositions = Array.isArray(existing.positionPlan) ? existing.positionPlan : [];
  const usedPosIds = new Set();
  const seenPositions = new Set();
  const positionPlan = [];
  for (const raw of Array.isArray(parsed.positionPlan) ? parsed.positionPlan : []) {
    if (!isPlainObject(raw)) continue;
    const position = normalizePosition(raw.position);
    if (!position || seenPositions.has(position)) continue;
    seenPositions.add(position);
    const id = pickListId(raw.id, oldPositions, usedPosIds, 'pos', o => normalPos(o && o.position), position);
    positionPlan.push({
      id,
      position,
      focus: cleanText(raw.focus, LIMITS.positionFocus),
      actions: cleanStringList(raw.actions, LIMITS.positionActions, LIMITS.positionActionLen),
      pitfalls: cleanStringList(raw.pitfalls, LIMITS.positionPitfalls, LIMITS.positionPitfallLen),
    });
    if (positionPlan.length >= LIMITS.positionPlan) break;
  }

  const usedMootIds = new Set();
  const mootPlan = normalizeMootPlan(parsed.mootPlan, existing.mootPlan, usedMootIds);

  // 8) 已有检索建议同步：只保留仍存在的论点，更新标题与失效的 needId
  const argMap = new Map(argumentsOut.map(a => [a.id, a]));
  const syncedSuggestions = (Array.isArray(existing.evidenceSuggestions) ? existing.evidenceSuggestions : [])
    .filter(s => s && argMap.has(s.argumentId))
    .map(s => {
      const arg = argMap.get(s.argumentId);
      const needId = s.needId && arg.evidenceNeeds.some(n => n.id === s.needId) ? s.needId : null;
      return { ...s, argumentTitle: arg.title, needId };
    });

  return {
    definitions,
    criterion,
    battlefields,
    arguments: argumentsOut,
    opposingArguments: opposingOut,
    crossExamination: crossOut,
    redLines,
    concessions,
    positionPlan,
    mootPlan,
    evidenceSuggestions: syncedSuggestions,
    suggestionsGeneratedAt: syncedSuggestions.length > 0 ? existing.suggestionsGeneratedAt || null : null,
  };
}

function normalPos(position) {
  return normalizePosition(position);
}

/**
 * 规范化 evidence-suggestions 模型输出（docs/calibration-spec.md §4.3）。
 * - argumentId/needId 必须能对应到当前提纲，否则跳过该条；
 * - 相同 (argumentId, needId) 去重；保留旧建议的 id/status/materialIds/createdAt（按 argumentId+needId 匹配）；
 * - queries 保留 kind（缺省/非法→support），上限 6 条；至少 1 条非空；无有效建议视为模型失败（502）。
 * @returns {{suggestions:Array, suggestionsGeneratedAt:string}}
 */
function normalizeEvidenceOutput(parsed, rawRoom) {
  if (!isPlainObject(parsed)) {
    throw new PrepError(502, '模型返回的检索建议格式不合法，请重试');
  }
  // 兼容模型把数组命名为 evidenceSuggestions 的情况；契约要求的输出字段仍是 suggestions
  const rawSuggestions = Array.isArray(parsed.suggestions)
    ? parsed.suggestions
    : Array.isArray(parsed.evidenceSuggestions)
      ? parsed.evidenceSuggestions
      : null;
  if (!rawSuggestions) {
    throw new PrepError(502, '模型返回的检索建议格式不合法，请重试');
  }
  const room = serializeRoom(rawRoom);
  const dossier = room.dossier || {};
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const argById = new Map(args.map(a => [a.id, a]));
  const argByTitle = new Map();
  for (const a of args) {
    const key = normText(a.title);
    if (key && !argByTitle.has(key)) argByTitle.set(key, a);
  }
  const oldSuggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  const existingMaterialIds = new Set((room.materials || []).map(m => m.id));
  // reservedIds：旧建议 id + 本次新生成的 id，避免新建议与尚未处理的旧建议撞 id
  const reservedIds = new Set(oldSuggestions.map(s => s.id).filter(Boolean));
  const usedOutIds = new Set();
  const usedKeys = new Set();
  const out = [];
  const now = nowIso();

  for (const raw of rawSuggestions) {
    if (!isPlainObject(raw)) continue;
    const rawArgId = asString(raw.argumentId).trim();
    let arg = argById.get(rawArgId) || null;
    if (!arg && raw.argumentTitle) arg = argByTitle.get(normText(raw.argumentTitle)) || null;
    if (!arg) continue;

    // 证据需求映射：needId 优先；找不到时按描述匹配；仍找不到则置 null
    let need = null;
    const rawNeedId = asString(raw.needId).trim();
    if (rawNeedId) need = arg.evidenceNeeds.find(n => n.id === rawNeedId) || null;
    if (!need && raw.needDescription) {
      const key = normText(raw.needDescription);
      need = arg.evidenceNeeds.find(n => normText(n.description) === key) || null;
    }
    const needId = need ? need.id : null;
    let needDescription = cleanText(raw.needDescription, LIMITS.needDescription);
    if (!needDescription && need) needDescription = need.description;
    if (!needDescription) needDescription = `与论点「${truncate(arg.title, 40)}」相关的证据`;
    if (needDescription.length > LIMITS.needDescription) needDescription = truncate(needDescription, LIMITS.needDescription);

    // queries：保留 kind（support/counter/verify，缺省/非法→support），上限 6 条
    const queries = [];
    const seenQueries = new Set();
    const rawQueries = Array.isArray(raw.queries) ? raw.queries : [];
    for (const q of rawQueries) {
      const qObj = isPlainObject(q) ? q : { query: q, purpose: '' };
      const query = cleanText(qObj.query, LIMITS.suggestionQuery);
      if (!query || seenQueries.has(query)) continue;
      seenQueries.add(query);
      const kind = QUERY_KINDS.includes(qObj.kind) ? qObj.kind : 'support';
      queries.push({ query, purpose: cleanText(qObj.purpose, LIMITS.suggestionPurpose), kind });
      if (queries.length >= LIMITS.queriesPerSuggestion) break;
    }
    if (queries.length === 0) continue;

    const dedupeKey = `${arg.id}::${needId || 'null'}::${needId ? '' : normText(needDescription)}`;
    if (usedKeys.has(dedupeKey)) continue;
    usedKeys.add(dedupeKey);

    // 保留旧建议的 id / 状态 / 已关联材料（同 argumentId + needId 或同描述）
    let old = null;
    if (needId) {
      old = oldSuggestions.find(s => s && s.argumentId === arg.id && s.needId === needId) || null;
    } else {
      old = oldSuggestions.find(
        s => s && s.argumentId === arg.id && !s.needId && normText(s.needDescription) === normText(needDescription),
      ) || oldSuggestions.find(s => s && s.argumentId === arg.id && !s.needId) || null;
    }
    let id = '';
    if (old && old.id && !usedOutIds.has(old.id)) {
      id = old.id;
      usedOutIds.add(id);
    } else {
      id = uniqueId('sug', reservedIds);
      usedOutIds.add(id);
    }
    const reusedOld = !!(old && old.id === id);

    const materialIds = reusedOld && Array.isArray(old.materialIds)
      ? old.materialIds.filter(mid => existingMaterialIds.has(mid))
      : [];
    const status = reusedOld
      ? (old.status === 'searched' ? 'searched' : materialIds.length > 0 ? 'searched' : 'suggested')
      : 'suggested';
    const createdAt = reusedOld && old.createdAt ? old.createdAt : now;

    const sourcePriority = [];
    for (const item of Array.isArray(raw.sourcePriority) ? raw.sourcePriority : []) {
      const text = cleanText(item, LIMITS.sourcePriorityItem);
      if (!text || sourcePriority.includes(text)) continue;
      sourcePriority.push(text);
      if (sourcePriority.length >= LIMITS.sourcePriority) break;
    }

    out.push({
      id,
      argumentId: arg.id,
      argumentTitle: arg.title,
      needId,
      needDescription,
      queries,
      sourcePriority: sourcePriority.length ? sourcePriority : [...DEFAULT_SOURCE_PRIORITY],
      counterSearch: cleanText(raw.counterSearch, LIMITS.suggestionCounter)
        || '尝试用「反驳 + 论点关键词」「相反数据/反例」等检索词寻找对方可能引用的证据，提前准备回应。',
      verificationTips: cleanText(raw.verificationTips, LIMITS.suggestionTips)
        || '核对原始出处、发布时间与统计口径（时间、地域、样本、指标定义），优先引用一手来源；数据须亲自核实。',
      status,
      materialIds,
      createdAt,
    });
    if (out.length >= LIMITS.suggestions) break;
  }

  if (out.length === 0) {
    throw new PrepError(502, '模型没有返回有效的检索建议（需对应已有论点与证据需求），请重试');
  }
  return { suggestions: out, suggestionsGeneratedAt: now };
}

module.exports = {
  OUTLINE_SYSTEM,
  EVIDENCE_SYSTEM,
  QUERY_KINDS,
  QUERY_KIND_LABEL,
  buildOutlineMessages,
  buildEvidenceMessages,
  normalizeOutlineOutput,
  normalizeEvidenceOutput,
  DEFAULT_SOURCE_PRIORITY,
};
