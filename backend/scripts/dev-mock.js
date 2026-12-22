/**
 * 离线演示 / 联调用：启动一个假的 OpenAI 兼容模型和假的博查搜索，再启动后端。
 * 不需要任何 API Key，也不产生费用。用法：npm run dev:mock
 *
 * 假模型的行为：带工具的请求先调用一次工具，拿到工具结果后再给出引用 [S1] 的回答。
 */
const http = require('http');

const MOCK_PORT = Number(process.env.MOCK_PORT || 4010);

function sseChunks(res, chunks) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

const delta = d => ({ id: 'mock', object: 'chat.completion.chunk', choices: [{ index: 0, delta: d }] });
const textToChunks = text => (text.match(/[\s\S]{1,12}/g) || []).map(t => delta({ content: t }));

// ---------- 备赛模块演示数据（供 /api/prep 的提纲与证据检索建议离线演示） ----------
// 识别方式：备赛提纲 system prompt 含「备赛提纲」；证据检索建议 system prompt 含「证据检索建议」。
const MOCK_OUTLINE = {
  definitions: [
    {
      term: '核心概念',
      definition: '（演示）本辩题中需要首先界定的关键词：公平合理、能在常识中站住地明确其内涵、外延与判断边界，避免双方各说各话。',
      note: '（演示）我方取位：把讨论限定在可比较的公共影响范围；对方可能抢先把定义窄化为个体选择。',
    },
    {
      term: '比较范围',
      definition: '（演示）明确讨论的时间、地域与对象范围，并说明为什么在这一范围内比较；判断边界以近五年全国层面的可核实事实为准。',
      note: '（演示）我方取位：以长期、整体影响为主；对方可能把范围缩小到特定群体或短期个案。',
    },
  ],
  criterion: {
    main: '（演示）以长期社会总福利与个体发展的综合影响作为比较标准：谁的收益更可持续、代价更可控，谁就更应该被支持，因此本场比赛比的是「长期总福利与个体发展空间是否净增」。',
    alternatives: [
      '（演示）以个人权利与自主选择是否被尊重作为判准',
      '（演示）以短期成本与长期收益的权衡作为判准',
    ],
    defense: '（演示）我方判准更合题：辩题问的是「利大于弊」的整体比较，而非个案对错；长期总福利既能容纳短期阵痛，又能把机会、风险与制度回应放在同一把尺子上衡量。对方若只算短期成本，是缩小比较范围；若只谈权利，则无法回答代价由谁承担。',
    opponentCriterion: '（演示）对方可能主张「个体自主选择是否被尊重」或「短期成本是否可控」作为判准。拆法：前者忽略公共外部性与弱势群体的真实可及性，且无法解释为何整体收益更大时仍应否定；后者以静态眼光看新技术，把可被制度回应的问题当成否定理由。',
  },
  battlefields: [
    { name: '（演示）长期影响 vs 短期成本', note: '（演示）我方主张看长期结构变化，对方会强调短期阵痛与执行成本。', advantage: 'ours' },
    { name: '（演示）机会与风险的权衡', note: '（演示）双方都承认风险存在，分歧在风险是否可控、收益是否可及。', advantage: 'neutral' },
    { name: '（演示）个体选择与公共制度', note: '（演示）对方可能把问题归因于个人，我方强调制度与配套安排。', advantage: 'theirs' },
  ],
  arguments: [
    {
      title: '（演示）提升效率与新增机会',
      claim: '（演示）该事物通过优化资源配置、降低交易成本，提升整体效率并创造新的机会。',
      mechanism: '（演示）因为信息更充分、供需匹配更精准，资源浪费与等待成本下降；效率提升又会扩大需求，带动新岗位与新业态出现。',
      logicChain: {
        sufficiency: '（演示）充分性：资源错配减少→交易成本下降→需求扩大→岗位与机会增加，正着说每一环都有现实机制支撑。',
        necessity: '（演示）必要性：若没有信息更充分、供需匹配更精准这一前提，交易成本不会下降，新增机会也无从出现；反着说，对方必须证明效率提升来自别处。',
        clarity: '（演示）清晰性：一句话版本——「信息更准、浪费更少，需求更大、机会更多。」',
      },
      evidenceNeeds: [
        { description: '近三年官方发布的行业规模与效率变化统计数据', type: '统计数据' },
        { description: '权威机构发布的岗位/业态结构变化年度报告', type: '统计数据' },
      ],
      priority: 'core',
    },
    {
      title: '（演示）降低门槛与扩大可及性',
      claim: '（演示）该事物让原本难以获得的服务或机会覆盖更多人群，缩小不同群体之间的可及性差距。',
      mechanism: '（演示）因为使用门槛与边际成本下降，原本被排除在外的群体也能参与；参与扩大后，需求侧的多样性又反过来改善供给质量。',
      logicChain: {
        sufficiency: '（演示）充分性：门槛与边际成本下降→更多群体能参与→覆盖扩大、供给质量提升。',
        necessity: '（演示）必要性：若门槛没有下降，弱势群体仍被排除在外，覆盖扩大就无从谈起；对方若主张覆盖扩大，也必须解释门槛如何降低。',
        clarity: '（演示）清晰性：一句话版本——「门槛降下来，更多人用得上，供给反而更好。」',
      },
      evidenceNeeds: [
        { description: '权威机构或学术研究关于覆盖人群与使用门槛的调研数据', type: '学术研究' },
        { description: '不同地区/行业落地应用的典型案例', type: '典型案例' },
      ],
      priority: 'support',
    },
    {
      title: '（演示）风险可控与制度回应',
      claim: '（演示）该事物带来的风险是真实的，但可以通过制度设计与配套措施加以控制，不应因风险而否定整体收益。',
      mechanism: '（演示）因为风险主要来自规则缺位与执行偏差，而非事物本身；建立准入、披露与救济机制后，风险发生率和损害程度都会下降。',
      logicChain: {
        sufficiency: '（演示）充分性：规则缺位是风险主因→补上准入、披露与救济→发生率与损害程度下降。',
        necessity: '（演示）必要性：若不区分「事物本身的风险」与「制度缺位放大的风险」，就会把可治理的问题误判为不可治理；对方必须证明风险无法通过制度回应。',
        clarity: '（演示）清晰性：一句话版本——「风险多来自没规矩，而不是技术本身，补规矩就能控。」',
      },
      evidenceNeeds: [
        { description: '现行政策法规原文与监管框架条款', type: '政策法规' },
        { description: '学术研究或权威报告关于风险发生率与治理效果的评估', type: '学术研究' },
      ],
      priority: 'support',
    },
  ],
  opposingArguments: [
    {
      title: '（演示）短期成本与转型阵痛',
      evidence: '（演示）行业调整期的成本上升、岗位替换与适应成本相关报道与案例',
      counterData: '（演示）对方可能引用「转型期失业人数上升/企业成本上升」的短期数据。口径拆解：先看年份是否只取调整初期、再看基数是否被放大、区分存量岗位替换与增量新岗位，并追问是否计入配套补偿后的净成本；我方准备用更长周期与全国口径的对照数据回应（不写具体数字）。',
      response: '（演示）承认短期成本真实存在，但用长期收益与配套过渡政策对冲：把比较标准拉回长期总福利，并提出分阶段实施与补偿安排。',
      priority: 'must',
    },
    {
      title: '（演示）加剧不平等与数字鸿沟',
      evidence: '（演示）不同群体使用能力差异、资源获取不均的调研与案例',
      counterData: '（演示）对方可能引用「弱势群体使用率更低/差距扩大」的调研。口径拆解：区分「使用率差距」与「可及性差距」、看是总量还是人均、是存量资源还是新增覆盖，并核对样本是否只覆盖发达地区；我方准备以普惠覆盖与能力建设措施的落地数据对冲。',
      response: '（演示）切割：问题不在事物本身而在配套制度缺位；我方方案包含普惠覆盖与能力建设措施，并承认对方指出的风险需要制度回应。',
      priority: 'should',
    },
    {
      title: '（演示）风险被低估、监管滞后',
      evidence: '（演示）风险事件与监管空白的研究、评论与典型案例',
      counterData: '（演示）对方可能用极端个案或早期风险事件说明「监管跟不上」。口径拆解：追问事件发生的时间与监管是否已更新、是个案还是整体发生率、基数多大；区分存量风险与增量风险，并要求对方证明风险不可通过制度回应。',
      response: '（演示）承认风险，但以试点经验与制度回应说明可控；同时指出对方以极端个案代替整体评估，比较口径不一致。',
      priority: 'should',
    },
    {
      title: '（演示）存在更优替代方案',
      evidence: '（演示）替代方案的可行性评估、成本比较与国际经验',
      counterData: '（演示）对方可能引用其他地区/国家的替代方案成本更低。口径拆解：核对制度背景、统计口径与执行主体是否可比，区分短期补贴成本与长期制度成本；追问替代方案由谁执行、覆盖多少人、有没有落地案例。',
      response: '（演示）追问替代方案的成本与执行主体，比较两者在覆盖范围、落地成本与副作用上的差异，证明我方方案在损益比较上更优。',
      priority: 'can-concede',
    },
  ],
  crossExamination: [
    {
      stage: '摸',
      question: '（演示）您方是否同意，判断利弊要看长期整体，而不是只看转型初期的短期成本？',
      anchor: '（演示）对方承认要看长期，则「长期比较」的战场被锁定。',
      expectedAnswer: '（演示）对方可能笼统回答「也要看短期」，但不否认长期。',
      followUp: '（演示）既然对方也承认要看长期，那么按长期标准，我方的收益是否更可持续？',
      pullBack: '（演示）您还没有回答是否同意「要看长期整体」，可以再回答一下吗？',
      target: '（演示）对方一辩（立论定调者，先确认其比较标准）',
    },
    {
      stage: '打',
      question: '（演示）您方说「短期成本很高」，具体占比是多少、由谁举证？这个成本是存量岗位被替换，还是新增岗位也在减少？',
      anchor: '（演示）对方拿不出具体占比与举证，「成本不可控」的论断被锚定为未证成。',
      expectedAnswer: '（演示）对方可能说「很多」「有些行业」，但给不出占比与来源。',
      followUp: '（演示）如果只是存量替换、增量岗位也在出现，是否说明净成本并没有您方说的那么大？',
      pullBack: '（演示）您方还没有回答占比和举证责任，请先回答：这个数字是多少、来源是谁？',
      target: '（演示）对方二辩（通常负责数据与质询）',
    },
    {
      stage: '结',
      question: '（演示）谢谢，那我小结一下：您方也承认要看长期、且拿不出短期成本的具体占比与一手来源——所以「成本不可控」只是感觉，我方长期净收益的论证您方并未正面回应。',
      anchor: '（演示）小结锚点：对方承认看长期 + 未举证成本占比 → 「成本不可控」不成立。',
      expectedAnswer: '（演示）对方可能试图打断或改口说「我们说的是结构性成本」。',
      followUp: '（演示）质询小结再 Q 一遍：那请对方明确，结构性成本有没有可核实的数据来源？没有的话，这个点是否还成立？',
      pullBack: '（演示）小结时间属于我方，请不要打断；您方若不同意刚才的归纳，可以在小结后回应。',
      target: '（演示）对方一辩/二辩（对小结有回应责任）',
    },
    {
      stage: '堵',
      question: '（演示）您方一直在讲「其他方案更好」，请问您方替代方案由谁执行、覆盖多少人、成本谁承担？',
      anchor: '（演示）对方若回避执行主体与覆盖范围，「更优替代方案」被锚定为空谈。',
      expectedAnswer: '（演示）对方可能绕开问题，转而继续批评我方风险。',
      followUp: '（演示）您方还没有回答执行主体与覆盖人数，请正面回答，否则我们只能认为没有可落地的替代方案。',
      pullBack: '（演示）您好，您没有回答我的问题，请先回答替代方案由谁执行、覆盖多少人，可以再回答一下吗？',
      target: '（演示）对方四辩（总结者，若其接不住则反证对方方案空泛）',
    },
  ],
  redLines: [
    {
      statement: '（演示）无论对方怎么举证，我们绝不松口「收益是长期且整体存在的」这一底线。',
      why: '（演示）这是整场立论的地基，一旦承认收益不成立，后续所有论点都会被连根拔起。',
      pushBack: '（演示）对方短期数据只能说明代价要管理，不能说明长期收益不存在；请把短期成本放回长期比较里看。',
    },
    {
      statement: '（演示）我们绝不承认「风险不可控」；可控与否看制度是否补位，而不是看个案多吓人。',
      why: '（演示）风险可控是回应对方全部风险类论点的总闸门。',
      pushBack: '（演示）如果对方拿个案说事，我们就追问发生率、基数与时间；如果对方拿发生率说事，我们就追问制度是否已经补位。',
    },
    {
      statement: '（演示）我们绝不松口「技术本身有错」；问题在规则缺位，不在事物本身。',
      why: '（演示）守住「问题可治理」，才能把比较拉回收益与代价的净额。',
      pushBack: '（演示）对方若说「就是技术坏」，请其解释为什么同样的技术在制度完善地区风险明显下降。',
    },
  ],
  concessions: [
    {
      item: '（演示）承认短期转型阵痛与部分群体适应成本真实存在',
      exchangeFor: '（演示）换取对方承认「应该看长期整体净收益」并进入我方比较标准',
      script: '（演示）我方承认短期成本真实存在，也正因如此才需要配套过渡；但既然双方都同意要看长期，那么请对方回应长期净收益的问题。',
    },
    {
      item: '（演示）承认「若完全没有任何监管配套，风险会放大」',
      exchangeFor: '（演示）换取对方承认「风险可控与否取决于制度回应」而非技术本身',
      script: '（演示）我方从不主张不要监管；恰恰相反，我方主张用准入、披露与救济把风险压下去——这一点对方应该没有异议吧？',
    },
  ],
  positionPlan: [
    {
      position: '一辩',
      focus: '（演示）定义 + 判准 + 陈词：把公平合理的定义与主判准立起来，先手占住比较标准。',
      actions: [
        '（演示）用公平合理的定义界定关键词并写明判断边界与我方取位，预判对方可能抢的定义',
        '（演示）立起主判准并说明为什么我方判准更合题、对方判准如何拆',
        '（演示）陈词围绕判准搭论点树，每个论点写清机制与逻辑链三要求',
        '（演示）接质询守住底线口供，承认既定事实，不松核心立场',
      ],
      pitfalls: ['（演示）定义明显切题、只为自方方便', '（演示）不问判准（稿中已写明）', '（演示）数据交给 AI 编'],
    },
    {
      position: '二辩',
      focus: '（演示）质询 + 阐释 + 铺垫：抓纰漏、摸底线、建共识、确认战场，并把线索留给三辩。',
      actions: [
        '（演示）攻击纰漏：先抓对方稿中明显讲错、讲不通的点，不问稿里已写明的判准/定义',
        '（演示）摸底线并建立共识：「您方同不同意……」把对方承认的话锁定为战场',
        '（演示）确认战场后把线索留给三辩；阐释一辩观点时补真实数据与事例，为三辩/四辩铺垫',
      ],
      pitfalls: ['（演示）问蠢问题（问稿里已有的东西）', '（演示）被对方牵着走', '（演示）只进攻不铺垫'],
    },
    {
      position: '三辩',
      focus: '（演示）摸打结堵 + 质询小结：纯进攻位，每组质询都要打出一个锚点并当场小结。',
      actions: [
        '（演示）摸：简单是非问题探对方论点/前提/底线，不接就换点摸，要轻、让对方不设防',
        '（演示）打：追占比/数据/举证（「有些/很多」追到多少、谁举证），把对方拉进我方例子',
        '（演示）结：当场一句话小结锚定对方承认了什么；质询里结一次、质询小结再 Q 一遍',
        '（演示）堵：对方跑题/回避时用盘问方打断权拉回（先客气后严肃）；选对方最弱辩位盘问；不人身攻击、合理问题要允许回答',
      ],
      pitfalls: ['（演示）没小结（打完不锚定）', '（演示）被反客为主/被对方牵着走', '（演示）乱扯跑题、脱离我方判准与论证'],
    },
    {
      position: '四辩',
      focus: '（演示）打扫战场 + 逻辑总结 + 价值升华：约 1 分钟补答与点名，再顺着逻辑链收束、回扣判准升华。',
      actions: [
        '（演示）打扫战场：我方没答的补答，对方没答的点名再问（记在场上本子上）',
        '（演示）逻辑总结：按逻辑链（完整/清晰/充分必要）收束全场，说明我方为何成立、对方为何未证成',
        '（演示）价值升华：回扣判准与价值，建立在事实层与逻辑收束之后，不空喊金句',
      ],
      pitfalls: ['（演示）上来就升华（没打扫战场）', '（演示）不记录场上未答问题', '（演示）总结不落逻辑链'],
    },
    {
      position: '自由辩',
      focus: '（演示）弹药库 + 站起/让位规则：每人 15–20 条短回应，同队同时站起用眼神让位。',
      actions: [
        '（演示）按判准与战场整理每人 15–20 条短平快回应',
        '（演示）同队同时站起用眼神让位，不抢麦',
        '（演示）节奏短平快，长论证留给申论/小结',
      ],
      pitfalls: ['（演示）抢麦/重复同一个点', '（演示）长论证不切题', '（演示）脱离判准与战场'],
    },
  ],
  mootPlan: {
    rounds: [
      {
        name: '模辩 1',
        goal: '（演示）对齐定义与判准共识，检查立论是否一句话讲得清',
        tasks: [
          '（演示）各自持方完整立论，检验定义是否公平合理、能站住',
          '（演示）交叉检验判准合题性与判准防御（为什么我方判准更合题、对方会怎么拆）',
          '（演示）用逻辑链三要求逐条自检论点（完整/清晰/充分必要）',
        ],
        checkpoints: [
          '（演示）一辩能在 30 秒内讲清我方判准与判断边界',
          '（演示）全队对「这场比赛比什么才算我方赢」无分歧',
          '（演示）每个论点都能回答「反着说通不通」',
        ],
      },
      {
        name: '模辩 2',
        goal: '（演示）检验数据对冲与攻防预判，暴露资料缺口与口径风险',
        tasks: [
          '（演示）针对每个核心论点演练「对方数据对冲 → 我方口径拆解」',
          '（演示）模拟预判的对方核心论点，逐条走「回应 + 数据对冲 + 底线」',
          '（演示）用「摸—打—结—堵」演练 2–3 组质询并做质询小结',
        ],
        checkpoints: [
          '（演示）每个核心数据都准备了对方反数据与口径拆解',
          '（演示）预判论点全部有回应要点，且至少 2 条有数据对冲思路',
          '（演示）质询每组都有锚点（小结句）与拉回话术',
        ],
      },
      {
        name: '模辩 3',
        goal: '（演示）全真流程与计时，检验摸打结堵、打扫战场与辩位配合',
        tasks: [
          '（演示）按正式赛制全流程计时（含立论、质询、自由辩、总结陈词）',
          '（演示）三辩演练摸打结堵并做质询小结；四辩演练 1 分钟打扫战场 + 逻辑总结 + 价值升华',
          '（演示）自由辩按弹药库短平快回应，同队同时站起用眼神让位',
        ],
        checkpoints: [
          '（演示）四辩能点名对方未答问题并补答我方未答问题',
          '（演示）三辩每组质询都能当场锚定小结',
          '（演示）自由辩不抢麦、不重复同一个点，每人有 15–20 条短回应可用',
        ],
      },
    ],
    rules: [
      '（演示）正赛前至少打 3 场模辩，不靠临场凭空「现挂」',
      '（演示）每场换不同对手/持方，避免只适应一种打法',
      '（演示）每场记录暴露的问题，并回补到提纲与共享资料',
      '（演示）数据与口径必须亲自核实，不能由 AI 代写或编造',
    ],
  },
};

