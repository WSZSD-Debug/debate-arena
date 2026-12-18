/**
 * 智能引导 buildGuide：完全确定性、不调用模型。
 *
 * 评分口径（与 docs/dev-contract.md 2.3 一致，权重固定）：
 * - setup（0.15）：topic 非空 30；side 合法 20；format 合法 15；debateType 明确（非 auto）15；成员 ≥2 20。
 * - framework（0.30）：criterion.main 非空 25；arguments ≥2 得 30（1 个 15）；有 mechanism 的论点占比 × 25；
 *   evidenceNeeds 总数 ≥2 得 20。
 * - research（0.30）：材料数 0→0、1–2→15、3–5→25、≥6→35；已核实占比 × 15（有材料时）；
 *   证据需求覆盖比例 × 30；已检索建议比例 × 20。
 * - clash（0.25）：opposingArguments ≥2 得 40（1 个 20）；有 response 的占比 × 30；crossExamination ≥3 得 30。
 *
 * readiness = round(0.15*setup + 0.30*framework + 0.30*research + 0.25*clash)，0–100 整数；
 * 其中加权使用的是各维度四舍五入到 1 位小数后的展示分（与 dimensions[].score 完全一致，便于前端/测试核对）；
 * level：<30 起步、<60 成形、<80 扎实、≥80 可上场。
 * 维度分保留 1 位小数（占比类会产生小数）。
 *
 * researchPlan：按「价值辩 / 政策辩」给出不同拆题与证据路线；debateType='auto' 时按辩题关键词推断，
 * 并在第一阶段说明推断依据（不改写房间字段）。来源优先级统一为：
 * 官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论。
 */
const {
  SIDES,
  SIDE_LABEL,
  SIDE_DESC,
  FORMATS,
  DEBATE_TYPE_LABEL,
  ARG_PRIORITY_LABEL,
  round1,
  clamp,
  asString,
} = require('./constants');
const { serializeRoom } = require('./serialize');

const GUIDE_WEIGHTS = { setup: 0.15, framework: 0.30, research: 0.30, clash: 0.25 };
const SOURCE_PRIORITY = ['官方统计', '权威机构报告', '学术论文', '主流媒体', '名人言论'];

/** 政策辩的常见关键词（仅用于 debateType='auto' 时的 researchPlan 推断） */
const POLICY_HINT = /应当|应该|应否|是否应|该不该|政府|国家|立法|法律|政策|制度|征收|征税|禁止|放开|推广|设立|建立|实施|改革|补贴|监管|医保|医疗|教育|住房|养老|延迟退休|环保|碳排放|碳中和|乡村振兴|城市化|关税|贸易|移民|基建|财政|税收|预算|拨款|许可|准入/;

const FORMAT_TIPS = {
  华辩: '华辩赛制：把质询与自由辩论的问题写进提纲，每个论点准备一句 30 秒内能讲清的立论表述。',
  新国辩: '新国辩赛制：注意申论与质询的衔接，质询问题要能逼出对方明确立场与证据口径。',
  奥瑞冈: '奥瑞冈赛制：严格按需根解损组织证据，交叉质询侧重暴露对方方案的成本与可行性。',
  其他: '按实际赛制调整：先确认各环节时长与质询规则，再把证据需求分配到具体辩位。',
};

