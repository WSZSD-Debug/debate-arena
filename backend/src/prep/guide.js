/**
 * 智能引导 buildGuide：完全确定性、不调用模型。
 *
 * 评分口径（docs/calibration-spec.md §3，2026-12 按六场队内培训校准）：
 * 五维权重：setup 0.10 / framework 0.30 / research 0.20 / clash 0.25 / drill 0.15（和=1，替换旧 4 维）。
 * - setup（辩题设定）：topic 非空 30；side 合法 20；format 合法 15；debateType 明确（非 auto）15；成员 ≥2 20。
 * - framework（拆题立论）：criterion.main 10；criterion.defense 5；criterion.opponentCriterion 5；
 *   有效定义（term+definition）≥2→15（=1→8）；arguments ≥2→15（=1→8）；
 *   有 mechanism 的论点占比 ×20；逻辑链完整（sufficiency/necessity/clarity 三项均非空）的论点占比 ×30。
 * - research（资料证据）：材料数 0→0、1–2→15、3–5→25、≥6→35；已核实占比 ×15；
 *   证据需求覆盖比例 ×30；已检索建议比例 ×20（分母为 0 的项记 0）。
 * - clash（攻防质询）：opposing ≥2→15（1→8）；有 response 的预判占比 ×20；有 counterData 的预判占比 ×15；
 *   cross ≥3→15（1–2→8）；质询完整（stage ∈ 摸/打/结/堵 且 anchor 非空）占比 ×20；
 *   redLines ≥2→8（1→4）；concessions ≥1→7。
 * - drill（辩位演练）：positionPlan 覆盖 一/二/三/四辩 各 12.5（50）；有 自由辩 10；
 *   mootPlan.rounds ≥3→25（1–2→12）；rounds 中含非空 checkpoints 的占比 ×15（rounds=0→0）。满分 100。
 *
 * readiness = clamp(round(Σ 权重 × 维度展示分), 0, 100)；维度分 round1 保留 1 位小数；
 * level：<30 起步、<60 成形、<80 扎实、≥80 可上场。
 *
 * researchPlan：按「价值辩 / 政策辩」给出不同拆题与证据路线（5 阶段，按培训顺序：
 * 拆题定标 → 按证据需求找一手资料 → 数据对冲与反面检索 → 攻防设计与底线 → 辩位分工与模辩验证）；
 * debateType='auto' 时按辩题关键词推断，并在第一阶段说明推断依据。
 * trainingCards / drillPlan：确定性培训技术动作卡与模考计划（来自逐字稿 Digest）。
 */
const {
  SIDES,
  SIDE_LABEL,
  SIDE_DESC,
  FORMATS,
  DEBATE_TYPE_LABEL,
  ARG_PRIORITY_LABEL,
  CROSS_STAGES,
  normalizeCrossStage,
  round1,
  clamp,
  asString,
} = require('./constants');
const { serializeRoom } = require('./serialize');

const GUIDE_WEIGHTS = { setup: 0.10, framework: 0.30, research: 0.20, clash: 0.25, drill: 0.15 };
const SOURCE_PRIORITY = ['官方统计', '权威机构报告', '学术论文', '主流媒体', '名人言论'];
const DRILL_POSITIONS = ['一辩', '二辩', '三辩', '四辩'];
const DRILL_FREE_POSITION = '自由辩';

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

function nonEmpty(value) {
  return asString(value).trim() !== '';
}