// 默认演示提纲对应的 6 条证据需求（当证据检索建议提示词里解析不到 needId 时兜底）
const MOCK_NEED_FALLBACK = [
  { argumentId: 'arg_demo_1', needId: 'need_demo_1_1', description: '近三年官方发布的行业规模与效率变化统计数据' },
  { argumentId: 'arg_demo_1', needId: 'need_demo_1_2', description: '权威机构发布的岗位/业态结构变化年度报告' },
  { argumentId: 'arg_demo_2', needId: 'need_demo_2_1', description: '权威机构或学术研究关于覆盖人群与使用门槛的调研数据' },
  { argumentId: 'arg_demo_2', needId: 'need_demo_2_2', description: '不同地区/行业落地应用的典型案例' },
  { argumentId: 'arg_demo_3', needId: 'need_demo_3_1', description: '现行政策法规原文与监管框架条款' },
  { argumentId: 'arg_demo_3', needId: 'need_demo_3_2', description: '学术研究或权威报告关于风险发生率与治理效果的评估' },
];

/** 从 evidence-suggestions 的 user prompt 中解析论点/证据需求 ID（与 prompts.js 输出格式对应） */
function parseOutlinePairs(userText) {
  const lines = String(userText || '').split('\n');
  const pairs = [];
  const argIds = [];
  let currentArg = null;
  for (const line of lines) {
    const mArg = line.match(/- argumentId:\s*([A-Za-z0-9_-]+)/);
    if (mArg) {
      currentArg = mArg[1];
      if (!argIds.includes(currentArg)) argIds.push(currentArg);
      continue;
    }
    const mNeed = line.match(/needId:\s*([A-Za-z0-9_-]+)\s*｜\s*描述：(.+?)\s*｜\s*类型：/);
    if (mNeed && currentArg) {
      pairs.push({ argumentId: currentArg, needId: mNeed[1], description: mNeed[2].trim() });
    }
  }
  return { pairs, argIds };
}

