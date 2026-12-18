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
      definition: '（演示）本辩题中需要首先界定的关键词：明确其内涵、外延与判断边界，避免双方各说各话。',
      note: '（演示）建议先抢占定义权，把讨论限定在可比较的范围内。',
    },
    {
      term: '比较范围',
      definition: '（演示）明确讨论的时间、地域与对象范围，并说明为什么在这一范围内比较。',
      note: '（演示）对方可能扩大或缩小范围，需要准备切割。',
    },
  ],
  criterion: {
    main: '（演示）以长期社会总福利与个体发展的综合影响作为比较标准：谁的收益更可持续、代价更可控，谁就更应该被支持。',
    alternatives: [
      '（演示）以个人权利与自主选择是否被尊重作为判准',
      '（演示）以短期成本与长期收益的权衡作为判准',
    ],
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
      response: '（演示）承认短期成本真实存在，但用长期收益与配套过渡政策对冲：把比较标准拉回长期总福利，并提出分阶段实施与补偿安排。',
      priority: 'must',
    },
    {
      title: '（演示）加剧不平等与数字鸿沟',
      evidence: '（演示）不同群体使用能力差异、资源获取不均的调研与案例',
      response: '（演示）切割：问题不在事物本身而在配套制度缺位；我方方案包含普惠覆盖与能力建设措施，并承认对方指出的风险需要制度回应。',
      priority: 'should',
    },
    {
      title: '（演示）风险被低估、监管滞后',
      evidence: '（演示）风险事件与监管空白的研究、评论与典型案例',
      response: '（演示）承认风险，但以试点经验与制度回应说明可控；同时指出对方以极端个案代替整体评估，比较口径不一致。',
      priority: 'should',
    },
    {
      title: '（演示）存在更优替代方案',
      evidence: '（演示）替代方案的可行性评估、成本比较与国际经验',
      response: '（演示）追问替代方案的成本与执行主体，比较两者在覆盖范围、落地成本与副作用上的差异，证明我方方案在损益比较上更优。',
      priority: 'can-concede',
    },
  ],
  crossExamination: [
    {
      question: '（演示）对方如何衡量短期成本与长期收益？用的是什么时间尺度和判断标准？',
      expectedAnswer: '（演示）对方可能笼统回答“看长期”，但说不出具体比较维度。',
      followUp: '（演示）既然对方也承认要看长期，那么按长期标准，我方的收益是否更可持续？',
    },
    {
      question: '（演示）对方所说的风险，是事物本身导致的，还是制度缺位与执行偏差导致的？',
      expectedAnswer: '（演示）对方可能列举个案风险事件。',
      followUp: '（演示）如果风险主要来自规则缺位，是否应该补制度而不是否定整体收益？',
    },
    {
      question: '（演示）对方引用的数据口径是否包含……？样本与时间范围是什么？',
      expectedAnswer: '（演示）对方可能引用局部或较早的数据。',
      followUp: '（演示）若换成近三年全国口径，结论是否还成立？',
    },
    {
      question: '（演示）按对方的标准，是否任何有风险的新事物都应被禁止？',
      expectedAnswer: '（演示）对方可能回避或说“程度不同”。',
      followUp: '（演示）那么请对方说明判断“程度”的标准，以及与我方判准的差别。',
    },
  ],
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
      [`${topicShort} ${needShort} 2025 官方统计数据 年度报告`, `查找支撑「${needShort}」的官方统计数据或部委年度报告`],
      [`${topicShort} ${needShort} 2024-2025 权威机构 调研报告`, `查找权威机构/行业协会对「${needShort}」的调研与口径说明`],
      [`${topicShort} ${needShort} 学术论文 2023-2025 实证研究`, `查找学术论文对「${needShort}」的实证分析`],
      [`${topicShort} ${needShort} 典型案例 2024-2025 实践`, `查找可用于论证「${needShort}」的真实案例`],
    ];
    const a = templates[i % templates.length];
    const b = templates[(i + 1) % templates.length];
    return {
      argumentId: item.argumentId,
      needId: item.needId,
      queries: [
        { query: a[0].slice(0, 100), purpose: a[1] },
        { query: b[0].slice(0, 100), purpose: b[1] },
      ],
      sourcePriority: ['官方统计', '权威机构报告', '学术论文', '主流媒体'],
      counterSearch: `用「${topicShort} ${needShort} 反对 质疑 失败案例」等检索词做反面检索，提前找对方可能引用的相反证据与回应点。`,
      verificationTips: '核对发布机构、发布时间与统计口径（时间/地域/样本/指标定义），优先引用一手来源；演示检索词仅作演示，请以真实检索结果为准。',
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