/**
 * 生成 5 个阶段的资料收集路线图（按六场培训顺序）。
 * 价值辩侧重判准/逻辑链/机制/数据对冲，政策辩侧重需根解损/根属性/政策原文。
 */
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
        title: '拆题定标：需根解损、判准与战场划分',
        tasks: [
          ...(autoNote ? [autoNote] : []),
          `界定关键词与现状：明确「${topic}」涉及的政策/制度现状——由谁主管、覆盖谁、规模与趋势如何；定义要公平合理、能站住，写明判断边界与我方取位。`,
          '立主判准并准备防御（如社会总福利/成本收益比较）：说明为什么我方判准更合题，并预判对方判准及拆法。',
          '按需根解损拆解：需求性（现状问题是否真实、多严重）、根属性（是否制度性/结构性根源、为何现有做法解决不了）、解决力（方案具体做什么、谁执行、如何落地）、损益（收益与代价、与现状和替代方案比较）。',
          '把「需根解损」每一环拆成证据需求清单（只写需要什么证据，不写具体数字），并按战场划分。',
          '逻辑链三要求自检：每个论点是否完整（每一环都在）、清晰（评委能一句话复述）、充分必要（正着说通、反着说也通）。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告'],
        tips: [
          '政策辩的胜负常在「根属性」与「损益比较」：对方若证明问题不根属或方案成本过高，需提前准备回应。',
          '评委较真「合题性」：判准要能回答「这场比赛比什么才算我方赢」，避免双方在虚空战场上各说各话。',
          sTip,
          fTip,
        ],
      },
      {
        phase: '②',
        title: '按证据需求找一手资料并核实口径',
        tasks: [
          '证据需求清单 → 来源优先级：官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论；政策原文以官方为准。',
          '优先找官方统计与政策原文：国家/地方统计局、部委公报、政府工作报告、法律法规与实施细则；再用检索词公式（指标 + 年份 + 地区 + 机构）组合检索。',
          '至少 2 个独立来源交叉核实；记录口径（时间/地域/样本/指标定义）与发布时间；区分存量与增量、总量与人均、短期与长期。',
          '把政策原文、数据摘录与链接写入共享资料并关联证据需求（需求覆盖状态会在提纲中显示）。',
          '数据亲力亲为：数据必须亲自查一手来源核实，AI 只能做填充，不能代写或编造数据。',
        ],
        sourcePriority: SOURCE_PRIORITY,
        tips: [
          '来源优先级：官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论；政策条款以官方原文为准。',
          'AI 只能辅助文字填充，数据和出处必须亲自核实；找不到一手来源的内容不进入共享资料。',
        ],
      },
      {
        phase: '③',
        title: '数据对冲与反面检索',
        tasks: [
          '为每个核心数据准备「对方可能引用的反数据/口径拆解」：对方会拿什么数据、怎么拆口径（年份/地域/样本/基数/人均）。',
          '用「反对/质疑/失败案例/成本/基数/副作用」检索词做反面检索，找对方最可能引用的相反证据与回应。',
          '找 1–2 份对方案效果的独立评估或反对意见，准备「成本/副作用/执行风险」的回应。',
          '案例三问：谁、何时、结果如何；比较现状、方案与替代方案（如对方方案/市场自发调节）的损益，明确我方比较标准。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告', '学术论文'],
        tips: [
          '对方必然会有数据对冲：正反两面资料都要找，别只准备对自方有利的数据。',
          '引用国外/外地经验时，先核对制度背景与统计口径是否可比；案例只能说明「可能可行」，要配合机制说明为什么在这里也可行。',
        ],
      },
      {
        phase: '④',
        title: '攻防设计与底线',
        tasks: [
          '预判对方 2–3 个核心攻击（问题不严重/不根属、方案不可行、成本过高、有更优替代方案），逐条写明对方可能论据 + 我方回应 + 数据对冲/口径拆解思路。',
          '设计 4–6 组「摸—打—结—堵」质询：先用简单是非问题摸前提/底线，再追占比/数据/举证，当场小结锚定（anchor），对方回避/跑偏时用拉回话术（pullBack），并写明建议盘问对象（target）。',
          '为每个预判标注 must / should / can-concede，明确哪些必须守住、哪些可以让步换取战场。',
          '确定我方底线口供（redLines：绝不能松口的 1–2 句话与顶回去的话术）与可让步项（concessions：让什么、换什么、怎么说）。',
        ],
        sourcePriority: ['官方统计', '政策法规', '权威机构报告', '主流媒体'],
        tips: [
          '质询优先攻击对方「根属性」与「成本/可行性」两处，通常最能动摇政策辩立论。',
          '二辩先抓稿中纰漏、摸底线、建共识、确认战场并留线索；三辩摸打结堵；合理的问题要允许对方回答，不搞人身攻击。',
        ],
      },
      {
        phase: '⑤',
        title: '辩位分工与模辩验证',
        tasks: [
          '按辩位卡分工：一辩定义判标、二辩质询阐释铺垫、三辩摸打结堵、四辩打扫战场/逻辑总结/价值升华、自由辩弹药库（每人 15–20 条短回应）。',
          '正赛前 ≥3 场模辩：定义与判准共识 → 数据对冲与攻防预判 → 全真流程与计时（含摸打结堵、打扫战场）；每场换不同对手/持方。',
          '每场记录暴露的问题并回补提纲与共享资料；现挂是模辩练出来的，不靠临场凭空想。',
          '用「培训验证」对一场实战辩论生成报告，检查证据覆盖、备赛资料引用占比、引用有效率、论点覆盖、机制举证覆盖与攻防预判命中率，再回补缺口。',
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
      title: '拆题定标：定义、判准与战场划分',
      tasks: [
        ...(autoNote ? [autoNote] : []),
        `界定辩题关键词：列出「${topic}」中的 2–4 个核心概念，写出公平合理、能站住的定义，写明判断边界与我方取位（对方可能抢的定义也要预判）。`,
        '确定主判准并准备防御：这场比赛的胜负标准是什么（如社会总福利、个人权利、长期影响、程序公正）？为什么这个判准比对方的更合题？预判对方判准及拆法，再准备 1–2 个备选/防守判准。',
        '把双方主张还原为价值排序的冲突，划分战场：我方优先保护什么、对方优先保护什么，找出真正需要比较的战场。',
        '为每个论点写出「主张 → 机制 → 证据需求」，先用一句话说清「为什么 A 会导致 B」；逻辑链三要求自检：完整（从前提推到结论每一环都在）、清晰（评委能一句话复述每一步在证明什么）、充分必要（正着说通、反着说也通）。',
      ],
      sourcePriority: ['学术论文', '权威机构报告', '主流媒体'],
      tips: [
        '价值辩不是堆数据，先讲清判准与机制；数据用来证明机制/后果真实存在。',
        '评委述票看重判准合题性：判准要能回答「这场比赛比什么才算我方赢」，否则容易和对方形成「诡异的共识」。',
        sTip,
        fTip,
      ],
    },
    {
      phase: '②',
      title: '按证据需求找一手资料并核实口径',
      tasks: [
        '把证据需求逐条列出，按「官方统计 → 权威机构报告 → 学术论文 → 主流媒体 → 名人言论」的顺序找来源；检索词公式：指标 + 年份 + 地区 + 机构。',
        '检索词要带年份、地域、对象与指标词，例如「〈指标〉 2024–2025 统计公报 / 年度报告」。',
        '同一事实至少找 2 个独立来源交叉核实；优先引用一手来源，记录发布时间与统计口径（时间/地域/样本/指标定义），区分存量增量、总量人均、短期长期。',
        '把摘录、链接、口径写进共享资料，标注类型并关联具体论点/证据需求。',
        '数据亲力亲为：数据必须亲自查一手来源核实，AI 只能做填充，不能代写或编造数据。',
      ],
      sourcePriority: SOURCE_PRIORITY,
      tips: [
        '来源优先级：官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论；名人言论只作观点佐证，不当作事实数据。',
        'AI 只能辅助文字填充，数据和出处必须亲自核实；找不到原始出处的内容不进入共享资料，无法核实的标注「待核实」并在场上谨慎使用。',
      ],
    },
    {
      phase: '③',
      title: '数据对冲与反面检索',
      tasks: [
        '为每个核心数据准备「对方可能引用的反数据/口径拆解」：对方会拿什么数据、怎么拆口径（年份/地域/样本/基数/人均/趋势与基数）。',
        '用「反对/质疑/失败案例/成本/基数」做反面检索，找对方最可能引用的相反证据（正反两面资料都要找）。',
        '为每个核心论点准备 1–2 个真实案例或权威论述，案例三问：谁、何时、结果如何，并说明它证明了什么机制。',
        '准备对方价值排序可能引用的权威或案例，并想好「承认—切割—反例」的回应；检查我方论点是否有被对方证据证伪的风险。',
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文', '主流媒体'],
      tips: [
        '对方必然会有数据对冲：用「趋势增加不等于总量更多」「差距缩小不等于问题消失」等口径意识提前准备拆解。',
        '引用权威前先核对原话与语境，避免被对方指出断章取义；案例要能说清「谁、何时、何地、发生了什么、说明了什么」。',
      ],
    },
    {
      phase: '④',
      title: '攻防设计与底线',
      tasks: [
        '预判对方 2–3 个核心论点，逐条写明对方可能论据 + 我方回应（承认/切割/反例/数据反驳）+ 数据对冲/口径拆解思路（counterData）。',
        '设计 4–6 组「摸—打—结—堵」质询：先用简单是非问题摸前提/底线，再追占比/数据/举证，当场小结锚定（anchor），对方回避/跑偏时用拉回话术（pullBack），建议盘问对象（target）选对方较弱的辩位。',
        '为每个预判标注 must / should / can-concede，明确哪些必须守住、哪些可以让步换取战场。',
        '确定我方底线口供（redLines：绝不能松口的 1–2 句话与顶回去的话术）与可让步项（concessions：让什么、换什么、怎么说）。',
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文', '主流媒体'],
      tips: [
        '反面检索：用「反对/质疑/失败案例/成本」等词找对方最可能引用的证据，提前准备回应。',
        '二辩先抓稿中纰漏、摸底线、建共识、确认战场并留线索；三辩摸打结堵；合理的问题要允许对方回答，不搞人身攻击。',
        fTip,
      ],
    },
    {
      phase: '⑤',
      title: '辩位分工与模辩验证',
      tasks: [
        '按辩位卡分工：一辩定义判标、二辩质询阐释铺垫、三辩摸打结堵、四辩打扫战场/逻辑总结/价值升华、自由辩弹药库（每人 15–20 条短回应）。',
        '正赛前 ≥3 场模辩：定义与判准共识 → 数据对冲与攻防预判 → 全真流程与计时（含摸打结堵、打扫战场）；每场换不同对手/持方。',
        '每场记录暴露的问题并回补提纲与共享资料；现挂是模辩练出来的，不靠临场凭空想。',
        '用「培训验证」对一场实战辩论生成报告，检查证据覆盖、备赛资料引用占比、引用有效率、论点覆盖、机制举证覆盖与攻防预判命中率，再回补缺口。',
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文'],
      tips: [
        '资料结论要能一句话说清「用来证明什么」，避免收集一堆用不上的材料。',
        '验证报告只是备赛→实战的自动体检，建议再结合教练/评委的人工 rubric 复盘。',
      ],
    },
  ];
}

/** 培训技术动作卡（确定性；来自六场培训逐字稿摘要，供前端展示） */
function buildTrainingCards() {
  return [
    {
      role: '一辩',
      label: '定义 + 判标 + 陈词',
      actions: [
        '用公平合理、能在常识中站住的定义界定关键词，写明判断边界与我方取位',
        '立起主判准，并准备「为什么我方判准更合题」的防御；预判对方可能抢的定义/判准',
        '陈词围绕判准搭论点树，每点写清机制与逻辑链（完整、清晰、充分必要）',
        '接质询守住底线口供，承认既定事实，不松口核心立场',
      ],
      pitfalls: ['定义明显切题（被评委判不合题）', '不问判准（稿中已写，问了就是蠢问题）', '数据交给 AI 编'],
    },
    {
      role: '二辩',
      label: '质询 / 阐释 / 铺垫',
      actions: [
        '攻击纰漏：先抓对方稿中明显讲错、讲不通的点，不问稿里已写明的判准/定义',
        '摸底线并建立共识：用「您方同不同意……」确认对方承认的话，锁定战场',
        '确认战场后留下线索给三辩，让三辩继续追打',
        '阐释一辩观点（补真实数据与事例），承上启下为三辩/四辩铺垫',
      ],
      pitfalls: ['问蠢问题（问稿里已有的东西）', '被对方牵着走', '只进攻不铺垫'],
    },
    {
      role: '三辩',
      label: '摸打结堵',
      actions: [
        '摸：用简单是非问题试探对方论点/前提/底线，不接就换点摸；要轻，让对方不设防',
        '打：追占比/数据/举证（「有些/很多」追到多少、谁举证），把对方拉进我方例子',
        '结：当场一句话小结锚定对方承认了什么（anchor），质询小结再 Q 一遍',
        '堵：对方跑题/回避时用盘问方打断权拉回（先客气后严肃）；选对方最弱辩位盘问',
        '不人身攻击、不学羞辱话术；合理的问题要允许对方回答',
      ],
      pitfalls: ['没小结（打完不锚定）', '被反客为主/被对方牵着走', '乱扯跑题，脱离我方判准与论证'],
    },
    {
      role: '四辩',
      label: '打扫战场 + 逻辑总结 + 价值升华',
      actions: [
        '约 1 分钟打扫战场：我方没答的补答，对方没答的点名再问',
        '逻辑总结：顺着逻辑链收束全场，说明我方为何成立、对方为何未证成',
        '价值升华：回扣判准与价值，建立在事实层与逻辑收束之后',
      ],
      pitfalls: ['上来就升华（没打扫战场）', '不记录场上未答问题', '总结不落逻辑链，只喊金句'],
    },
    {
      role: '自由辩',
      label: '弹药库 + 站起/让位规则',
      actions: [
        '每人准备 15–20 条短平快回应，按判准与战场分类存放',
        '同队同时站起用眼神让位，不抢麦',
        '节奏短平快，长论证留给申论/小结',
      ],
      pitfalls: ['抢麦/重复同一个点', '长论证不切题', '脱离判准与战场'],
    },
  ];
}

/** 模考计划（确定性；3 轮模辩 + 规则） */
function buildDrillPlan() {
  return {
    rounds: [
      {
        name: '模辩 1',
        goal: '对齐定义与判准共识，检查立论是否一句话讲得清',
        tasks: [
          '各自持方完整立论，重点检验定义是否公平合理、能站住',
          '交叉检验判准合题性与判准防御（为什么我方判准更合题、对方会怎么拆）',
          '用逻辑链三要求逐条自检论点（完整/清晰/充分必要）',
        ],
        checkpoints: [
          '一辩能在 30 秒内讲清我方判准与判断边界',
          '全队对「这场比赛比什么才算我方赢」无分歧',
          '每个论点都能回答「反着说通不通」',
        ],
      },
      {
        name: '模辩 2',
        goal: '检验数据对冲与攻防预判，暴露资料缺口与口径风险',
        tasks: [
          '针对每个核心论点演练「对方数据对冲 → 我方口径拆解」',
          '模拟预判的对方核心论点，逐条走「回应 + 数据对冲 + 底线」',
          '用「摸—打—结—堵」演练 2–3 组质询并做质询小结',
        ],
        checkpoints: [
          '每个核心数据都准备了对方反数据与口径拆解',
          '预判论点全部有回应要点，且至少 2 条有数据对冲思路',
          '质询每组都有锚点（小结句）与拉回话术',
        ],
      },
      {
        name: '模辩 3',
        goal: '全真流程与计时，检验摸打结堵、打扫战场与辩位配合',
        tasks: [
          '按正式赛制全流程计时（含立论、质询、自由辩、总结陈词）',
          '三辩演练摸打结堵并做质询小结；四辩演练 1 分钟打扫战场 + 逻辑总结 + 价值升华',
          '自由辩按弹药库短平快回应，同队同时站起用眼神让位',
        ],
        checkpoints: [
          '四辩能点名对方未答问题并补答我方未答问题',
          '三辩每组质询都能当场锚定小结',
          '自由辩不抢麦、不重复同一个点，每人有 15–20 条短回应可用',
        ],
      },
    ],
    rules: [
      '正赛前至少打 3 场模辩，不靠临场凭空「现挂」',
      '每场换不同对手/持方，避免只适应一种打法',
      '每场记录暴露的问题，并回补到提纲与共享资料',
      '数据与口径必须亲自核实，不能由 AI 代写或编造',
    ],
  };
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
  const definitions = Array.isArray(dossier.definitions) ? dossier.definitions : [];
  const redLines = Array.isArray(dossier.redLines) ? dossier.redLines : [];
  const concessions = Array.isArray(dossier.concessions) ? dossier.concessions : [];
  const positionPlan = Array.isArray(dossier.positionPlan) ? dossier.positionPlan : [];
  const mootPlan = dossier.mootPlan && typeof dossier.mootPlan === 'object' ? dossier.mootPlan : { rounds: [], rules: [] };
  const mootRounds = Array.isArray(mootPlan.rounds) ? mootPlan.rounds : [];

  const criterion = dossier.criterion && typeof dossier.criterion === 'object' ? dossier.criterion : null;
  const criterionMain = criterion ? asString(criterion.main).trim() : '';
  const criterionDefense = criterion ? asString(criterion.defense).trim() : '';
  const criterionOpponent = criterion ? asString(criterion.opponentCriterion).trim() : '';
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
  const withCounterData = opposing.filter(o => asString(o.counterData).trim()).length;
  const validDefinitions = definitions.filter(d => d && asString(d.term).trim() && asString(d.definition).trim()).length;
  const withLogicChain = args.filter(a => {
    const lc = a && a.logicChain && typeof a.logicChain === 'object' ? a.logicChain : {};
    return nonEmpty(lc.sufficiency) && nonEmpty(lc.necessity) && nonEmpty(lc.clarity);
  }).length;
  const crossComplete = cross.filter(c => c && CROSS_STAGES.includes(normalizeCrossStage(c.stage)) && nonEmpty(c.anchor)).length;
  const positionSet = new Set(positionPlan.map(p => (p && p.position ? String(p.position).trim() : '')).filter(Boolean));
  const coveredPositions = DRILL_POSITIONS.filter(p => positionSet.has(p));
  const hasFreePosition = positionSet.has(DRILL_FREE_POSITION);
  const mootWithCheckpoints = mootRounds.filter(r => r && Array.isArray(r.checkpoints) && r.checkpoints.some(x => nonEmpty(x))).length;

  // ---------- 五个维度 ----------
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
    (criterionMain ? 10 : 0)
    + (criterionDefense ? 5 : 0)
    + (criterionOpponent ? 5 : 0)
    + (validDefinitions >= 2 ? 15 : validDefinitions === 1 ? 8 : 0)
    + (args.length >= 2 ? 15 : args.length === 1 ? 8 : 0)
    + (args.length > 0 ? (withMechanism / args.length) * 20 : 0)
    + (args.length > 0 ? (withLogicChain / args.length) * 30 : 0),
  );

  const materialScore = materialCount === 0 ? 0 : materialCount <= 2 ? 15 : materialCount <= 5 ? 25 : 35;
  const verifiedRatio = materialCount > 0 ? verifiedCount / materialCount : 0;
  const needCoverageRatio = needCount > 0 ? coveredNeedCount / needCount : 0;
  const searchedRatio = suggestions.length > 0 ? searchedSuggestionCount / suggestions.length : 0;
  const researchScore = round1(
    materialScore + verifiedRatio * 15 + needCoverageRatio * 30 + searchedRatio * 20,
  );

  const clashScore = round1(
    (opposing.length >= 2 ? 15 : opposing.length === 1 ? 8 : 0)
    + (opposing.length > 0 ? (withResponse / opposing.length) * 20 : 0)
    + (opposing.length > 0 ? (withCounterData / opposing.length) * 15 : 0)
    + (cross.length >= 3 ? 15 : cross.length >= 1 ? 8 : 0)
    + (cross.length > 0 ? (crossComplete / cross.length) * 20 : 0)
    + (redLines.length >= 2 ? 8 : redLines.length === 1 ? 4 : 0)
    + (concessions.length >= 1 ? 7 : 0),
  );

  const drillScore = round1(
    coveredPositions.length * 12.5
    + (hasFreePosition ? 10 : 0)
    + (mootRounds.length >= 3 ? 25 : mootRounds.length >= 1 ? 12 : 0)
    + (mootRounds.length > 0 ? (mootWithCheckpoints / mootRounds.length) * 15 : 0),
  );

  const readiness = clamp(
    Math.round(
      GUIDE_WEIGHTS.setup * setupScore
      + GUIDE_WEIGHTS.framework * frameworkScore
      + GUIDE_WEIGHTS.research * researchScore
      + GUIDE_WEIGHTS.clash * clashScore
      + GUIDE_WEIGHTS.drill * drillScore,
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
  else {
    if (!criterionDefense) frameworkMissing.push('缺判准防御（为什么我方判准更合题）');
    if (!criterionOpponent) frameworkMissing.push('缺对方判准预判');
  }
  if (validDefinitions === 0) frameworkMissing.push('还没有有效定义（term+definition）');
  else if (validDefinitions === 1) frameworkMissing.push('有效定义只有 1 个，建议至少 2 个核心概念');
  if (args.length === 0) frameworkMissing.push('还没有论点');
  else {
    if (args.length === 1) frameworkMissing.push('论点只有 1 个，建议至少 2 个（core + support）');
    if (withMechanism < args.length) frameworkMissing.push(`${args.length - withMechanism} 个论点缺机制说明`);
    if (withLogicChain < args.length) frameworkMissing.push(`${args.length - withLogicChain} 个论点逻辑链三要求（充分/必要/清晰）未写全`);
  }
  const frameworkHint = frameworkMissing.length
    ? `待补：${frameworkMissing.join('；')}。`
    : '判准（含防御与对方判准）、定义、论点树、机制与逻辑链均已成形。';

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
  else {
    if (opposing.length === 1) clashMissing.push('预判对方论点只有 1 个，建议至少 2 个');
    if (withResponse < opposing.length) clashMissing.push(`${opposing.length - withResponse} 个预判论点缺回应`);
    if (withCounterData < opposing.length) clashMissing.push(`${opposing.length - withCounterData} 个预判论点缺数据对冲`);
  }
  if (cross.length === 0) clashMissing.push('尚未设计质询问题');
  else {
    if (cross.length < 3) clashMissing.push(`质询问题不足 3 个（当前 ${cross.length} 个）`);
    if (crossComplete < cross.length) clashMissing.push(`${cross.length - crossComplete} 组质询缺阶段（摸/打/结/堵）或锚点`);
  }
  if (redLines.length === 0) clashMissing.push('尚未确定底线口供');
  else if (redLines.length < 2) clashMissing.push('底线口供建议 2 条以上');
  if (concessions.length === 0) clashMissing.push('尚未准备可让步项与交换条件');
  const clashHint = clashMissing.length
    ? `待补：${clashMissing.join('；')}。`
    : '攻防预判（含回应与数据对冲）、分阶段质询、底线与让步均已准备好。';

  const drillMissing = [];
  const missingPositions = DRILL_POSITIONS.filter(p => !coveredPositions.includes(p));
  if (missingPositions.length) drillMissing.push(`辩位分工缺 ${missingPositions.join('/')}`);
  if (!hasFreePosition) drillMissing.push('辩位分工缺自由辩');
  if (mootRounds.length === 0) drillMissing.push('尚未制定模考计划');
  else {
    if (mootRounds.length < 3) drillMissing.push(`模考计划只有 ${mootRounds.length} 轮，建议至少 3 轮`);
    if (mootWithCheckpoints < mootRounds.length) drillMissing.push(`${mootRounds.length - mootWithCheckpoints} 轮模考缺检查点`);
  }
  const drillHint = drillMissing.length
    ? `待补：${drillMissing.join('；')}。`
    : '辩位分工（含自由辩）与 ≥3 轮模考计划均已就绪。';

  // ---------- 步骤清单（8 个） ----------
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
      description: '按「定义—判准（含防御与对方判准）—战场—论点树（逻辑链三项）—证据需求」搭出提纲，并预设对方论点、数据对冲与质询。',
      status: args.length >= 2 && criterionMain ? 'done' : args.length >= 1 || criterionMain ? 'doing' : 'todo',
      action: { tab: 'outline', label: args.length ? '打磨提纲' : '生成提纲' },
    },
    {
      id: 'suggestions',
      title: '生成证据检索建议',
      description: '把每个论点与证据需求转成具体检索词（正查/反查/口径核实）、来源优先级、数据对冲与核验提示。',
      status: suggestions.length > 0 ? 'done' : args.length > 0 ? 'doing' : 'todo',
      action: { tab: 'evidence', label: suggestions.length ? '查看检索建议' : '生成检索建议' },
    },
    {
      id: 'research',
      title: '按需求检索并覆盖证据缺口',
      description: '按检索建议或手动添加共享资料，把资料关联到具体论点/证据需求，直到缺口清零。',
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
      title: '准备攻防、质询与底线',
      description: '预判对方至少 2 个核心论点并给出回应与数据对冲；按摸—打—结—堵设计至少 3 组质询（含锚点与拉回话术）；确定底线口供与可让步项。',
      status: opposing.length >= 2
        && withResponse === opposing.length
        && withCounterData === opposing.length
        && cross.length >= 3
        && crossComplete === cross.length
        && redLines.length >= 2
        ? 'done'
        : opposing.length > 0 || cross.length > 0 || redLines.length > 0 || concessions.length > 0 ? 'doing' : 'todo',
      action: { tab: 'outline', label: '补充攻防、质询与底线' },
    },
    {
      id: 'drill',
      title: '分工辩位与安排模考',
      description: '按辩位卡明确一/二/三/四辩与自由辩的分工与技术动作，制定至少 3 轮模考（定义判准共识 / 数据对冲与预判 / 全真计时）。',
      status: coveredPositions.length === DRILL_POSITIONS.length && mootRounds.length >= 3 ? 'done' : positionPlan.length > 0 || mootRounds.length > 0 ? 'doing' : 'todo',
      action: { tab: 'guide', label: '查看辩位卡与模考计划' },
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
      description: '把一场竞技场辩论传入验证，检查论点覆盖、机制举证覆盖、备赛资料引用占比、引用有效率与攻防命中率，形成备赛→实战闭环。',
      status: room.validationReports.length > 0 ? 'done' : 'todo',
      action: { tab: 'validation', label: room.validationReports.length ? '查看验证报告' : '生成验证报告' },
    },
  ];

  // ---------- 下一步动作（按优先级排序，最多 4 条） ----------
  const actions = [];
  const pushAction = (id, title, detail, tab, label) => {
    if (actions.some(a => a.id === id)) return;
    actions.push({ id, title, detail, tab, label });
  };
  if (args.length === 0 && !criterionMain) {
    pushAction(
      'generate-outline',
      '生成论点提纲',
      '先让 AI 按价值辩/政策辩框架生成定义、判准（含防御）、论点树（逻辑链三项）、证据需求、数据对冲与质询，再逐条人工打磨。',
      'outline',
      '去生成提纲',
    );
  }
  if (args.length > 0 && !criterionMain) {
    pushAction(
      'set-criterion',
      '明确主判准',
      '写清「这场比赛比什么才算我方赢」，并补上判准防御与对方判准预判，论点与证据才有统一的比较标准。',
      'outline',
      '去补充判准',
    );
  }
  if (args.length > 0 && criterionMain && (!criterionDefense || !criterionOpponent || withLogicChain < args.length)) {
    pushAction(
      'logic-criterion',
      '补判准防御与逻辑链',
      '补上「为什么我方判准更合题」「对方判准如何拆」，并给每个论点写全逻辑链三要求（充分性/必要性/清晰性），避免被问「为什么成立」时答不上来。',
      'outline',
      '去补判准与逻辑链',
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
      '把论点与证据需求转成具体检索词（正查/反查/口径核实）、来源优先级、数据对冲和核验提示。',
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
  if (opposing.length < 2) {
    pushAction(
      'clash',
      '补充预判对方论点与回应',
      '至少预判 2 个对方核心论点，并给出回应思路与数据对冲/口径拆解；预判越具体，攻防命中率越有参考价值。',
      'outline',
      '去补充攻防',
    );
  }
  if (opposing.length > 0 && withCounterData < opposing.length) {
    pushAction(
      'counter-data',
      `为 ${opposing.length - withCounterData} 个预判补数据对冲`,
      '对方最可能用什么数据打我方论点？写清对方可能引用的反数据与口径拆解（年份/地域/样本/基数/人均），并准备正反两面资料。',
      'outline',
      '去补数据对冲',
    );
  }
  if (cross.length < 3) {
    pushAction(
      'cross',
      `补充质询问题（当前 ${cross.length}/3）`,
      '按「摸—打—结—堵」设计 4–6 组质询：先问简单是非问题摸前提，再追占比/举证，当场小结锚定，对方回避时拉回。',
      'outline',
      '去设计质询',
    );
  } else if (crossComplete < cross.length) {
    pushAction(
      'cross-stage',
      `为 ${cross.length - crossComplete} 组质询补阶段与锚点`,
      '每组质询写明阶段（摸/打/结/堵）、这一问锚定的结论（anchor）、对方回避/跑偏时的拉回话术（pullBack）与建议对象（target）。',
      'outline',
      '去补质询阶段',
    );
  }
  if (redLines.length === 0 || concessions.length === 0) {
    pushAction(
      'red-lines',
      '确定底线口供与让步项',
      '写下 2 条绝不能松口的表述及顶回去的话术，再准备 1–2 条可让步项与交换条件，避免场上被追着松口。',
      'outline',
      '去定底线与让步',
    );
  }
  if (positionPlan.length === 0 || mootRounds.length < 3) {
    pushAction(
      'drill-plan',
      '补辩位分工与模考计划',
      '按辩位卡明确一/二/三/四辩与自由辩由谁负责、关键动作是什么；正赛前安排 ≥3 场模考（定义判准共识 / 数据对冲与预判 / 全真计时）。',
      'guide',
      '去安排分工与模考',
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
  if (room.validationReports.length === 0 && readiness >= 60) {
    pushAction(
      'validate',
      '用一场实战辩论生成验证报告',
      '从竞技场选择一场辩论，检查论点覆盖、机制举证覆盖、备赛资料引用占比、引用有效率与攻防命中率。',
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
  if (!criterionMain || !criterionDefense) {
    pushQuestion(
      'q-criterion',
      '这场比赛比什么才算我方赢？为什么这个判准比对方的更合题？',
      '主判准决定整场的比较标准；评委述票首先看判准合题性，还要预先准备对方判准的拆法。',
      '例如：比较的是长期社会总福利 / 个人自主权是否被侵犯 / 程序是否公正…；我方判准更合题因为…；对方可能主张…，我方拆法…',
    );
  }
  if (validDefinitions === 0) {
    pushQuestion(
      'q-definition',
      '辩题里哪 2–3 个关键词必须由我方先定义？对方的定义可能会怎么切？',
      '定义要公平合理、能站住；写明判断边界与我方取位，并预判对方可能抢的定义。',
      '例如：关键词「…」在我方指…，判断边界是…；对方可能把它限缩为…，我方回应…',
    );
  }
  const argMissingLogic = args.find(a => {
    const lc = a && a.logicChain && typeof a.logicChain === 'object' ? a.logicChain : {};
    return !nonEmpty(lc.sufficiency) || !nonEmpty(lc.necessity) || !nonEmpty(lc.clarity);
  });
  if (argMissingLogic) {
    pushQuestion(
      `q-logic-${argMissingLogic.id}`,
      `论点「${shortText(argMissingLogic.title, 28)}」反着说通不通？如果缺少这个前提，对方会怎么反驳？（必要性）能否用一句话让评委复述这个论点？（清晰性）`,
      '逻辑链要完整、清晰、充分必要：正着说通、反着说也通，评委能一句话复述；只拿对自方有利的充分条件不算证明。',
      '例如：前提是…，机制是…；没有它则不成立/对方会从…反驳；一句话版本：…',
    );
  }
  const argNoMechanism = args.find(a => !asString(a.mechanism).trim());
  if (argNoMechanism) {
    pushQuestion(
      `q-mechanism-${argNoMechanism.id}`,
      `论点「${shortText(argNoMechanism.title, 28)}」为什么成立？从 A 到 B 的因果机制是什么？`,
      '机制是论证的桥梁，评委明确表示不认没有机理层面举证的论断，需要听到「为什么会这样」。',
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
  if (opposing.length > 0 && withCounterData < opposing.length) {
    pushQuestion(
      'q-counter-data',
      '对方最可能用什么数据对冲我方论点？口径/基数/年份怎么拆？',
      '对方必然会有数据对冲：提前准备反数据与口径拆解，避免场上被一组数据打穿。',
      '例如：对方可能引用…（年份/地区/基数），我方拆解口径…，并用…交叉核实',
    );
  } else if (opposing.length < 2) {
    pushQuestion(
      'q-opposing',
      '对方最可能从哪两个角度进攻？我们分别怎么回应（承认/切割/反例/数据反驳）？',
      '预判对方 2–3 个核心论点并准备回应与数据对冲，才能把备赛转化为场上攻防。',
      '例如：对方可能质疑……，我方回应……；对方可能引用……数据，我方口径拆解……',
    );
  }
  if (cross.length < 3 || crossComplete < cross.length) {
    pushQuestion(
      'q-cross',
      '质询怎么用「摸—打—结—堵」设计一组链式问题：先问什么简单问题确认前提，对方回避时怎么拉回？',
      '三辩的摸打结堵是核心得分动作：摸前提→追占比/举证→当场小结锚定→跑偏时拉回；每组都要有锚点与拉回话术。',
      '例如：先问「您方是否同意…？」→「这个占比/数据是多少？谁举证？」→小结「谢谢，对方承认…」→回避时「你没有回答我的问题，可以再回答一下吗」',
    );
  }
  if (redLines.length === 0 || concessions.length === 0) {
    pushQuestion(
      'q-red-lines',
      '我方哪 1–2 句话绝不能松口（底线口供）？哪些点可以让掉换什么？',
      '底线口供防止场上被追着松口；可让步项用来交换战场，避免全线死守。',
      '例如：我方绝不松口「…」；可以让掉「…」，换取对方承认「…」',
    );
  }
  if (positionPlan.length === 0 || mootRounds.length < 3) {
    pushQuestion(
      'q-drill',
      '正赛前 3 场模辩分别检验什么？每个辩位由谁负责、关键动作是什么？',
      '模辩暴露备赛不充分，现挂来自模辩；辩位分工让一/二/三/四辩与自由辩各司其职。',
      '例如：一辩负责定义判准、二辩质询与铺垫、三辩摸打结堵、四辩打扫战场+总结+升华；模辩 1 检验定义判准共识…',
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
      { key: 'framework', label: '拆题立论', score: frameworkScore, weight: GUIDE_WEIGHTS.framework, hint: frameworkHint },
      { key: 'research', label: '资料证据', score: researchScore, weight: GUIDE_WEIGHTS.research, hint: researchHint },
      { key: 'clash', label: '攻防质询', score: clashScore, weight: GUIDE_WEIGHTS.clash, hint: clashHint },
      { key: 'drill', label: '辩位演练', score: drillScore, weight: GUIDE_WEIGHTS.drill, hint: drillHint },
    ],
    steps,
    nextActions,
    questions,
    researchPlan,
    trainingCards: buildTrainingCards(),
    drillPlan: buildDrillPlan(),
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

module.exports = {
  buildGuide,
  buildTrainingCards,
  buildDrillPlan,
  inferDebateType,
  GUIDE_WEIGHTS,
  SOURCE_PRIORITY,
  ARG_PRIORITY_LABEL,
};