function mockEvidenceSuggestions(topic, userText) {
  const topicShort = String(topic || '本辩题').replace(/[（(]演示[）)]/g, '').trim().slice(0, 24) || '本辩题';
  let { pairs, argIds } = parseOutlinePairs(userText);
  if (pairs.length === 0 && argIds.length === 0) {
    pairs = MOCK_NEED_FALLBACK;
    argIds = [...new Set(pairs.map(p => p.argumentId))];
  }
  const items = [];
  if (pairs.length === 0) {
    // 提纲中的论点都没有证据需求：给每个论点一条 needId=null 的补充建议
    for (const argumentId of argIds) items.push({ argumentId, needId: null, description: '' });
  } else {
    const withNeeds = new Set(pairs.map(p => p.argumentId));
    for (const argumentId of argIds) {
      if (!withNeeds.has(argumentId)) items.push({ argumentId, needId: null, description: '' });
    }
    items.push(...pairs);
  }

  const suggestions = items.map((item, i) => {
    const needShort = (item.description || '论点相关证据').replace(/\s+/g, '').slice(0, 20);
    const templates = [
      [`${topicShort} ${needShort} 2025 官方统计数据 年度报告`, `正查：查找支撑「${needShort}」的官方统计数据或部委年度报告`],
      [`${topicShort} ${needShort} 2024-2025 权威机构 调研报告`, `正查：查找权威机构/行业协会对「${needShort}」的调研与口径说明`],
      [`${topicShort} ${needShort} 学术论文 2023-2025 实证研究`, `正查：查找学术论文对「${needShort}」的实证分析`],
      [`${topicShort} ${needShort} 典型案例 2024-2025 实践`, `正查：查找可用于论证「${needShort}」的真实案例`],
    ];
    const a = templates[i % templates.length];
    const b = templates[(i + 1) % templates.length];
    const counterQuery = `${topicShort} ${needShort} 反对 质疑 失败案例 成本 2024-2025`;
    const verifyQuery = `${topicShort} ${needShort} 国家统计局 原始出处 统计口径 发布时间 2025`;
    return {
      argumentId: item.argumentId,
      needId: item.needId,
      queries: [
        { query: a[0].slice(0, 100), purpose: a[1], kind: 'support' },
        { query: b[0].slice(0, 100), purpose: b[1], kind: 'support' },
        { query: counterQuery.slice(0, 100), purpose: `反查：找对方可能用来对冲「${needShort}」的反数据、失败案例与成本质疑`, kind: 'counter' },
        { query: verifyQuery.slice(0, 100), purpose: `口径核实：核对「${needShort}」的原始出处、统计口径、年份与一手来源`, kind: 'verify' },
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文', '主流媒体'],
      counterSearch: `用「${topicShort} ${needShort} 反对 质疑 失败案例 成本 基数」等检索词做反面检索，提前找对方可能引用的相反证据与口径拆解点。`,
      verificationTips: '核对发布机构、发布时间与统计口径（时间/地域/样本/指标定义），区分存量增量与总量人均，优先引用一手来源、警惕二手转述；数据须亲自核实，AI 只做填充。演示检索词仅作演示，请以真实检索结果为准。',
    };
  });
  return { suggestions };
}

function mockChat(body) {
  const msgs = body.messages || [];
  const system = msgs[0]?.content || '';
  const toolNames = (body.tools || []).map(t => t.function.name);
  const toolResults = msgs.filter(m => m.role === 'tool');
  const topic = (msgs[1]?.content.match(/"(.+?)"/) || [])[1] || '这个辩题';

  // 需要调工具时：优先检索本场资料库（备赛共享资料也在这里），资料库没命中且可联网时再搜网页。
  // 这样用备赛资料开赛时，演示发言会引用备赛材料（[S1]…），验证报告的 prepCitationShare 才有意义。
  if (toolNames.length > 0 && body.tool_choice !== 'none') {
    const hasLibrary = toolNames.includes('search_library');
    const hasWeb = toolNames.includes('web_search');
    const lastTool = toolResults[toolResults.length - 1];
    const lastHadSources = lastTool ? /S\d+/.test(lastTool.content) : false;
    let nextTool = null;
    if (toolResults.length === 0) {
      nextTool = hasLibrary ? 'search_library' : (hasWeb ? 'web_search' : null);
    } else if (toolResults.length === 1 && hasLibrary && hasWeb && !lastHadSources) {
      nextTool = 'web_search'; // 资料库为空/没命中 → 退回联网搜索
    }
    if (nextTool) {
      const args = JSON.stringify({ query: `${topic} 数据 研究` });
      const callId = `call_mock_${toolResults.length + 1}`;
      return [
        delta({ tool_calls: [{ index: 0, id: callId, type: 'function', function: { name: nextTool, arguments: args.slice(0, 8) } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(8) } }] }),
      ];
    }
  }

  const ids = [...new Set((toolResults.map(m => m.content).join('\n').match(/S\d+/g) || []))];

  if (system.includes('资料研究员')) {
    return textToChunks(JSON.stringify({
      materials: [
        { title: '行业报告要点', type: '统计数据', content: '（演示数据）报告给出了相关岗位变化的统计。', usage: '正方用于论证新增机会', sourceIds: ids.slice(0, 1) },
        { title: '学术研究结论', type: '学术研究', content: '（演示数据）研究讨论了替代效应与创造效应。', usage: '反方用于强调转型成本', sourceIds: ids.slice(1, 2) },
        { title: '没有来源的材料', type: '典型案例', content: '这条会被后端丢弃。', usage: '演示校验', sourceIds: ['S99'] },
      ],
    }));
  }
  if (system.includes('辩论策略分析')) {
    return textToChunks(JSON.stringify({
      topicSummary: `（演示）围绕“${topic}”的利弊权衡`,
      keyConcepts: ['利', '弊'],
      affirmativeArguments: [{ point: '提升效率', evidence: '演示论据' }],
      negativeArguments: [{ point: '带来风险', evidence: '演示论据' }],
      clashPoints: ['长期还是短期'],
      debateTips: '先界定比较标准。',
    }));
  }
  // 备赛模块：论点提纲（system 含「备赛提纲」）
  if (system.includes('备赛提纲')) {
    return textToChunks(JSON.stringify(MOCK_OUTLINE));
  }
  // 备赛模块：证据检索建议（system 含「证据检索建议」）；按提示词里的论点/需求 ID 生成对应建议
  if (system.includes('证据检索建议')) {
    return textToChunks(JSON.stringify(mockEvidenceSuggestions(topic, msgs[1]?.content || '')));
  }
  const cite = ids[0] ? `[${ids[0]}]` : '';
  return textToChunks(`（演示发言）谢谢主席。根据资料${cite}，我方认为应当从长期影响来比较利弊。对方忽略了转型成本[S99]，这一点请对方回应。`);
}