function shortText(value, max = 40) {
  const s = asString(value).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function sideTip(room) {
  if (room.side === 'both') return '双持方：分别为正反两方各准备一套立论与证据，注意同一份资料在双方可能被不同解读。';
  if (room.side === 'negative') return '反方：先找到正方立论的隐含前提，再准备替代方案/价值排序与反例。';
  return '正方：先立起我方判准与论点，再准备对反方常见攻击的防守。';
}

function formatTip(room) {
  return FORMAT_TIPS[room.format] || FORMAT_TIPS['其他'];
}

function inferDebateType(topic) {
  return POLICY_HINT.test(asString(topic)) ? 'policy' : 'value';
}

/** 生成 5 个阶段的资料收集路线图；价值辩侧重判准/机制/案例，政策辩侧重需根解损 */
function buildResearchPlan(room, effectiveType, inferred) {
  const topic = asString(room.topic).trim() || '本辩题';
  const typeLabel = effectiveType === 'policy' ? '政策辩' : '价值辩';
  const otherLabel = effectiveType === 'policy' ? '价值辩' : '政策辩';
  const autoNote = inferred
    ? `先判定辩题类型：当前按「${typeLabel}」准备（由辩题关键词自动推断，可在房间设置中改为明确类型）；若判定为${otherLabel}，请改用${effectiveType === 'policy' ? '判准—论点—机制' : '需根解损'}框架。`
    : null;
  const sTip = sideTip(room);
  const fTip = formatTip(room);

  if (effectiveType === 'policy') {
    return [
      {
        phase: '①',
        title: '拆题：需根解损（现状—根属—方案—损益）',
        tasks: [
          ...(autoNote ? [autoNote] : []),
          `界定现状：明确「${topic}」涉及的政策/制度现状——由谁主管、覆盖谁、规模与趋势如何。`,
          '需求性（需）：现状问题是否真实存在、有多严重？用可核实的指标描述问题，而不是只讲个案。',
          '根属性（根）：问题的根源是制度性/结构性的吗？为什么现有做法解决不了？',
          '解决力（解）：主张的政策/方案具体做什么、由谁执行、如何落地、成本与可行性如何？',
          '损益（损）：方案收益与代价分别是什么？与现状、替代方案比较谁更优？',
          '把「需根解损」每一环拆成证据需求清单（只写需要什么证据，不写具体数字）。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告'],
        tips: [
          '政策辩的胜负常在「根属性」与「损益比较」：对方若证明问题不根属或方案成本过高，需提前准备回应。',
          sTip,
          fTip,
        ],
      },
      {
        phase: '②',
        title: '按来源优先级检索数据与政策原文',
        tasks: [
          '优先找官方统计与政策原文：国家/地方统计局、部委公报、政府工作报告、法律法规与实施细则。',
          '再找权威机构报告（行业协会、智库、国际组织）与学术论文，用「指标 + 年份 + 地区 + 机构」组合检索。',
          '为「需求性」与「损益」各准备至少 2 个独立来源，记录统计口径（时间、地域、样本、指标定义）。',
          '把政策原文、数据摘录与链接写入「共享资料」，标注类型、口径和关联的「需根解损」环节。',
        ],
        sourcePriority: SOURCE_PRIORITY,
        tips: [
          '来源优先级：官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论；政策条款以官方原文为准。',
          '注意区分「存量」与「增量」、「总量」与「人均」、「短期」与「长期」口径，避免被对方抓数据误用。',
        ],
      },
      {
        phase: '③',
        title: '类型专项：现状数据、方案可行性与比较案例',
        tasks: [
          '为「现状问题」找 2–3 个权威指标与趋势数据，说明问题不是个别现象。',
          '为「方案」找可类比的落地案例（其他地区/国家/试点）与实施成本、执行主体信息，证明方案可行。',
          '找 1–2 份对方案效果的独立评估或反对意见，准备「成本/副作用/执行风险」的回应。',
          '比较现状、方案与替代方案（如对方方案/市场自发调节）的损益，明确我方比较标准。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告', '学术论文'],
        tips: [
          '案例只能说明「可能可行」，要配合机制与制度条件说明「为什么在这里也可行」。',
          '引用国外/外地经验时，先核对制度背景与统计口径是否可比。',
        ],
      },
      {
        phase: '④',
        title: '攻防与反面检索',
        tasks: [
          '预判对方 2–3 个核心攻击：问题不严重/不根属、方案不可行、成本过高、有更优替代方案，并准备回应。',
          '用「政策名称 + 失败/成本/争议/副作用」「反对 + 关键词」做反面检索，找对方最可能引用的证据。',
          '设计 3–5 个质询问题：追问对方现状数据的口径、根属论证、方案成本与执行主体，并写出预期回答与追问。',
          '为每个预判标注 must / should / can-concede，明确哪些必须守住、哪些可以让步换取战场。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告', '主流媒体'],
        tips: [
          '质询优先攻击对方「根属性」与「成本/可行性」两处，通常最能动摇政策辩立论。',
          fTip,
        ],
      },
      {
        phase: '⑤',
        title: '交叉核实、共享与验证',
        tasks: [
          '逐条核实资料：政策条款核对官方原文与生效时间，数据核对发布机构、口径与更新时间。',
          '把每条资料关联到具体论点/证据需求，确保「需根解损」每一环都有可追溯来源。',
          '按「需根解损」与辩位分工：谁负责现状与根属、谁负责方案与损益、谁主问质询。',
          '用「培训验证」对一场实战辩论生成报告，检查证据覆盖、备赛资料引用占比、引用有效率与攻防命中率，再回补缺口。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告', '学术论文'],
        tips: [
          '政策原文与数据务必保存链接和发布时间，过期政策要说明是否仍有效。',
          '验证报告只是备赛→实战的自动体检，建议再结合教练/评委的人工 rubric 复盘。',
        ],
      },
    ];
  }

  return [
    {
      phase: '①',
      title: '拆题：定义、判准与价值冲突',
      tasks: [
        ...(autoNote ? [autoNote] : []),
        `界定辩题关键词：列出「${topic}」中的 2–4 个核心概念，写出定义、判断边界与可能被偷换的地方。`,
        '确定主判准：这场比赛的胜负标准是什么（如社会总福利、个人权利、长期影响、程序公正）？再准备 1–2 个备选/防守判准。',
        '把双方主张还原为价值排序的冲突：我方优先保护什么、对方优先保护什么，找出真正需要比较的战场。',
        '为每个论点写出「主张 → 机制 → 证据需求」，先用一句话说清「为什么 A 会导致 B」，再决定要找什么证据。',
      ],
      sourcePriority: ['学术论文', '权威机构报告', '主流媒体'],
      tips: [
        '价值辩不是堆数据，先讲清判准与机制；数据用来证明机制/后果真实存在。',
        sTip,
        fTip,
      ],
    },
    {
      phase: '②',
      title: '按来源优先级检索证据',
      tasks: [
        '把证据需求逐条列出，按「官方统计 → 权威机构报告 → 学术论文 → 主流媒体 → 名人言论」的顺序找来源。',
        '检索词要带年份、地域、对象与指标词，例如「〈指标〉 2024–2025 统计公报 / 年度报告」。',
        '同一事实至少找 2 个独立来源交叉核实；优先引用一手来源，记录发布时间与统计口径。',
        '把摘录、链接、口径写进「共享资料」，标注类型与关联论点/证据需求。',
      ],
      sourcePriority: SOURCE_PRIORITY,
      tips: [
        '来源优先级：官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论；名人言论只作观点佐证，不当作事实数据。',
        '找不到原始出处的内容不进入共享资料；无法核实的标注「待核实」并在场上谨慎使用。',
      ],
    },
    {
      phase: '③',
      title: '类型专项：机制、案例与权威言论',
      tasks: [
        '为每个核心论点准备 1–2 个真实案例或权威论述，说明机制在现实中如何发生。',
        '收集 2–3 句与判准相关的权威言论/学理依据，用来支撑我方的价值排序。',
        '准备对方价值排序可能引用的权威或案例，并想好「承认—切割—反例」的回应。',
      ],
      sourcePriority: ['学术论文', '权威机构报告', '主流媒体'],
      tips: [
        '案例要能说清「谁、何时、何地、发生了什么、说明了什么」，不要只报结论。',
        '引用权威前先核对原话与语境，避免被对方指出断章取义。',
      ],
    },
    {
      phase: '④',
      title: '攻防与反面检索',
      tasks: [
        '预判对方 2–3 个核心论点（可按「对方论点 + 常见反驳」为检索词做反面检索）。',
        '为每个预判准备回应：承认部分/切割判准/反例/数据反驳，并标注 must / should / can-concede。',
        '设计 3–5 个质询问题，每个问题指向对方论点的隐含前提、证据口径或价值排序矛盾，并写出预期回答与追问。',
        '检查我方论点是否有被对方证据证伪的风险；风险高的降级为 reserve 或补强证据。',
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文', '主流媒体'],
      tips: [
        '反面检索：用「反对/质疑/失败案例/成本」等词找对方最可能引用的证据，提前准备回应。',
        fTip,
      ],
    },
    {
      phase: '⑤',
      title: '交叉核实、共享与验证',
      tasks: [
        '逐条核实共享资料：核对原始出处、时间、口径，确认后标记「已核实」，并填写可信度。',
        '把资料关联到具体论点/证据需求，确保每条证据需求都有对应材料（覆盖状态在提纲中可见）。',
        '按论点分工到人：谁负责哪条证据需求、谁主问质询、谁做结辩收束。',
        '用「培训验证」对一场实战辩论生成报告，检查证据覆盖、备赛资料引用占比、引用有效率与攻防命中率，再回补缺口。',
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文'],
      tips: [
        '资料结论要能一句话说清「用来证明什么」，避免收集一堆用不上的材料。',
        '验证报告只是备赛→实战的自动体检，建议再结合教练/评委的人工 rubric 复盘。',
      ],
    },
  ];
}

function buildGuide(rawRoom) {
  const room = serializeRoom(rawRoom);
  const members = room.members || [];
  const materials = room.materials || [];
  const dossier = room.dossier || {};
  const stats = room.stats;
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const opposing = Array.isArray(dossier.opposingArguments) ? dossier.opposingArguments : [];
  const cross = Array.isArray(dossier.crossExamination) ? dossier.crossExamination : [];
  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];

  const criterion = dossier.criterion && typeof dossier.criterion === 'object' ? dossier.criterion : null;
  const criterionMain = criterion ? asString(criterion.main).trim() : '';
  const needs = args.flatMap(a => (Array.isArray(a.evidenceNeeds) ? a.evidenceNeeds : []));
  const needCount = stats.needCount;
  const coveredNeedCount = stats.coveredNeedCount;
  const uncoveredNeeds = needs.filter(n => !n.covered);
  const uncoveredCount = uncoveredNeeds.length;
  const searchedSuggestionCount = stats.searchedSuggestionCount;
  const materialCount = stats.materialCount;
  const verifiedCount = stats.verifiedCount;
  const withMechanism = args.filter(a => asString(a.mechanism).trim()).length;
  const withResponse = opposing.filter(o => asString(o.response).trim()).length;

  // ---------- 四个维度 ----------
  const sideSet = SIDES.includes(room.side);
  const formatSet = FORMATS.includes(room.format);
  const typeSet = ['value', 'policy'].includes(room.debateType);

  const setupScore = round1(
    (asString(room.topic).trim() ? 30 : 0)
    + (sideSet ? 20 : 0)
    + (formatSet ? 15 : 0)
    + (typeSet ? 15 : 0)
    + (members.length >= 2 ? 20 : 0),
  );

  const frameworkScore = round1(
    (criterionMain ? 25 : 0)
    + (args.length >= 2 ? 30 : args.length === 1 ? 15 : 0)
    + (args.length > 0 ? (withMechanism / args.length) * 25 : 0)
    + (needCount >= 2 ? 20 : 0),
  );

  const materialScore = materialCount === 0 ? 0 : materialCount <= 2 ? 15 : materialCount <= 5 ? 25 : 35;
  const verifiedRatio = materialCount > 0 ? verifiedCount / materialCount : 0;
  const needCoverageRatio = needCount > 0 ? coveredNeedCount / needCount : 0;
  const searchedRatio = suggestions.length > 0 ? searchedSuggestionCount / suggestions.length : 0;
  const researchScore = round1(
    materialScore + verifiedRatio * 15 + needCoverageRatio * 30 + searchedRatio * 20,
  );

  const clashScore = round1(
    (opposing.length >= 2 ? 40 : opposing.length === 1 ? 20 : 0)
    + (opposing.length > 0 ? (withResponse / opposing.length) * 30 : 0)
    + (cross.length >= 3 ? 30 : 0),
  );

  const readiness = clamp(
    Math.round(
      GUIDE_WEIGHTS.setup * setupScore
      + GUIDE_WEIGHTS.framework * frameworkScore
      + GUIDE_WEIGHTS.research * researchScore
      + GUIDE_WEIGHTS.clash * clashScore,
    ),
    0,
    100,
  );
  const level = readiness >= 80 ? '可上场' : readiness >= 60 ? '扎实' : readiness >= 30 ? '成形' : '起步';

  // ---------- 维度提示（针对缺失项） ----------
  const setupMissing = [];
  if (!asString(room.topic).trim()) setupMissing.push('尚未填写辩题');
  if (!typeSet) setupMissing.push('辩题类型还是「自动」，明确价值辩/政策辩后提纲与资料路线会更有针对性');
  if (!sideSet) setupMissing.push('持方未设置');
  if (!formatSet) setupMissing.push('赛制未设置');
  if (members.length < 2) setupMissing.push('目前只有 1 位成员，邀请队友加入可分工检索与交叉质询');
  const setupHint = setupMissing.length ? `待补：${setupMissing.join('；')}。` : '辩题、持方、赛制、辩题类型与成员均已就绪。';

  const frameworkMissing = [];
  if (!criterionMain) frameworkMissing.push('缺主判准');
  if (args.length === 0) frameworkMissing.push('还没有论点');
  else if (args.length === 1) frameworkMissing.push('论点只有 1 个，建议至少 2 个（core + support）');
  if (args.length > 0 && withMechanism < args.length) frameworkMissing.push(`${args.length - withMechanism} 个论点缺机制说明`);
  if (needCount < 2) frameworkMissing.push(`证据需求不足 2 条（当前 ${needCount} 条）`);
  const frameworkHint = frameworkMissing.length
    ? `待补：${frameworkMissing.join('；')}。`
    : '判准、论点树、机制与证据需求均已成形。';

  const researchMissing = [];
  if (materialCount === 0) researchMissing.push('还没有共享资料');
  if (materialCount > 0 && verifiedCount < materialCount) researchMissing.push(`${materialCount - verifiedCount} 条资料未核实`);
  if (needCount === 0) researchMissing.push('尚未拆解证据需求');
  else if (uncoveredCount > 0) researchMissing.push(`${uncoveredCount} 项证据需求未覆盖`);
  if (suggestions.length === 0) researchMissing.push('尚未生成证据检索建议');
  else if (searchedSuggestionCount < suggestions.length) researchMissing.push(`${suggestions.length - searchedSuggestionCount} 条检索建议未执行`);
  const researchHint = researchMissing.length
    ? `待补：${researchMissing.join('；')}。`
    : '证据需求已全部覆盖，检索建议均已执行，资料已核实。';

  const clashMissing = [];
  if (opposing.length === 0) clashMissing.push('尚未预判对方论点');
  else if (opposing.length === 1) clashMissing.push('预判对方论点只有 1 个，建议至少 2 个');
  if (opposing.length > 0 && withResponse < opposing.length) clashMissing.push(`${opposing.length - withResponse} 个预判论点缺回应`);
  if (cross.length < 3) clashMissing.push(`质询问题不足 3 个（当前 ${cross.length} 个）`);
  const clashHint = clashMissing.length
    ? `待补：${clashMissing.join('；')}。`
    : '攻防预判（含回应）与质询问题均已准备好。';

  // ---------- 步骤清单 ----------
  const steps = [
    {
      id: 'setup',
      title: '明确辩题、持方与团队',
      description: '确认辩题、持方、赛制与辩题类型（价值辩/政策辩），并邀请队友加入房间。',
      status: !asString(room.topic).trim() || !sideSet || !formatSet ? 'todo' : typeSet && members.length >= 2 ? 'done' : 'doing',
      action: { tab: 'guide', label: '完善设定' },
    },
    {
      id: 'outline',
      title: '搭建论点提纲',
      description: '确定主判准，搭出论点树，写清每个论点的「主张—机制—证据需求」，并预设对方论点与质询。',
      status: args.length >= 2 && criterionMain ? 'done' : args.length >= 1 || criterionMain ? 'doing' : 'todo',
      action: { tab: 'outline', label: args.length ? '打磨提纲' : '生成提纲' },
    },
    {
      id: 'suggestions',
      title: '生成证据检索建议',
      description: '把每个论点与证据需求转成具体检索词、来源优先级、反面检索与核验提示。',
      status: suggestions.length > 0 ? 'done' : args.length > 0 ? 'doing' : 'todo',
      action: { tab: 'evidence', label: suggestions.length ? '查看检索建议' : '生成检索建议' },
    },
    {
      id: 'research',
      title: '按需求检索并覆盖证据缺口',
      description: '按检索建议或手动添加共享资料，并把资料关联到具体论点/证据需求，直到缺口清零。',
      status: needCount > 0 && coveredNeedCount === needCount
        ? 'done'
        : materialCount > 0 || searchedSuggestionCount > 0 || coveredNeedCount > 0 ? 'doing' : 'todo',
      action: {
        tab: suggestions.length > 0 && searchedSuggestionCount < suggestions.length ? 'evidence' : 'materials',
        label: '去补充资料',
      },
    },
    {
      id: 'clash',
      title: '准备攻防与质询',
      description: '预判对方至少 2 个核心论点并给出回应，设计至少 3 个质询问题（问题 → 预期回答 → 追问）。',
      status: opposing.length >= 2 && withResponse === opposing.length && cross.length >= 3
        ? 'done'
        : opposing.length > 0 || cross.length > 0 ? 'doing' : 'todo',
      action: { tab: 'outline', label: '补充攻防与质询' },
    },
    {
      id: 'share',
      title: '共享与核实资料',
      description: '把证据沉淀到共享资料，标注来源与口径并逐条核实，方便队友复用和上场引用。',
      status: materialCount >= 3 ? 'done' : materialCount >= 1 ? 'doing' : 'todo',
      action: { tab: 'materials', label: materialCount ? '管理共享资料' : '添加共享资料' },
    },
    {
      id: 'validate',
      title: '用实战辩论做培训验证',
      description: '把一场竞技场辩论传入验证，检查论点覆盖、备赛资料引用占比、引用有效率与攻防命中率，形成备赛→实战闭环。',
      status: room.validationReports.length > 0 ? 'done' : 'todo',
      action: { tab: 'validation', label: room.validationReports.length ? '查看验证报告' : '生成验证报告' },
    },
  ];

  // ---------- 下一步动作（按优先级排序，最多 4 条） ----------
  const actions = [];
  const pushAction = (id, title, detail, tab, label) => {
    if (!actions.some(a => a.id === id)) actions.push({ id, title, detail, tab, label });
  };
  if (args.length === 0) {
    pushAction(
      'generate-outline',
      '生成论点提纲',
      '先让 AI 按价值辩/政策辩框架生成判准、论点树、机制、证据需求与攻防，再逐条人工打磨。',
      'outline',
      '去生成提纲',
    );
  }
  if (args.length > 0 && !criterionMain) {
    pushAction(
      'set-criterion',
      '明确主判准',
      '写清「这场比赛比什么才算我方赢」，论点与证据才有统一的比较标准。',
      'outline',
      '去补充判准',
    );
  }
  if (args.length > 0 && needCount === 0) {
    pushAction(
      'define-needs',
      '拆解证据需求',
      '把每个论点拆成「需要什么证据」（类型/口径/方向），检索建议与覆盖统计都依赖它。',
      'outline',
      '去拆解证据',
    );
  }
  if (args.length > 0 && suggestions.length === 0) {
    pushAction(
      'generate-suggestions',
      '生成证据检索建议',
      '把论点与证据需求转成具体检索词、来源优先级、反面检索和核验提示。',
      'evidence',
      '去生成检索建议',
    );
  }
  const pendingSuggestions = suggestions.length - searchedSuggestionCount;
  if (pendingSuggestions > 0) {
    pushAction(
      'run-suggestions',
      `执行 ${pendingSuggestions} 条待检索建议`,
      '在证据检索页对建议逐条「一键检索」，或按检索词手动补充共享资料。',
      'evidence',
      '去检索',
    );
  }
  if (uncoveredCount > 0) {
    const names = uncoveredNeeds.slice(0, 2).map(n => `「${shortText(n.description, 24)}」`).join('、');
    pushAction(
      'cover-needs',
      `补齐 ${uncoveredCount} 项证据缺口`,
      `未覆盖的证据需求：${names}${uncoveredCount > 2 ? ' 等' : ''}。优先找官方统计/权威报告，添加后关联对应证据需求。`,
      suggestions.length > 0 ? 'evidence' : 'materials',
      '去补证据',
    );
  }
  if (members.length < 2) {
    pushAction(
      'invite',
      '邀请队友加入',
      `把房间码 ${room.code} 分享给队友，邀请他们加入并分工检索、交叉质询。`,
      'guide',
      '邀请队友',
    );
  }
  if (materialCount > 0 && verifiedCount < materialCount) {
    pushAction(
      'verify-materials',
      `核实 ${materialCount - verifiedCount} 条共享资料`,
      '检查来源、发布时间与统计口径，确认后标记「已核实」，验证报告会统计核实占比。',
      'materials',
      '去核实',
    );
  }
  if (opposing.length < 2) {
    pushAction(
      'clash',
      '补充预判对方论点与回应',
      '至少预判 2 个对方核心论点，并给出回应思路；预判越具体，攻防命中率越有参考价值。',
      'outline',
      '去补充攻防',
    );
  }
  if (cross.length < 3) {
    pushAction(
      'cross',
      `补充质询问题（当前 ${cross.length}/3）`,
      '为每个核心交锋点设计「问题 → 预期回答 → 追问」，至少 3 组。',
      'outline',
      '去设计质询',
    );
  }
  if (room.validationReports.length === 0 && readiness >= 60) {
    pushAction(
      'validate',
      '用一场实战辩论生成验证报告',
      '从竞技场选择一场辩论，检查论点覆盖、备赛资料引用占比、引用有效率与攻防命中率。',
      'validation',
      '去验证',
    );
  }
  if (actions.length === 0) {
    if (room.validationReports.length === 0) {
      pushAction(
        'validate',
        '用一场实战辩论生成验证报告',
        '备赛材料已较完整，用实战数据检验备赛与场上的衔接度。',
        'validation',
        '去验证',
      );
    } else {
      pushAction(
        'polish',
        '复盘并打磨攻防',
        '结合最近一份验证报告的低分项，回补证据或调整论点优先级，准备下一场。',
        'outline',
        '去打磨',
      );
    }
  }
  const nextActions = actions.slice(0, 4).map((a, i) => ({ ...a, priority: i + 1 }));

  // ---------- 引导问题（针对缺失项，2–5 个） ----------
  const questions = [];
  const pushQuestion = (id, question, why, placeholder) => {
    if (questions.length >= 5 || questions.some(q => q.id === id)) return;
    questions.push({ id, question, why, placeholder });
  };
  if (!criterionMain) {
    pushQuestion(
      'q-criterion',
      '这场比赛比什么才算我方赢？',
      '主判准决定整场的比较标准；没有判准，论点容易各说各话。',
      '例如：比较的是长期社会总福利 / 个人自主权是否被侵犯 / 程序是否公正…',
    );
  }
  const argNoMechanism = args.find(a => !asString(a.mechanism).trim());
  if (argNoMechanism) {
    pushQuestion(
      `q-mechanism-${argNoMechanism.id}`,
      `论点「${shortText(argNoMechanism.title, 28)}」为什么成立？从 A 到 B 的因果机制是什么？`,
      '机制是论证的桥梁，评委需要听到「为什么会这样」，而不只是结论。',
      '例如：因为……导致……，进而……',
    );
  }
  const argNoNeeds = args.find(a => !(Array.isArray(a.evidenceNeeds) && a.evidenceNeeds.length));
  if (argNoNeeds) {
    pushQuestion(
      'q-needs',
      `论点「${shortText(argNoNeeds.title, 28)}」需要哪几类证据支撑？`,
      '把论点拆成可检索的证据需求，资料收集才有靶子。',
      '例如：近三年官方统计数据 / 权威机构报告 / 学术论文 / 典型案例',
    );
  }
  if (uncoveredCount > 0) {
    pushQuestion(
      'q-gap',
      `证据需求「${shortText(uncoveredNeeds[0].description, 36)}」还缺哪类材料？`,
      `目前有 ${uncoveredCount} 项证据需求未覆盖，先补最核心的一项。`,
      '例如：2024–2025 年国家统计局或部委发布的……',
    );
  }
  if (opposing.length < 2) {
    pushQuestion(
      'q-opposing',
      '对方最可能从哪两个角度进攻？我们分别怎么回应？',
      '预判对方 2–3 个核心论点并准备回应，才能把备赛转化为场上攻防。',
      '例如：对方可能质疑……，我方回应……',
    );
  }
  if (cross.length < 3) {
    pushQuestion(
      'q-cross',
      '质询环节你准备用哪三个问题逼出对方立场或证据的漏洞？',
      '质询问题要指向对方论点的隐含前提、证据口径或方案成本。',
      '例如：请问对方，……的数据口径是否包含……？',
    );
  }
  if (materialCount === 0 && args.length > 0) {
    pushQuestion(
      'q-material',
      '目前还没有共享资料，你准备先从哪类证据入手？',
      '先按证据需求找 1–2 份可核实的一手来源，再逐步扩展。',
      '例如：官方统计公报 / 权威机构年度报告 / 核心学术论文',
    );
  }
  const fallbackQuestions = [
    ['q-clash-core', '本场最核心的交锋点是什么？双方在哪个标准或事实上分歧最大？', '抓住核心交锋点，立论与攻防才不会散。', '例如：双方在「长期影响是否可量化」上分歧最大'],
    ['q-memorable', '如果评委只记住我方一句话，你希望是哪一句？', '用一句话凝练我方主张，帮助全队统一表达。', '例如：判断这件事，不能只看眼前成本，而要看……'],
    ['q-division', '每位队员分别负责哪条论点、哪项证据需求和哪个质询问题？', '明确分工可以避免场上重复发言与证据缺口。', '例如：一辩负责判准与核心论点，二辩负责……'],
  ];
  for (const [id, q, why, ph] of fallbackQuestions) {
    if (questions.length >= 2) break;
    pushQuestion(id, q, why, ph);
  }

  // ---------- 资料收集路线图 ----------
  const inferred = room.debateType === 'auto';
  const effectiveType = room.debateType === 'value' || room.debateType === 'policy'
    ? room.debateType
    : inferDebateType(room.topic);
  const researchPlan = buildResearchPlan(room, effectiveType, inferred);

  return {
    readiness,
    level,
    dimensions: [
      { key: 'setup', label: '辩题设定', score: setupScore, weight: GUIDE_WEIGHTS.setup, hint: setupHint },
      { key: 'framework', label: '论证框架', score: frameworkScore, weight: GUIDE_WEIGHTS.framework, hint: frameworkHint },
      { key: 'research', label: '资料证据', score: researchScore, weight: GUIDE_WEIGHTS.research, hint: researchHint },
      { key: 'clash', label: '攻防准备', score: clashScore, weight: GUIDE_WEIGHTS.clash, hint: clashHint },
    ],
    steps,
    nextActions,
    questions,
    researchPlan,
    // 以下为便于调试/展示的补充字段（契约允许补充字段）
    meta: {
      debateType: effectiveType,
      inferredDebateType: inferred,
      typeLabel: effectiveType === 'policy' ? '政策辩' : '价值辩',
      sideLabel: SIDE_LABEL[room.side] || '正方',
      sideDesc: SIDE_DESC[room.side] || SIDE_DESC.affirmative,
      debateTypeLabel: DEBATE_TYPE_LABEL[room.debateType] || room.debateType,
      weights: GUIDE_WEIGHTS,
    },
  };
}

module.exports = { buildGuide, inferDebateType, GUIDE_WEIGHTS, SOURCE_PRIORITY, ARG_PRIORITY_LABEL };