function mockSearch(body) {
  const q = body.query || '';
  return {
    code: 200,
    data: {
      webPages: {
        value: [1, 2, 3].map(i => ({
          name: `（演示网页${i}）${q}`,
          url: `https://example.com/mock/${encodeURIComponent(q)}/${i}`,
          summary: `这是关于“${q}”的第 ${i} 条演示搜索摘要。`,
          siteName: 'example.com',
          datePublished: '2026-11-01T00:00:00Z',
        })),
      },
    },
  };
}

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    setTimeout(() => {
      if (req.url.endsWith('/chat/completions')) return sseChunks(res, mockChat(body));
      if (req.url.startsWith('/v1/web-search')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(mockSearch(body)));
      }
      res.writeHead(404).end();
    }, 300);
  });
});

// 仅直接运行时启动服务；被测试 require 时只导出 mockChat/mockSearch 等纯函数
if (require.main === module) {
  mock.listen(MOCK_PORT, () => {
    Object.assign(process.env, {
      OPENAI_BASE_URL: `http://127.0.0.1:${MOCK_PORT}/v1`,
      OPENAI_API_KEY: 'mock',
      DEFAULT_MODEL: 'mock-model',
      SEARCH_PROVIDER: 'bocha',
      BOCHA_API_KEY: 'mock',
      BOCHA_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
    });
    console.log(`假模型和假搜索运行在 http://127.0.0.1:${MOCK_PORT}`);
    const { createApp } = require('../src/index');
    const PORT = process.env.PORT || 3001;
    createApp().listen(PORT, () => console.log(`辩论竞技场后端（演示模式）运行在 http://localhost:${PORT}`));
  });
}

module.exports = {
  mockChat,
  mockSearch,
  mockEvidenceSuggestions,
  parseOutlinePairs,
  MOCK_OUTLINE,
  MOCK_NEED_FALLBACK,
};
