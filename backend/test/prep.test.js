/**
 * 备赛辅助模块测试（docs/dev-contract.md 2.7）。
 * - 全部使用独立临时数据文件（PREP_DATA_FILE 指向系统临时目录），不污染 backend/data/。
 * - 模型用 installFakeModel 模拟；检索用注入的假 provider；validation 用固定数据断言具体数值。
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 必须在 require 路由/服务之前设置临时数据文件，避免读写真实 backend/data/prep-state.json
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-test-'));
const DATA_FILE = path.join(TMP_DIR, 'prep-state.json');
process.env.PREP_DATA_FILE = DATA_FILE;
// 确保测试进程不会走真实联网搜索（无 Key 时 getSearchProvider() 返回 null）
delete process.env.BOCHA_API_KEY;
delete process.env.TAVILY_API_KEY;
delete process.env.SEARCH_PROVIDER;

const express = require('express');
const prep = require('../src/prep');
const { createPrepRouter } = require('../src/routes/prep');
const { textChunks, installFakeModel } = require('./helpers');
const devMock = require('../scripts/dev-mock');

after(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

// ------------------------- 测试小工具 -------------------------

function startApp({ searchProvider = null } = {}) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/prep', createPrepRouter({ dataFile: DATA_FILE, searchProvider }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/prep`;
  return { server, base };
}

async function api(base, method, p, body) {
  const res = await fetch(base + p, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

async function createRoom(base, overrides = {}) {
  const res = await api(base, 'POST', '/rooms', {
    topic: '人工智能利大于弊',
    memberId: 'm_owner',
    memberName: '小王',
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.room;
}

/** 假模型用的标准提纲 JSON（不带 id，用于测试自动补全/保留旧 id；含 §4 培训新增字段） */
function fakeOutline(overrides = {}) {
  return {
    definitions: [{ term: '效率', definition: '投入产出比', note: '避免只看短期' }],
    criterion: {
      main: '社会总福利',
      alternatives: ['个人权利'],
      defense: '长期总福利更合题：能同时衡量收益与代价，避免只算短期成本。',
      opponentCriterion: '对方可能以个人权利为判准；拆法是指出其忽略公共外部性与弱势群体可及性。',
    },
    battlefields: [{ name: '长期 vs 短期', note: '对方强调短期成本', advantage: 'ours' }],
    arguments: [
      {
        title: '自动化提升就业效率',
        claim: '自动化降低重复劳动成本，提升就业效率并创造新岗位',
        mechanism: '因为自动化接管重复劳动，所以单位时间产出上升',
        logicChain: {
          sufficiency: '重复劳动被接管，单位时间产出上升，效率提升成立。',
          necessity: '没有自动化接管这一前提，效率提升就缺少机制来源。',
          clarity: '一句话：机器接重复活，人做更值钱的事，效率自然升。',
        },
        evidenceNeeds: [{ description: '近三年官方就业效率统计数据', type: '统计数据' }],
        priority: 'core',
      },
      {
        title: '扩大优质教育覆盖',
        claim: '优质教育资源向欠发达地区覆盖，促进教育公平',
        mechanism: '因为在线资源边际成本低，所以覆盖范围扩大',
        logicChain: {
          sufficiency: '边际成本低使资源可复制，覆盖范围扩大，公平改善。',
          necessity: '若边际成本不低，欠发达地区难以获得同等资源，覆盖难以扩大。',
          clarity: '一句话：一份课能复制给更多人，覆盖自然扩大。',
        },
        evidenceNeeds: [{ description: '权威机构关于教育资源覆盖的调研', type: '学术研究' }],
        priority: 'support',
      },
    ],
    opposingArguments: [
      { title: '人工智能导致大规模失业', evidence: '行业裁员报道与岗位替代研究', counterData: '对方可能引短期裁员数据；拆年份、看总量还是人均、区分存量替换与新增岗位。', response: '承认短期替代，但长期创造新岗位', priority: 'must' },
      { title: '人工智能加剧教育不平等', evidence: '数字鸿沟调研', counterData: '对方可能用使用率差距；拆样本地域、看可及性而非仅使用率、用普惠覆盖数据对冲。', response: '制度配套与普惠措施', priority: 'should' },
    ],
    crossExamination: [
      { stage: '摸', question: '对方如何衡量短期成本与长期收益？', anchor: '对方承认要看长期，锁定长期比较战场。', expectedAnswer: '看长期', followUp: '按长期标准，我方收益是否更可持续？', pullBack: '您还没回答是否同意要看长期，可以再回答一下吗？', target: '对方一辩' },
      { stage: '打', question: '风险来自技术本身还是制度缺位？', anchor: '对方承认制度缺位，则风险可控。', expectedAnswer: '制度缺位', followUp: '那是否应该补制度而不是否定收益？', pullBack: '您方还没回答风险主要来源，请先回答。', target: '对方二辩' },
      { stage: '结', question: '对方数据口径是什么？', anchor: '小结：对方数据为局部口径，未证成整体结论。', expectedAnswer: '局部数据', followUp: '换成全国口径是否还成立？', pullBack: '小结时间属于我方，请先听完归纳。', target: '对方三辩' },
    ],
    redLines: [
      { statement: '绝不松口长期整体收益存在', why: '这是整场立论地基', pushBack: '短期成本不否定长期收益，请放回长期比较。' },
      { statement: '绝不承认风险不可控', why: '可控与否看制度是否补位', pushBack: '请追问发生率与基数，个案不能代替整体。' },
    ],
    concessions: [
      { item: '承认短期转型阵痛真实存在', exchangeFor: '换取对方承认要看长期整体净收益', script: '我方承认短期成本，也正因如此需要配套过渡，但请对方回应长期净收益。' },
    ],
    positionPlan: [
      { position: '一辩', focus: '定义+判准+陈词', actions: ['用公平合理的定义界定关键词并写明判断边界', '立起主判准并说明为什么更合题'], pitfalls: ['定义明显切题', '不问判准'] },
      { position: '二辩', focus: '质询+阐释+铺垫', actions: ['攻击纰漏', '摸底线并建立共识', '把线索留给三辩'], pitfalls: ['问蠢问题', '被对方牵着走'] },
      { position: '三辩', focus: '摸打结堵', actions: ['摸：简单是非问题探前提', '打：追占比/数据/举证', '结：当场小结锚定', '堵：跑偏时拉回'], pitfalls: ['没小结', '被反客为主'] },
      { position: '四辩', focus: '打扫战场+逻辑总结+价值升华', actions: ['约 1 分钟打扫战场：补答与点名', '逻辑总结收束', '价值升华回扣判准'], pitfalls: ['上来就升华', '不记录未答问题'] },
      { position: '自由辩', focus: '弹药库+让位规则', actions: ['每人 15–20 条短回应', '同时站起用眼神让位'], pitfalls: ['抢麦/重复同一个点', '长论证不切题'] },
    ],
    mootPlan: {
      rounds: [
        { name: '模辩 1', goal: '定义与判准共识', tasks: ['完整立论', '交叉检验判准防御'], checkpoints: ['30 秒讲清判准', '全队无分歧'] },
        { name: '模辩 2', goal: '数据对冲与攻防预判', tasks: ['演练数据对冲', '摸打结堵质询'], checkpoints: ['每个核心数据有反数据拆解', '每组质询有锚点与拉回'] },
        { name: '模辩 3', goal: '全真流程与计时', tasks: ['全流程计时', '演练打扫战场与价值升华'], checkpoints: ['四辩能点名未答问题', '三辩当场锚定小结'] },
      ],
      rules: ['正赛前至少 3 场模辩', '换不同对手/持方', '每场记录暴露问题并回补提纲与共享资料', '数据与口径亲自核实'],
    },
    ...overrides,
  };
}

/** 假模型用的证据检索建议：按当前提纲的论点/需求 ID 动态生成（含 support/counter/verify 三类 kind） */
function fakeSuggestions(room, extra = []) {
  const suggestions = room.dossier.arguments.flatMap(arg => arg.evidenceNeeds.map(need => ({
    argumentId: arg.id,
    needId: need.id,
    queries: [
      { query: `${need.description} 2025 官方统计`, purpose: `证明「${need.description}」`, kind: 'support' },
      { query: `${arg.title} 学术研究 2024-2025`, purpose: '补充学理依据', kind: 'support' },
      { query: `${arg.title} 反对 失败案例 成本 2024-2025`, purpose: '反查对方可能引用的反数据', kind: 'counter' },
      { query: `${arg.title} 统计口径 原始出处 2025`, purpose: '核验口径与原始出处', kind: 'verify' },
    ],
    sourcePriority: ['官方统计', '权威机构报告', '学术论文'],
    counterSearch: '搜索相反证据与失败案例',
    verificationTips: '核对口径与发布时间',
  })));
  return { suggestions: [...suggestions, ...extra] };
}

function makeSearchProvider(resultsByQuery = {}) {
  const queries = [];
  const opts = [];
  return {
    name: 'fake',
    queries,
    opts,
    async search(query, o) {
      queries.push(query);
      opts.push(o);
      return resultsByQuery[query] || resultsByQuery['*'] || [];
    },
  };
}

const MATERIALS = {
  m1: { title: '国家统计局：人工智能与就业效率年度数据', content: '（测试）近三年就业效率变化统计。', url: 'https://stats.gov.cn/ai-jobs-2025', type: '统计数据', verified: true },
  m2: { title: '中国信息通信研究院 人工智能就业影响报告', content: '（测试）岗位结构变化报告。', url: 'https://caict.ac.cn/ai-report-2025', type: '统计数据', verified: true },
  m3: { title: '教育部 优质教育资源覆盖调研', content: '（测试）教育资源覆盖调研。', url: 'https://moe.gov.cn/edu-2025', type: '统计数据', verified: true },
  m4: { title: '某媒体评论：人工智能的隐忧', content: '（测试）风险评论。', url: 'https://news.example.com/ai-risk', type: '新闻事件', verified: false },
};

async function addMaterial(base, roomId, material, memberId = 'm_owner') {
  const res = await api(base, 'POST', `/rooms/${roomId}/materials`, { memberId, material });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data;
}

async function patchDossier(base, roomId, patch, memberId = 'm_owner') {
  const res = await api(base, 'PATCH', `/rooms/${roomId}/dossier`, { memberId, patch });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.room;
}

// =========================================================================
// 1. 房间创建 / 加入 / 列表 / 权限
// =========================================================================

test('创建房间：201、默认值、邀请码与参数校验', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());

  // 校验：缺 memberId / 空 topic / 超长 topic / 非法枚举
  let r = await api(base, 'POST', '/rooms', { topic: '人工智能利大于弊' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /memberId/);
  r = await api(base, 'POST', '/rooms', { topic: '   ', memberId: 'm1' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /辩题/);
  r = await api(base, 'POST', '/rooms', { topic: 'x'.repeat(201), memberId: 'm1' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /200/);
  r = await api(base, 'POST', '/rooms', { topic: '辩题', memberId: 'm1', side: 'pro' });
  assert.equal(r.status, 400);
  r = await api(base, 'POST', '/rooms', { topic: '辩题', memberId: 'm1', format: '奇葩赛制' });
  assert.equal(r.status, 400);
  r = await api(base, 'POST', '/rooms', { topic: '辩题', memberId: 'm1', debateType: 'fact' });
  assert.equal(r.status, 400);

  // 默认值
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });
  assert.match(room.id, /^prep_[0-9a-f]+$/);
  assert.match(room.code, /^[A-Z2-9]{6}$/);
  assert.equal(room.name, '正方备赛组');
  assert.equal(room.topic, '人工智能利大于弊');
  assert.equal(room.side, 'affirmative');
  assert.equal(room.format, '华辩');
  assert.equal(room.debateType, 'auto');
  assert.equal(room.members.length, 1);
  assert.equal(room.members[0].id, 'm_owner');
  assert.equal(room.members[0].name, '小王');
  assert.equal(room.members[0].role, 'owner');
  assert.ok(room.createdAt && room.updatedAt);
  assert.deepEqual(room.materials, []);
  assert.deepEqual(room.validationReports, []);
  assert.deepEqual(room.stats, {
    materialCount: 0, verifiedCount: 0, contributorCount: 0, commentCount: 0,
    needCount: 0, coveredNeedCount: 0, suggestionCount: 0, searchedSuggestionCount: 0,
  });
  for (const key of ['definitions', 'battlefields', 'arguments', 'opposingArguments', 'crossExamination', 'evidenceSuggestions', 'redLines', 'concessions', 'positionPlan']) {
    assert.ok(Array.isArray(room.dossier[key]), key);
  }
  assert.equal(room.dossier.criterion, null);
  assert.equal(room.dossier.generatedAt, null);
  assert.equal(room.dossier.outlineVersion, 0);
  assert.equal(room.dossier.suggestionsGeneratedAt, null);
  assert.deepEqual(room.dossier.mootPlan, { rounds: [], rules: [] });
  // 缺省成员名（memberName 为空串 → 默认「辩手」）
  const room2 = await createRoom(base, { topic: '第二题', memberId: 'm2', memberName: '' });
  assert.equal(room2.members[0].name, '辩手');

  // 自定义字段
  const room3 = await createRoom(base, {
    name: '辩论一队', topic: '政府是否应当全面禁止短视频', side: 'negative', format: '新国辩', debateType: 'policy',
    memberId: 'm3', memberName: '小李',
  });
  assert.equal(room3.name, '辩论一队');
  assert.equal(room3.side, 'negative');
  assert.equal(room3.format, '新国辩');
  assert.equal(room3.debateType, 'policy');
  assert.notEqual(room3.code, room.code);
});

test('加入房间：邀请码、重复加入更新昵称、成员列表与只读公开', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  // 使用本测试独有的成员 id，避免共享数据文件里其他测试的房间干扰列表断言
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_join_owner', memberName: '小王' });

  // 邀请码大小写不敏感
  let r = await api(base, 'POST', '/rooms/join', { code: room.code.toLowerCase(), memberId: 'm_join_2', memberName: '小李' });
  assert.equal(r.status, 200);
  assert.equal(r.data.room.members.length, 2);
  assert.equal(r.data.room.members[1].role, 'member');
  assert.equal(r.data.room.members[1].name, '小李');

  // 已是成员：仅更新名字，不重复加人
  r = await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_join_2', memberName: '李同学' });
  assert.equal(r.status, 200);
  assert.equal(r.data.room.members.length, 2);
  assert.equal(r.data.room.members.find(m => m.id === 'm_join_2').name, '李同学');

  // 无效邀请码
  r = await api(base, 'POST', '/rooms/join', { code: 'ZZZZZZ', memberId: 'm_3', memberName: '路人' });
  assert.equal(r.status, 404);
  assert.match(r.data.error, /邀请码无效/);

  // 列表：仅返回该成员所在房间
  r = await api(base, 'GET', `/rooms?memberId=m_join_owner`);
  assert.equal(r.status, 200);
  assert.equal(r.data.rooms.length, 1);
  assert.deepEqual(Object.keys(r.data.rooms[0]).sort(), ['code', 'format', 'id', 'materialCount', 'memberCount', 'name', 'side', 'topic', 'updatedAt'].sort());
  assert.equal(r.data.rooms[0].memberCount, 2);
  assert.equal(r.data.rooms[0].materialCount, 0);
  assert.equal(r.data.rooms[0].code, room.code);
  assert.equal(r.data.rooms[0].id, room.id);

  // 仅加入者也能看到房间；非成员看不到
  r = await api(base, 'GET', `/rooms?memberId=m_join_2`);
  assert.equal(r.data.rooms.length, 1);
  assert.equal(r.data.rooms[0].id, room.id);
  r = await api(base, 'GET', `/rooms?memberId=stranger_join_only`);
  assert.deepEqual(r.data.rooms, []);
  r = await api(base, 'GET', `/rooms`);
  assert.deepEqual(r.data.rooms, []);
  r = await api(base, 'GET', `/rooms/${room.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.room.topic, '人工智能利大于弊');
  r = await api(base, 'GET', '/rooms/prep_nope');
  assert.equal(r.status, 404);
  assert.match(r.data.error, /不存在/);
});

test('房间权限：PATCH 需成员身份；字段校验；非成员 403', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });

  // 非成员 / 缺 memberId → 403
  let r = await api(base, 'PATCH', `/rooms/${room.id}`, { memberId: 'stranger', patch: { name: '改名' } });
  assert.equal(r.status, 403);
  r = await api(base, 'PATCH', `/rooms/${room.id}`, { patch: { name: '改名' } });
  assert.equal(r.status, 403);
  r = await api(base, 'PATCH', `/rooms/${room.id}`, { memberId: 'm_owner' });
  assert.equal(r.status, 400);

  // 成员可改
  r = await api(base, 'PATCH', `/rooms/${room.id}`, {
    memberId: 'm_2',
    patch: { name: '辩论二队', topic: '人工智能利大于弊（改）', side: 'both', format: '奥瑞冈', debateType: 'value' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.room.name, '辩论二队');
  assert.equal(r.data.room.topic, '人工智能利大于弊（改）');
  assert.equal(r.data.room.side, 'both');
  assert.equal(r.data.room.format, '奥瑞冈');
  assert.equal(r.data.room.debateType, 'value');

  // 字段校验
  for (const patch of [{ name: '' }, { name: 'x'.repeat(41) }, { topic: '' }, { topic: 'x'.repeat(201) }, { side: 'x' }, { format: 'x' }, { debateType: 'x' }]) {
    r = await api(base, 'PATCH', `/rooms/${room.id}`, { memberId: 'm_owner', patch });
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.ok(r.data.error && typeof r.data.error === 'string');
  }
  // 未知字段忽略，不报错
  r = await api(base, 'PATCH', `/rooms/${room.id}`, { memberId: 'm_owner', patch: { unknownField: 1 } });
  assert.equal(r.status, 200);
});

// =========================================================================
// 2. 智能引导 guide
// =========================================================================

test('guide：确定性评分、结构完整、缺失项问题与下一步', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });

  let r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  assert.equal(r.status, 200);
  let guide = r.data.guide;

  // 空房间：5 维；setup=65、其余 0 → readiness = round(0.10*65) = round(6.5) = 7
  assert.equal(guide.readiness, 7);
  assert.equal(guide.level, '起步');
  assert.deepEqual(guide.dimensions.map(d => d.key), ['setup', 'framework', 'research', 'clash', 'drill']);
  assert.deepEqual(guide.dimensions.map(d => d.label), ['辩题设定', '拆题立论', '资料证据', '攻防质询', '辩位演练']);
  assert.deepEqual(guide.dimensions.map(d => d.weight), [0.10, 0.30, 0.20, 0.25, 0.15]);
  assert.deepEqual(guide.meta.weights, { setup: 0.10, framework: 0.30, research: 0.20, clash: 0.25, drill: 0.15 });
  assert.equal(guide.dimensions[0].score, 65);
  assert.equal(guide.dimensions[1].score, 0);
  assert.equal(guide.dimensions[2].score, 0);
  assert.equal(guide.dimensions[3].score, 0);
  assert.equal(guide.dimensions[4].score, 0);
  for (const d of guide.dimensions) assert.ok(d.label && d.hint);
  // 空房间各维提示
  assert.match(guide.dimensions[1].hint, /缺主判准/);
  assert.match(guide.dimensions[2].hint, /还没有共享资料/);
  assert.match(guide.dimensions[3].hint, /尚未预判对方论点/);
  assert.match(guide.dimensions[4].hint, /尚未制定模考计划/);

  // steps：8 个步骤，含固定 id 与 action.tab
  assert.deepEqual(guide.steps.map(s => s.id), ['setup', 'outline', 'suggestions', 'research', 'clash', 'drill', 'share', 'validate']);
  const tabs = ['guide', 'outline', 'evidence', 'materials', 'validation'];
  for (const s of guide.steps) {
    assert.ok(['done', 'doing', 'todo'].includes(s.status));
    assert.ok(tabs.includes(s.action.tab), s.action.tab);
    assert.ok(s.action.label && s.title && s.description);
  }
  assert.equal(guide.steps.find(s => s.id === 'outline').status, 'todo');
  assert.equal(guide.steps.find(s => s.id === 'setup').status, 'doing');
  assert.equal(guide.steps.find(s => s.id === 'drill').status, 'todo');
  assert.equal(guide.steps.find(s => s.id === 'drill').action.tab, 'guide');

  // nextActions 1–4 条，优先级递增，首条为生成提纲
  assert.ok(guide.nextActions.length >= 1 && guide.nextActions.length <= 4);
  assert.deepEqual(guide.nextActions.map(a => a.priority), guide.nextActions.map((_, i) => i + 1));
  assert.equal(guide.nextActions[0].id, 'generate-outline');
  assert.equal(guide.nextActions[0].tab, 'outline');

  // questions 2–5 个，针对缺失项（培训口径）
  assert.ok(guide.questions.length >= 2 && guide.questions.length <= 5);
  assert.ok(guide.questions.some(q => q.id === 'q-criterion'));
  assert.ok(guide.questions.some(q => q.id === 'q-opposing'));
  assert.ok(guide.questions.some(q => q.id === 'q-cross'));
  assert.ok(guide.questions.some(q => q.id === 'q-red-lines'));
  assert.ok(guide.questions.some(q => q.id === 'q-criterion' && /比什么才算我方赢/.test(q.question) && /更合题/.test(q.question)));
  for (const q of guide.questions) assert.ok(q.question && q.why && q.placeholder);

  // researchPlan：5 个阶段，含任务/来源优先级/tips；来源优先级体现官方统计优先
  assert.equal(guide.researchPlan.length, 5);
  for (const p of guide.researchPlan) {
    assert.ok(p.phase && p.title && Array.isArray(p.tasks) && p.tasks.length > 0);
    assert.ok(Array.isArray(p.sourcePriority) && p.sourcePriority.length > 0);
    assert.ok(Array.isArray(p.tips));
  }
  const planText = JSON.stringify(guide.researchPlan);
  assert.match(planText, /判准/);
  assert.match(planText, /官方统计/);
  assert.ok(guide.researchPlan.some(p => p.sourcePriority[0] === '官方统计'));
  assert.equal(guide.meta.debateType, 'value');
  assert.equal(guide.meta.inferredDebateType, true, 'auto 且价值类辩题 → 推断为价值辩');
  // auto 推断时会在第一阶段提示「若判定为政策辩，改用需根解损」；但路线本身是价值辩
  assert.match(planText, /自动推断/);
  assert.match(guide.researchPlan[0].title, /判准/);
  // 培训顺序关键字：逻辑链三要求、数据对冲、摸打结堵、辩位与模考
  assert.match(planText, /逻辑链三要求/);
  assert.match(planText, /数据对冲/);
  assert.match(planText, /摸—打—结—堵/);
  assert.match(planText, /≥3 场模辩/);

  // trainingCards：5 个角色（一辩/二辩/三辩/四辩/自由辩），actions/pitfalls 非空
  assert.deepEqual(guide.trainingCards.map(c => c.role), ['一辩', '二辩', '三辩', '四辩', '自由辩']);
  for (const c of guide.trainingCards) {
    assert.ok(c.label && Array.isArray(c.actions) && c.actions.length >= 3 && Array.isArray(c.pitfalls) && c.pitfalls.length >= 2);
  }
  const cardText = JSON.stringify(guide.trainingCards);
  assert.match(cardText, /摸/); assert.match(cardText, /打/); assert.match(cardText, /结/); assert.match(cardText, /堵/);
  assert.match(cardText, /打扫战场/); assert.match(cardText, /价值升华/); assert.match(cardText, /弹药库/);

  // drillPlan：3 轮模考 + rules
  assert.equal(guide.drillPlan.rounds.length, 3);
  assert.deepEqual(guide.drillPlan.rounds.map(x => x.name), ['模辩 1', '模辩 2', '模辩 3']);
  for (const rd of guide.drillPlan.rounds) {
    assert.ok(rd.goal && rd.tasks.length >= 2 && rd.checkpoints.length >= 2);
  }
  assert.ok(guide.drillPlan.rules.length >= 3);
  assert.match(guide.drillPlan.rounds[2].goal, /全真|计时/);

  // auto + 政策类关键词 → 推断政策辩，researchPlan 切换为需根解损
  const policyAuto = await createRoom(base, { topic: '政府是否应当全面禁止短视频', memberId: 'm_pauto' });
  r = await api(base, 'GET', `/rooms/${policyAuto.id}/guide`);
  guide = r.data.guide;
  assert.equal(guide.meta.debateType, 'policy');
  assert.equal(guide.meta.inferredDebateType, true);
  const policyPlanText = JSON.stringify(guide.researchPlan);
  assert.equal(guide.researchPlan.length, 5);
  assert.match(policyPlanText, /需根解损/);
  assert.match(policyPlanText, /根属性/);
  assert.match(policyPlanText, /自动推断/);
  assert.match(policyPlanText, /逻辑链三要求/);
  assert.match(policyPlanText, /数据对冲/);
  assert.match(policyPlanText, /≥3 场模辩/);
  assert.ok(guide.researchPlan.some(p => p.sourcePriority.includes('政策法规')));
  assert.equal(guide.drillPlan.rounds.length, 3, 'trainingCards/drillPlan 与辩题类型无关');

  // 显式 value / policy：不再推断
  const explicitValue = await createRoom(base, { topic: '人工智能利大于弊', debateType: 'value', memberId: 'm_val' });
  r = await api(base, 'GET', `/rooms/${explicitValue.id}/guide`);
  assert.equal(r.data.guide.meta.debateType, 'value');
  assert.equal(r.data.guide.meta.inferredDebateType, false);
  assert.ok(!JSON.stringify(r.data.guide.researchPlan).includes('需根解损'), '显式价值辩路线不应出现需根解损');
  assert.match(r.data.guide.researchPlan[0].title, /判准/);
  const explicitPolicy = await createRoom(base, { topic: '人工智能利大于弊', debateType: 'policy', memberId: 'm_pol' });
  r = await api(base, 'GET', `/rooms/${explicitPolicy.id}/guide`);
  assert.equal(r.data.guide.meta.debateType, 'policy');
  assert.equal(r.data.guide.meta.inferredDebateType, false);
  assert.match(JSON.stringify(r.data.guide.researchPlan), /需根解损/);

  // 缺 guide 的 404
  r = await api(base, 'GET', '/rooms/prep_nope/guide');
  assert.equal(r.status, 404);
});

test('guide：评分随备赛内容变化（精确分数与统计派生）', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, {
    topic: '人工智能利大于弊', side: 'affirmative', format: '华辩', debateType: 'value',
    memberId: 'm_owner', memberName: '小王',
  });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });

  // 完整提纲：2 个论点（机制 + 逻辑链三要求齐备）、2 条证据需求；2 个预判（回应+数据对冲）、
  // 3 组质询（阶段+锚点齐备）、2 条底线、1 条让步、5 个辩位、3 轮模考（均有检查点）
  await patchDossier(base, room.id, {
    definitions: [{ term: '效率', definition: '投入产出比' }, { term: '公平', definition: '机会均等' }],
    criterion: {
      main: '社会总福利', alternatives: ['个人权利'],
      defense: '长期总福利更合题：能同时衡量收益与代价。',
      opponentCriterion: '对方可能以个人权利为判准；拆法是忽略公共外部性。',
    },
    battlefields: [{ name: '长期 vs 短期', advantage: 'ours' }],
    arguments: [
      {
        id: 'arg_1', title: '自动化提升就业效率', claim: '自动化提升就业效率', mechanism: '因为自动化接管重复劳动，所以效率上升',
        logicChain: { sufficiency: '重复劳动被接管，产出上升', necessity: '没有自动化则效率提升缺少来源', clarity: '机器接重复活，效率自然升' },
        evidenceNeeds: [
          { id: 'need_1', description: '近三年官方就业效率统计数据', type: '统计数据' },
          { id: 'need_2', description: '权威机构岗位结构年度报告', type: '统计数据' },
        ],
        priority: 'core',
      },
      {
        id: 'arg_2', title: '扩大优质教育覆盖', claim: '优质教育资源向欠发达地区覆盖', mechanism: '因为在线资源边际成本低，所以覆盖扩大',
        logicChain: { sufficiency: '边际成本低使资源可复制', necessity: '成本不低则覆盖难以扩大', clarity: '一份课复制给更多人' },
        evidenceNeeds: [], priority: 'support',
      },
    ],
    opposingArguments: [
      { id: 'opp_1', title: '人工智能导致大规模失业', evidence: '裁员报道', counterData: '拆年份与基数：对方只取调整初期数据、未区分存量替换与新增岗位。', response: '长期创造新岗位', priority: 'must' },
      { id: 'opp_2', title: '人工智能加剧教育不平等', evidence: '数字鸿沟调研', counterData: '区分使用率与可及性，看样本地域与人均口径，用普惠覆盖数据对冲。', response: '制度配套与普惠措施', priority: 'should' },
    ],
    crossExamination: [
      { id: 'cx_1', stage: '摸', question: '对方如何衡量短期与长期？', anchor: '对方承认要看长期，锁定长期比较战场。', expectedAnswer: '看长期', followUp: '按长期标准谁更优？', pullBack: '您还没回答是否同意看长期。', target: '对方一辩' },
      { id: 'cx_2', stage: '打', question: '风险来自技术还是制度？', anchor: '对方承认制度缺位，则风险可控。', expectedAnswer: '制度缺位', followUp: '是否应补制度？', pullBack: '您还没回答风险来源。', target: '对方二辩' },
      { id: 'cx_3', stage: '结', question: '对方数据口径是什么？', anchor: '小结：对方数据为局部口径，未证成整体结论。', expectedAnswer: '局部数据', followUp: '全国口径是否成立？', pullBack: '小结时间属于我方。', target: '对方三辩' },
    ],
    redLines: [
      { statement: '绝不松口长期整体收益存在', why: '立论地基', pushBack: '短期成本不否定长期收益。' },
      { statement: '绝不承认风险不可控', why: '可控与否看制度补位', pushBack: '请追问发生率与基数。' },
    ],
    concessions: [
      { item: '承认短期转型阵痛真实存在', exchangeFor: '换取对方承认要看长期整体净收益', script: '我方承认短期成本，但请看长期净收益。' },
    ],
    positionPlan: [
      { position: '一辩', focus: '定义+判准', actions: ['界定关键词并写明判断边界', '立起主判准并说明更合题'], pitfalls: ['定义切题'] },
      { position: '二辩', focus: '质询+阐释+铺垫', actions: ['攻击纰漏', '摸底线建共识', '留线索给三辩'], pitfalls: ['问蠢问题'] },
      { position: '三辩', focus: '摸打结堵', actions: ['摸前提', '追占比举证', '当场小结', '回避时拉回'], pitfalls: ['没小结'] },
      { position: '四辩', focus: '打扫战场+逻辑总结+价值升华', actions: ['补答与点名', '逻辑总结', '价值升华'], pitfalls: ['上来就升华'] },
      { position: '自由辩', focus: '弹药库+让位规则', actions: ['每人 15–20 条短回应', '同时站起用眼神让位'], pitfalls: ['抢麦'] },
    ],
    mootPlan: {
      rounds: [
        { name: '模辩 1', goal: '定义与判准共识', tasks: ['完整立论'], checkpoints: ['30 秒讲清判准', '全队无分歧'] },
        { name: '模辩 2', goal: '数据对冲与预判', tasks: ['演练数据对冲'], checkpoints: ['每个核心数据有反数据拆解', '每组质询有锚点'] },
        { name: '模辩 3', goal: '全真流程与计时', tasks: ['全流程计时'], checkpoints: ['四辩能点名未答问题'] },
      ],
      rules: ['正赛前至少 3 场模辩', '换对手/持方', '记录问题并回补', '数据亲自核实'],
    },
  });

  // 3 条材料：2 条已核实、1 条未核实；仅 need_1 被覆盖（need_2 未覆盖）
  await addMaterial(base, room.id, { title: '国家统计局数据', content: '统计摘要', url: 'https://stats.gov.cn/g1', verified: true, argumentId: 'arg_1', needId: 'need_1' });
  await addMaterial(base, room.id, { title: '机构报告', content: '报告摘要', url: 'https://caict.ac.cn/g2', verified: false, argumentId: 'arg_1' });
  await addMaterial(base, room.id, { title: '教育调研', content: '调研摘要', url: 'https://moe.gov.cn/g3', verified: true, argumentId: 'arg_2' });

  let r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  let guide = r.data.guide;
  // setup=100（成员≥2、类型明确）；framework=100（10+5+5+15+15+20+30）；clash=100；drill=100；
  // research = 材料 3 条→25 + 已核实 2/3×15=10 + 覆盖 1/2×30=15 + 已检索 0 = 50
  // readiness = 0.10*100 + 0.30*100 + 0.20*50 + 0.25*100 + 0.15*100 = 90 → 可上场
  assert.equal(guide.dimensions[0].score, 100);
  assert.equal(guide.dimensions[1].score, 100);
  assert.equal(guide.dimensions[2].score, 50);
  assert.equal(guide.dimensions[3].score, 100);
  assert.equal(guide.dimensions[4].score, 100);
  assert.equal(guide.readiness, 90);
  assert.equal(guide.level, '可上场');
  assert.match(guide.dimensions[2].hint, /1 条资料未核实/);
  assert.match(guide.dimensions[2].hint, /1 项证据需求未覆盖/);
  assert.match(guide.dimensions[1].hint, /已成形/);
  assert.match(guide.dimensions[3].hint, /均已准备好/);
  assert.match(guide.dimensions[4].hint, /均已就绪/);

  // steps 状态（8 步）
  const stepStatus = Object.fromEntries(guide.steps.map(s => [s.id, s.status]));
  assert.equal(stepStatus.setup, 'done');
  assert.equal(stepStatus.outline, 'done');
  assert.equal(stepStatus.suggestions, 'doing');
  assert.equal(stepStatus.research, 'doing');
  assert.equal(stepStatus.clash, 'done');
  assert.equal(stepStatus.drill, 'done');
  assert.equal(stepStatus.share, 'done');
  assert.equal(stepStatus.validate, 'todo');

  // nextActions 针对缺失项
  const actionIds = guide.nextActions.map(a => a.id);
  assert.deepEqual(actionIds, ['generate-suggestions', 'cover-needs', 'verify-materials', 'validate']);
  // questions 针对缺口
  assert.ok(guide.questions.some(q => q.id === 'q-gap'));
  assert.ok(guide.questions.some(q => q.id === 'q-material') === false, '已有资料时不再问“还没有共享资料”');

  // 补齐 need_2 材料（新成员添加，贡献者 +1）→ 覆盖 2/2、已核实 3/4
  await addMaterial(base, room.id, { title: '补充报告', content: '补充摘要', url: 'https://caict.ac.cn/g4', verified: true, argumentId: 'arg_1', needId: 'need_2' }, 'm_2');
  r = await api(base, 'GET', `/rooms/${room.id}`);
  const roomNow = r.data.room;
  assert.equal(roomNow.stats.materialCount, 4);
  assert.equal(roomNow.stats.verifiedCount, 3);
  assert.equal(roomNow.stats.contributorCount, 2);
  assert.equal(roomNow.stats.needCount, 2);
  assert.equal(roomNow.stats.coveredNeedCount, 2);
  // 派生字段：evidenceNeeds[].covered / materialIds
  const need2 = roomNow.dossier.arguments[0].evidenceNeeds.find(n => n.id === 'need_2');
  assert.equal(need2.covered, true);
  assert.equal(need2.materialIds.length, 1);

  r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  guide = r.data.guide;
  // research = 25 + 3/4×15 (11.25) + 30 + 0 = 66.25 → 66.3
  // readiness = 10 + 30 + 0.20*66.3 (13.26) + 25 + 15 = 93.26 → 93
  assert.equal(guide.dimensions[2].score, 66.3);
  assert.equal(guide.readiness, 93);
  assert.equal(guide.level, '可上场');
  assert.ok(!guide.nextActions.some(a => a.id === 'cover-needs'));
});

// =========================================================================
// 3. outline / evidence-suggestions（假模型）
// =========================================================================

test('guide：培训新字段对 framework / clash / drill 的精确影响（部分场景）', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, {
    topic: '人工智能利大于弊', side: 'affirmative', format: '华辩', debateType: 'value',
    memberId: 'm_owner', memberName: '小王',
  });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });

  // 场景 A：framework 部分项——判准 10 + 1 个有效定义 8 + 论点≥2 15 + 机制 1/2×20=10 + 逻辑链 1/2×30=15 = 58
  await patchDossier(base, room.id, {
    definitions: [{ term: '效率', definition: '投入产出比' }],
    criterion: { main: '社会总福利', alternatives: [] },
    arguments: [
      {
        id: 'a1', title: '自动化提升效率', claim: '自动化提升效率', mechanism: '因为自动化接管重复劳动，所以效率上升',
        logicChain: { sufficiency: '重复活被接管', necessity: '没有自动化就缺机制', clarity: '机器接重复活效率升' },
        evidenceNeeds: [], priority: 'core',
      },
      { id: 'a2', title: '扩大教育覆盖', claim: '覆盖扩大', mechanism: '', logicChain: { sufficiency: '有', necessity: '', clarity: '' }, evidenceNeeds: [], priority: 'support' },
    ],
  });
  let r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  let g = r.data.guide;
  assert.equal(g.dimensions.find(d => d.key === 'setup').score, 100);
  assert.equal(g.dimensions.find(d => d.key === 'framework').score, 58, '判准10+定义8+论点15+机制10+逻辑链15');
  assert.equal(g.dimensions.find(d => d.key === 'research').score, 0);
  assert.equal(g.dimensions.find(d => d.key === 'clash').score, 0);
  assert.equal(g.dimensions.find(d => d.key === 'drill').score, 0);
  // readiness = round(0.10*100 + 0.30*58) = round(27.4) = 27
  assert.equal(g.readiness, 27);
  assert.equal(g.level, '起步');
  assert.match(g.dimensions.find(d => d.key === 'framework').hint, /判准防御/);
  assert.match(g.dimensions.find(d => d.key === 'framework').hint, /逻辑链三要求/);
  assert.equal(g.steps.find(s => s.id === 'outline').status, 'done', 'outline done = args≥2 && criterion.main');
  // 下一步：补判准防御与逻辑链优先
  assert.equal(g.nextActions[0].id, 'logic-criterion');
  assert.equal(g.nextActions[0].tab, 'outline');
  assert.ok(g.questions.some(q => q.id === 'q-logic-a2'));
  assert.ok(g.questions.some(q => q.id === 'q-criterion'));

  // 场景 B：补齐判准防御/对方判准（+10 → framework 68）与 clash/drill 部分项
  await patchDossier(base, room.id, {
    criterion: { main: '社会总福利', alternatives: [], defense: '长期总福利更合题', opponentCriterion: '对方可能主张个人权利' },
    opposingArguments: [
      { id: 'opp_1', title: '短期失业', evidence: '裁员报道', counterData: '拆年份与基数', response: '长期创造新岗位', priority: 'must' },
      { id: 'opp_2', title: '教育不平等', evidence: '数字鸿沟', response: '', counterData: '', priority: 'should' },
    ],
    crossExamination: [
      { id: 'cx_1', stage: '摸', question: 'Q1', anchor: '锚点1', expectedAnswer: 'A1', followUp: 'F1', pullBack: 'P1', target: '对方一辩' },
      { id: 'cx_2', stage: '打', question: 'Q2', anchor: '', expectedAnswer: 'A2', followUp: 'F2', pullBack: '', target: '' },
    ],
    redLines: [{ statement: '绝不松口长期收益', why: '地基', pushBack: '放回长期比较' }],
    positionPlan: [
      { position: '一辩', focus: '定义判准', actions: ['a'], pitfalls: [] },
      { position: '二辩', focus: '质询铺垫', actions: ['a'], pitfalls: [] },
    ],
    mootPlan: {
      rounds: [
        { name: '模辩 1', goal: '定义判准', tasks: ['t'], checkpoints: ['c1'] },
        { name: '模辩 2', goal: '数据对冲', tasks: ['t'], checkpoints: [] },
      ],
      rules: ['≥3 场'],
    },
  });
  r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  g = r.data.guide;
  // framework = 10+5+5+8+15+10+15 = 68
  assert.equal(g.dimensions.find(d => d.key === 'framework').score, 68);
  // clash = 预判 15 + 回应 1/2×20=10 + 对冲 1/2×15=7.5 + 质询(1–2 个) 8 + 完整 1/2×20=10 + 底线 1 条 4 + 让步 0 = 54.5
  assert.equal(g.dimensions.find(d => d.key === 'clash').score, 54.5);
  // drill = 一辩+二辩 25 + 无自由辩 0 + 模考 2 轮 12 + 有检查点 1/2×15=7.5 = 44.5
  assert.equal(g.dimensions.find(d => d.key === 'drill').score, 44.5);
  // readiness = round(10 + 0.30*68=20.4 + 0.25*54.5=13.625 + 0.15*44.5=6.675) = round(50.7) = 51
  assert.equal(g.readiness, 51);
  assert.equal(g.level, '成形');
  // 提示与下一步
  assert.match(g.dimensions.find(d => d.key === 'clash').hint, /1 个预判论点缺回应/);
  assert.match(g.dimensions.find(d => d.key === 'clash').hint, /1 个预判论点缺数据对冲/);
  assert.match(g.dimensions.find(d => d.key === 'clash').hint, /1 组质询缺阶段/);
  assert.match(g.dimensions.find(d => d.key === 'clash').hint, /尚未准备可让步项/);
  assert.match(g.dimensions.find(d => d.key === 'drill').hint, /三辩\/四辩/);
  assert.match(g.dimensions.find(d => d.key === 'drill').hint, /自由辩/);
  assert.match(g.dimensions.find(d => d.key === 'drill').hint, /只有 2 轮/);
  const actIds = g.nextActions.map(a => a.id);
  // 优先级：补判准/逻辑链 → 拆证据需求 → 生成检索建议 → 补数据对冲（上限 4 条）
  assert.deepEqual(actIds, ['logic-criterion', 'define-needs', 'generate-suggestions', 'counter-data'], actIds.join(','));
  assert.equal(g.nextActions[0].tab, 'outline', '有内容缺口时首条指向正确 tab');
  assert.equal(g.nextActions[3].tab, 'outline');
  assert.equal(g.steps.find(s => s.id === 'clash').status, 'doing');
  assert.equal(g.steps.find(s => s.id === 'drill').status, 'doing');

  // 场景 C：补齐 clash 全部与 drill 全部 → 两维 100
  await patchDossier(base, room.id, {
    opposingArguments: [
      { id: 'opp_1', title: '短期失业', evidence: '裁员报道', counterData: '拆年份与基数', response: '长期创造新岗位', priority: 'must' },
      { id: 'opp_2', title: '教育不平等', evidence: '数字鸿沟', counterData: '拆使用率与可及性', response: '普惠覆盖', priority: 'should' },
    ],
    crossExamination: [
      { id: 'cx_1', stage: '摸', question: 'Q1', anchor: '锚点1', expectedAnswer: 'A1', followUp: 'F1', pullBack: 'P1', target: '对方一辩' },
      { id: 'cx_2', stage: '打', question: 'Q2', anchor: '锚点2', expectedAnswer: 'A2', followUp: 'F2', pullBack: 'P2', target: '对方二辩' },
      { id: 'cx_3', stage: '结', question: 'Q3', anchor: '锚点3', expectedAnswer: 'A3', followUp: 'F3', pullBack: 'P3', target: '对方三辩' },
      { id: 'cx_4', stage: '堵', question: 'Q4', anchor: '锚点4', expectedAnswer: 'A4', followUp: 'F4', pullBack: 'P4', target: '对方四辩' },
    ],
    redLines: [
      { statement: '绝不松口长期收益', why: '地基', pushBack: '放回长期比较' },
      { statement: '绝不承认风险不可控', why: '制度可补位', pushBack: '追问基数' },
    ],
    concessions: [{ item: '承认短期阵痛', exchangeFor: '换长期共识', script: '我方承认短期成本' }],
    positionPlan: [
      { position: '一辩', focus: '定义判准', actions: ['a'], pitfalls: [] },
      { position: '二辩', focus: '质询铺垫', actions: ['a'], pitfalls: [] },
      { position: '三辩', focus: '摸打结堵', actions: ['a'], pitfalls: [] },
      { position: '四辩', focus: '打扫战场', actions: ['a'], pitfalls: [] },
      { position: '自由辩', focus: '弹药库', actions: ['a'], pitfalls: [] },
    ],
    mootPlan: {
      rounds: [
        { name: '模辩 1', goal: '定义判准', tasks: ['t'], checkpoints: ['c1'] },
        { name: '模辩 2', goal: '数据对冲', tasks: ['t'], checkpoints: ['c2'] },
        { name: '模辩 3', goal: '全真计时', tasks: ['t'], checkpoints: ['c3'] },
      ],
      rules: ['≥3 场'],
    },
  });
  r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  g = r.data.guide;
  assert.equal(g.dimensions.find(d => d.key === 'clash').score, 100);
  assert.equal(g.dimensions.find(d => d.key === 'drill').score, 100);
  assert.equal(g.steps.find(s => s.id === 'clash').status, 'done');
  assert.equal(g.steps.find(s => s.id === 'drill').status, 'done');
  // readiness = round(10 + 20.4 + 25 + 15) = round(70.4) = 70
  assert.equal(g.readiness, 70);
  assert.equal(g.level, '扎实');
  // 仍缺 research（无资料/需求/检索建议）
  assert.equal(g.dimensions.find(d => d.key === 'research').score, 0);
});

test('guide：nextActions 优先级（red-lines / drill-plan 与 tab 指向）', () => {
  // 直接构造房间，跳过更高优先级缺口
  const baseDossier = {
    ...prep.emptyDossier(),
    criterion: { main: '判准', alternatives: [], defense: '防御', opponentCriterion: '对方判准' },
    definitions: [{ term: '关键词', definition: '定义' }, { term: '关键词2', definition: '定义2' }],
    arguments: [
      { id: 'arg_x', title: '论点A', claim: '主张A', mechanism: '机制A', logicChain: { sufficiency: 's', necessity: 'n', clarity: 'c' }, evidenceNeeds: [{ id: 'need_x', description: '需求A', type: '统计数据' }], priority: 'core' },
      { id: 'arg_y', title: '论点B', claim: '主张B', mechanism: '机制B', logicChain: { sufficiency: 's', necessity: 'n', clarity: 'c' }, evidenceNeeds: [], priority: 'support' },
    ],
    opposingArguments: [
      { id: 'opp_x', title: '对方A', evidence: 'e', counterData: '拆口径', response: '回应', priority: 'must' },
      { id: 'opp_y', title: '对方B', evidence: 'e', counterData: '拆口径', response: '回应', priority: 'should' },
    ],
    crossExamination: [
      { id: 'cx_x', stage: '摸', question: 'Q1', anchor: '锚点', expectedAnswer: 'A', followUp: 'F', pullBack: 'P', target: '对方一辩' },
    ],
    evidenceSuggestions: [{ id: 'sug_x', argumentId: 'arg_x', needId: 'need_x', status: 'searched', queries: [], materialIds: [] }],
  };
  const rawB2 = {
    ...prep.emptyRoom(),
    id: 'prep_unit_b2', code: 'ABCDEF', topic: '测试辩题', side: 'affirmative', format: '华辩', debateType: 'value',
    members: [{ id: 'm1', name: 'A', role: 'owner' }, { id: 'm2', name: 'B', role: 'member' }],
    materials: [{
      id: 'mat_x', title: '材料A', content: 'c', url: 'https://x.gov.cn/a', type: '统计数据', verified: true,
      argumentId: 'arg_x', needId: 'need_x', suggestionId: 'sug_x', authorId: 'm1', authorName: 'A',
    }],
    dossier: baseDossier,
  };
  const gB2 = prep.buildGuide(rawB2);
  // 高优先级缺口：cross<3、redLines 0、concessions 0、positionPlan/mootPlan 空
  const idsB2 = gB2.nextActions.map(a => a.id);
  assert.equal(gB2.nextActions[0].id, 'cross', '质询不足排最前（clash 相关）');
  assert.ok(idsB2.includes('red-lines'), idsB2.join(','));
  assert.ok(idsB2.includes('drill-plan'), idsB2.join(','));
  assert.equal(gB2.nextActions.find(a => a.id === 'red-lines').tab, 'outline');
  assert.equal(gB2.nextActions.find(a => a.id === 'drill-plan').tab, 'guide');

  // 场景 B3：把 clash 缺口补齐后，drill-plan 应排到首位（tab=guide）
  const gB3 = prep.buildGuide({
    ...rawB2,
    dossier: {
      ...baseDossier,
      crossExamination: [
        { id: 'cx_x', stage: '摸', question: 'Q1', anchor: '锚点1', expectedAnswer: 'A', followUp: 'F', pullBack: 'P', target: '对方一辩' },
        { id: 'cx_y', stage: '打', question: 'Q2', anchor: '锚点2', expectedAnswer: 'A', followUp: 'F', pullBack: 'P', target: '对方二辩' },
        { id: 'cx_z', stage: '结', question: 'Q3', anchor: '锚点3', expectedAnswer: 'A', followUp: 'F', pullBack: 'P', target: '对方三辩' },
      ],
      redLines: [
        { id: 'red_1', statement: '底线1', why: 'w', pushBack: 'p' },
        { id: 'red_2', statement: '底线2', why: 'w', pushBack: 'p' },
      ],
      concessions: [{ id: 'con_1', item: '让步1', exchangeFor: '换', script: 's' }],
    },
  });
  // 仍缺 drill（positionPlan/mootPlan 全空）→ 首条为 drill-plan，且指向 guide
  assert.equal(gB3.nextActions[0].id, 'drill-plan');
  assert.equal(gB3.nextActions[0].tab, 'guide');
  assert.equal(gB3.steps.find(s => s.id === 'drill').status, 'todo');
});

test('outline：假模型生成、ID 规范化、保存；失败 502 保留旧提纲；重生成复用旧 ID', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });
  const modelConfig = { baseURL: 'http://fake.local/v1', model: 'fake-model', apiKey: 'sk-test-secret-123' };

  // 非成员传了 memberId → 403（不调用模型）
  let r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'stranger', modelConfig });
  assert.equal(r.status, 403);

  // 第一次生成：模型返回缺 id、超长字段、非法枚举
  const payload = fakeOutline();
  payload.definitions[0].term = '概'.repeat(200); // → 截断到 80
  payload.arguments[1].priority = 'weird'; // → 默认 support
  payload.arguments[1].evidenceNeeds[0].type = '不存在的类型'; // → 其他
  const requests = installFakeModel([() => textChunks(JSON.stringify(payload))]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let room1 = r.data.room;
  const d = room1.dossier;

  // 请求参数与提示词
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'fake-model');
  // 真实模型演练校准：完整培训口径提纲约 6000–7000 tokens，4000 会中途截断 → 预算提高到 8000
  assert.equal(requests[0].max_tokens, 8000);
  assert.equal(requests[0].messages[0].role, 'system');
  assert.match(requests[0].messages[0].content, /备赛提纲/);
  assert.match(requests[0].messages[0].content, /严禁编造|禁止编造/);
  // §4.1 培训口径写入提示词
  assert.match(requests[0].messages[0].content, /判准防御|更合题/);
  assert.match(requests[0].messages[0].content, /逻辑链三要求/);
  assert.match(requests[0].messages[0].content, /数据对冲/);
  assert.match(requests[0].messages[0].content, /摸—打—结—堵|摸打结堵/);
  assert.match(requests[0].messages[0].content, /redLines/);
  assert.match(requests[0].messages[0].content, /positionPlan/);
  assert.match(requests[0].messages[0].content, /mootPlan/);
  assert.match(requests[0].messages[1].content, /【辩题】"人工智能利大于弊"/);
  assert.match(requests[0].messages[1].content, /价值辨|价值辩/);
  assert.match(requests[0].messages[1].content, /已有共享资料/);
  assert.match(requests[0].messages[1].content, /"logicChain"/);
  assert.match(requests[0].messages[1].content, /"counterData"/);
  assert.match(requests[0].messages[1].content, /"defense"/);
  // 模型 Key 只透传给 client（modelConfig），不会写进提示词
  assert.ok(!JSON.stringify(requests[0].messages).includes('sk-test-secret-123'));

  assert.ok(d.generatedAt);
  assert.equal(d.outlineVersion, 1);
  assert.ok(d.criterion && d.criterion.main === '社会总福利');
  assert.deepEqual(d.criterion.alternatives, ['个人权利']);
  assert.match(d.criterion.defense, /长期总福利更合题/);
  assert.match(d.criterion.opponentCriterion, /个人权利为判准/);
  assert.equal(d.definitions.length, 1);
  assert.equal(d.definitions[0].term.length, 80, '超长 term 截断到 80');
  assert.equal(d.battlefields[0].advantage, 'ours');
  assert.equal(d.arguments.length, 2);
  assert.match(d.arguments[0].id, /^arg_/);
  assert.match(d.arguments[1].id, /^arg_/);
  assert.notEqual(d.arguments[0].id, d.arguments[1].id);
  assert.match(d.arguments[0].evidenceNeeds[0].id, /^need_/);
  assert.equal(d.arguments[1].priority, 'support', '非法 priority → support');
  assert.equal(d.arguments[1].evidenceNeeds[0].type, '其他', '非法 type → 其他');
  // 逻辑链三要求与预判数据对冲
  for (const a of d.arguments) {
    for (const k of ['sufficiency', 'necessity', 'clarity']) assert.ok(a.logicChain[k], `logicChain.${k}`);
  }
  assert.equal(d.opposingArguments.length, 2);
  assert.equal(d.opposingArguments[0].priority, 'must');
  assert.match(d.opposingArguments[0].counterData, /拆年份/);
  // 质询阶段/锚点/拉回/对象
  assert.equal(d.crossExamination.length, 3);
  assert.match(d.crossExamination[0].id, /^cx_/);
  assert.deepEqual(d.crossExamination.map(c => c.stage), ['摸', '打', '结']);
  for (const c of d.crossExamination) {
    assert.ok(c.anchor && c.pullBack && c.target, `质询新字段 ${c.id}`);
  }
  // 底线/让步/辩位/模考
  assert.equal(d.redLines.length, 2);
  for (const rl of d.redLines) {
    assert.match(rl.id, /^red_/);
    assert.ok(rl.statement && rl.why && rl.pushBack);
  }
  assert.equal(d.concessions.length, 1);
  assert.match(d.concessions[0].id, /^con_/);
  assert.ok(d.concessions[0].item && d.concessions[0].exchangeFor && d.concessions[0].script);
  assert.equal(d.positionPlan.length, 5);
  assert.deepEqual(d.positionPlan.map(p => p.position), ['一辩', '二辩', '三辩', '四辩', '自由辩']);
  for (const p of d.positionPlan) {
    assert.match(p.id, /^pos_/);
    assert.ok(p.focus && p.actions.length >= 2 && p.pitfalls.length >= 1);
  }
  assert.equal(d.mootPlan.rounds.length, 3);
  assert.deepEqual(d.mootPlan.rounds.map(r => r.name), ['模辩 1', '模辩 2', '模辩 3']);
  for (const rd of d.mootPlan.rounds) {
    assert.match(rd.id, /^moot_/);
    assert.ok(rd.goal && rd.tasks.length >= 1 && rd.checkpoints.length >= 1);
  }
  assert.equal(d.mootPlan.rules.length, 4);
  assert.deepEqual(d.evidenceSuggestions, []);
  assert.equal(d.suggestionsGeneratedAt, null);

  // 模型 Key 不落盘、不出现在响应
  assert.ok(!JSON.stringify(room1).includes('sk-test-secret-123'));
  assert.ok(!fs.readFileSync(DATA_FILE, 'utf8').includes('sk-test-secret-123'));

  const oldArgIds = d.arguments.map(a => a.id);
  const oldNeedIds = d.arguments.map(a => a.evidenceNeeds[0].id);
  const oldGeneratedAt = d.generatedAt;

  // 失败 1：模型抛错 → 502，保留旧提纲
  installFakeModel([() => { throw new Error('模型超时'); }]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /生成论点提纲失败/);
  assert.match(r.data.error, /模型超时/);

  // 失败 2：返回非 JSON → 502
  installFakeModel([() => textChunks('这不是 JSON，只是普通文字')]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { modelId: 'm_owner', memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /合法 JSON/);

  // 失败 3：arguments 为空 → 502
  installFakeModel([() => textChunks(JSON.stringify({ arguments: [] }))]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /有效的论点/);

  // 失败 4：真实场景 —— 输出顶到 token 上限被截断（finish_reason=length，非法 JSON）：
  // 自动重试一次；仍截断则给出明确的「被截断」错误（不再含糊成「不是合法 JSON」），并保留旧提纲
  const truncatedChunks = () => [
    { choices: [{ finish_reason: 'length', delta: { content: '{"definitions":[{"term":"搭子","definition":"围绕具体场景临时结成的轻量伙伴关系…' } }] },
  ];
  let requests4 = installFakeModel([truncatedChunks, truncatedChunks]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /截断|长度上限/);
  assert.equal(requests4.length, 2, 'finish_reason=length 时自动重试一次');
  assert.equal(requests4[0].max_tokens, 8000);
  r = await api(base, 'GET', `/rooms/${room.id}`);
  assert.equal(r.data.room.dossier.outlineVersion, 1, '截断失败不增加版本号');
  assert.deepEqual(r.data.room.dossier.arguments.map(a => a.id), oldArgIds, '截断失败保留旧提纲');

  // 失败 5：首次截断、重试成功 → 正常保存（真实现象：偶发刚好顶到上限，重试即可）
  requests4 = installFakeModel([truncatedChunks, () => textChunks(JSON.stringify(fakeOutline()))]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(requests4.length, 2);
  const versionAfterRetry = r.data.room.dossier.outlineVersion;
  assert.equal(versionAfterRetry, 2, '重试成功后版本 +1');

  // 失败 6：无 finish_reason 的截断（部分兼容接口不返回 finish_reason）→ 不重试，提示合法 JSON
  installFakeModel([() => textChunks('{"definitions":[{"term":"截断')]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /合法 JSON/);

  // 失败 4/5 之后：先记录当前（合法的）版本，再单独验证「失败不改写旧提纲」在失败 1–3 后仍成立。
  // 注：失败 1–3 与失败 6 都发生在失败 5 重试成功之前，这里用最终状态断言失败 6 / 截断不覆盖有效提纲。
  r = await api(base, 'GET', `/rooms/${room.id}`);
  let roomAfter = r.data.room;
  const versionBeforeTruncatedFailure = roomAfter.dossier.generatedAt;
  assert.equal(roomAfter.dossier.outlineVersion, 2, '失败 5 重试成功后版本为 2');
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.id), oldArgIds, '重试成功仍复用旧 ID');
  assert.notEqual(roomAfter.dossier.generatedAt, oldGeneratedAt, '成功生成会更新时间');

  // 重新生成成功（模型仍不返回 id）→ 按标题/描述复用旧 ID，版本号 +1
  installFakeModel([() => textChunks(JSON.stringify(fakeOutline()))]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200);
  roomAfter = r.data.room;
  assert.equal(roomAfter.dossier.outlineVersion, 3);
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.id), oldArgIds, '同标题论点复用旧 ID');
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.evidenceNeeds[0].id), oldNeedIds, '同描述证据需求复用旧 ID');
  assert.notEqual(roomAfter.dossier.generatedAt, versionBeforeTruncatedFailure);
});

test('evidence-suggestions：无提纲 409；假模型生成与规范化；失败保留旧值；重生成复用旧 ID', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });
  const modelConfig = { baseURL: 'http://fake.local/v1', model: 'fake-model', apiKey: 'sk-test-secret-456' };

  // 无提纲 → 409
  let r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /论点提纲/);

  // 先生成提纲
  installFakeModel([() => textChunks(JSON.stringify(fakeOutline()))]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200);
  const outlineRoom = r.data.room;
  const [a1, a2] = outlineRoom.dossier.arguments;
  const n1 = a1.evidenceNeeds[0].id;
  const n2 = a2.evidenceNeeds[0].id;

  // 非成员 → 403
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'stranger', modelConfig });
  assert.equal(r.status, 403);

  // 模型返回：2 条有效 + 1 条无效论点 + 1 条重复 + 1 条无效 needId（应降级为 null）+ 1 条空 query
  // 同时覆盖 queries.kind：第 1 条显式 support/counter/verify；第 2 条与第 3 条含缺省/非法 kind（→support）
  // 注意：query 上限 120 字，重复条目用短词避免被截断后与第 2 条去重
  const payload = {
    suggestions: [
      {
        argumentId: a1.id, needId: n1,
        queries: [
          { query: '就业效率 2025 官方统计', purpose: '证明效率提升', kind: 'support' },
          { query: '自动化 就业 学术研究', purpose: '学理支撑', kind: 'support' },
          { query: '自动化 就业 反对 失败案例 2024', purpose: '反查对方数据对冲', kind: 'counter' },
          { query: '国家统计局 就业效率 统计口径 发布时间', purpose: '核对一手来源与口径', kind: 'verify' },
        ],
        sourcePriority: ['官方统计', '权威机构报告'], counterSearch: '找裁员反例', verificationTips: '核对统计口径',
      },
      { argumentId: a2.id, needId: n2, queries: [{ query: '教育资源覆盖 2024 调研', purpose: '证明覆盖扩大' }], sourcePriority: [] },
      { argumentId: 'arg_not_exist', needId: 'need_x', queries: [{ query: '无效论点', purpose: '', kind: 'counter' }] },
      { argumentId: a2.id, needId: n2, queries: [{ query: '重复条目', purpose: '' }] },
      {
        argumentId: a1.id, needId: 'need_bogus',
        queries: [
          { query: '补充检索词 2025 官方', purpose: '补充证据' },
          { query: '补充反查词 2025 反对 失败案例', purpose: '反查', kind: 'counter' },
          { query: '补充核验词 2025 口径 原始出处', purpose: '核验', kind: 'verify' },
          { query: '补充非法 kind 词', purpose: '非法 kind', kind: 'weird' },
        ],
      },
      { argumentId: a2.id, needId: n2, queries: [{ query: '   ', purpose: '空 query' }] },
    ],
  };
  const requests = installFakeModel([() => textChunks(JSON.stringify(payload))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let room1 = r.data.room;
  const sugs = room1.dossier.evidenceSuggestions;

  // 提示词：含系统特征、完整论点/需求 ID 与辩题；§4.3 证据纪律
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[0].content, /证据检索建议/);
  assert.match(requests[0].messages[0].content, /support/);
  assert.match(requests[0].messages[0].content, /counter/);
  assert.match(requests[0].messages[0].content, /verify/);
  assert.match(requests[0].messages[0].content, /一手来源|亲自核实/);
  assert.match(requests[0].messages[0].content, /严禁编造|不能由 AI 编造/);
  assert.match(requests[0].messages[1].content, /【辩题】"人工智能利大于弊"/);
  assert.ok(requests[0].messages[1].content.includes(`argumentId: ${a1.id}`));
  assert.ok(requests[0].messages[1].content.includes(`needId: ${n1}`));
  assert.ok(requests[0].messages[1].content.includes(`needId: ${n2}`));
  assert.match(requests[0].messages[1].content, /反面检索/);
  assert.match(requests[0].messages[1].content, /"kind": "support"/);

  assert.equal(sugs.length, 3, '跳过无效论点/重复键/空 query 后应有 3 条');
  assert.ok(room1.dossier.suggestionsGeneratedAt);
  assert.equal(room1.stats.suggestionCount, 3);
  assert.equal(room1.stats.searchedSuggestionCount, 0);
  for (const s of sugs) {
    assert.match(s.id, /^sug_/);
    assert.equal(s.status, 'suggested');
    assert.deepEqual(s.materialIds, []);
    assert.ok(s.createdAt);
    assert.ok(s.argumentTitle);
    assert.ok(s.counterSearch && s.verificationTips);
    assert.ok(Array.isArray(s.queries) && s.queries.length >= 1 && s.queries.length <= 6);
    assert.ok(s.sourcePriority.length >= 2);
    for (const q of s.queries) assert.ok(['support', 'counter', 'verify'].includes(q.kind));
  }
  assert.equal(sugs[0].argumentId, a1.id);
  assert.equal(sugs[0].needId, n1);
  assert.equal(sugs[0].argumentTitle, a1.title);
  assert.equal(sugs[0].queries.length, 4);
  assert.deepEqual(sugs[0].queries.map(q => q.kind), ['support', 'support', 'counter', 'verify'], '三类 kind 保留');
  assert.equal(sugs[0].counterSearch, '找裁员反例');
  assert.equal(sugs[1].argumentId, a2.id);
  assert.equal(sugs[1].needId, n2);
  assert.deepEqual(sugs[1].sourcePriority, ['官方统计', '权威机构报告', '学术论文', '主流媒体'], '缺省来源优先级');
  assert.equal(sugs[1].queries[0].kind, 'support', '缺省 kind → support');
  assert.equal(sugs[2].argumentId, a1.id);
  assert.equal(sugs[2].needId, null, '无效 needId 降级为 null');
  assert.match(sugs[2].needDescription, /与论点「/);
  assert.equal(sugs[2].queries[0].query, '补充检索词 2025 官方');
  assert.deepEqual(sugs[2].queries.map(q => q.kind), ['support', 'counter', 'verify', 'support'], '缺省/非法 kind → support');

  const oldIds = sugs.map(s => s.id);

  // 失败保留旧值
  installFakeModel([() => textChunks('{bad json')]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /生成证据检索建议失败/);
  installFakeModel([() => textChunks(JSON.stringify({ suggestions: [] }))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /没有返回有效的检索建议/);
  r = await api(base, 'GET', `/rooms/${room.id}`);
  assert.deepEqual(r.data.room.dossier.evidenceSuggestions.map(s => s.id), oldIds, '失败后旧建议保留');

  // 重新生成：同 (argumentId, needId) 复用旧 ID；且 key 顺序不变（kind 保留）
  installFakeModel([() => textChunks(JSON.stringify(payload))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.room.dossier.evidenceSuggestions.map(s => s.id), oldIds);
  assert.deepEqual(r.data.room.dossier.evidenceSuggestions[0].queries.map(q => q.kind), ['support', 'support', 'counter', 'verify']);
});

test('规范化边界：数组/字符串上限、重复 ID、空输出', () => {
  const room = prep.emptyRoom();
  room.id = 'prep_unit';
  room.topic = '测试辩题';
  room.members = [{ id: 'm1', name: 'A', role: 'owner', joinedAt: new Date().toISOString() }];

  // outline 上限与重复 ID（含 §4 新字段：判准防御/对方判准、逻辑链、数据对冲、质询阶段、底线/让步/辩位/模考）
  const longArgs = Array.from({ length: 14 }, (_, i) => ({
    id: 'arg_dup',
    title: `${'论'.repeat(300)}${i}`,
    claim: 'c'.repeat(1000),
    mechanism: 'm'.repeat(2000),
    logicChain: { sufficiency: 's'.repeat(900), necessity: 'n'.repeat(900), clarity: 'k'.repeat(900) },
    evidenceNeeds: Array.from({ length: 10 }, (_, j) => ({ id: 'need_dup', description: `${'需'.repeat(400)}${j}`, type: '统计数据' })),
    priority: 'core',
  }));
  const parsed = {
    definitions: Array.from({ length: 12 }, (_, i) => ({ term: `t${i}`, definition: 'd'.repeat(700) })),
    criterion: {
      main: 'x'.repeat(500), alternatives: Array.from({ length: 10 }, (_, i) => `a${i}`),
      defense: 'd'.repeat(1000), opponentCriterion: 'o'.repeat(600),
    },
    battlefields: Array.from({ length: 15 }, (_, i) => ({ name: `b${i}`, note: 'n'.repeat(500), advantage: 'bad' })),
    arguments: longArgs,
    opposingArguments: Array.from({ length: 15 }, (_, i) => ({
      title: `o${i}`, evidence: 'e'.repeat(900), counterData: 'c'.repeat(1000), response: 'r'.repeat(1500), priority: 'bad',
    })),
    crossExamination: Array.from({ length: 25 }, (_, i) => ({
      question: `q${i}`, expectedAnswer: 'e'.repeat(900), followUp: 'f'.repeat(900),
      stage: i % 4 === 0 ? '摸' : i % 4 === 1 ? '打' : i % 4 === 2 ? '结' : '堵',
      anchor: 'a'.repeat(600), pullBack: 'p'.repeat(600), target: 't'.repeat(300),
    })),
    redLines: Array.from({ length: 12 }, (_, i) => ({ statement: `底线${i}`, why: 'w'.repeat(400), pushBack: 'p'.repeat(400) })),
    concessions: Array.from({ length: 12 }, (_, i) => ({ item: `让步${i}`, exchangeFor: 'e'.repeat(400), script: 's'.repeat(400) })),
    positionPlan: [
      { position: '正方一辩', focus: 'f'.repeat(600), actions: Array.from({ length: 12 }, (_, i) => `动作${i}`.repeat(100)), pitfalls: Array.from({ length: 10 }, (_, i) => `坑${i}`.repeat(100)) },
      { position: '反方二辩', focus: 'f2', actions: ['a1'], pitfalls: ['p1'] },
      { position: 'arg3', focus: 'f3', actions: ['a3'], pitfalls: ['p3'] },
      { position: '自由辩论', focus: 'f4', actions: ['a4'], pitfalls: ['p4'] },
      { position: '四辩', focus: 'f5', actions: ['a5'], pitfalls: ['p5'] },
      { position: '乱写辩位', focus: '非法', actions: ['x'], pitfalls: ['x'] },
      { position: '一辩', focus: '重复位置', actions: ['dup'], pitfalls: ['dup'] },
    ],
    mootPlan: {
      rounds: Array.from({ length: 9 }, (_, i) => ({
        name: `模辩 ${i}`, goal: 'g'.repeat(500),
        tasks: Array.from({ length: 12 }, (_, j) => `任务${j}`.repeat(100)),
        checkpoints: Array.from({ length: 12 }, (_, j) => `检查${j}`.repeat(100)),
      })),
      rules: Array.from({ length: 14 }, (_, i) => `规则${i}`.repeat(100)),
    },
  };
  const out = prep.normalizeOutlineOutput(parsed, room);
  assert.equal(out.arguments.length, 12);
  assert.equal(out.arguments[0].title.length, 120);
  assert.equal(out.arguments[0].claim.length, 600);
  assert.equal(out.arguments[0].mechanism.length, 1000);
  assert.equal(out.arguments[0].logicChain.sufficiency.length, 600);
  assert.equal(out.arguments[0].logicChain.necessity.length, 600);
  assert.equal(out.arguments[0].logicChain.clarity.length, 600);
  assert.equal(out.arguments[0].evidenceNeeds.length, 8);
  assert.equal(out.arguments[0].evidenceNeeds[0].description.length, 300);
  assert.equal(out.definitions.length, 8);
  assert.equal(out.definitions[0].definition.length, 500);
  assert.equal(out.criterion.main.length, 300);
  assert.equal(out.criterion.alternatives.length, 6);
  assert.equal(out.criterion.defense.length, 800);
  assert.equal(out.criterion.opponentCriterion.length, 400);
  assert.equal(out.battlefields.length, 10);
  assert.equal(out.battlefields[0].advantage, undefined, '非法 advantage 丢弃');
  assert.equal(out.opposingArguments.length, 12);
  assert.equal(out.opposingArguments[0].priority, 'should');
  assert.equal(out.opposingArguments[0].counterData.length, 800);
  assert.equal(out.crossExamination.length, 20);
  assert.deepEqual(out.crossExamination.slice(0, 4).map(c => c.stage), ['摸', '打', '结', '堵']);
  assert.equal(out.crossExamination[0].anchor.length, 400);
  assert.equal(out.crossExamination[0].pullBack.length, 400);
  assert.equal(out.crossExamination[0].target.length, 120);
  // 新数组上限
  assert.equal(out.redLines.length, 8);
  assert.equal(out.redLines[0].why.length, 240);
  assert.equal(out.redLines[0].pushBack.length, 240);
  assert.ok(out.redLines.every(r => /^red_/.test(r.id)));
  assert.equal(out.concessions.length, 8);
  assert.ok(out.concessions.every(c => /^con_/.test(c.id) && c.exchangeFor.length <= 240 && c.script.length <= 240));
  // 辩位：别名归一（正方一辩→一辩、反方二辩→二辩、arg3→三辩、自由辩论→自由辩），非法/重复位置丢弃，上限 6
  assert.deepEqual(out.positionPlan.map(p => p.position), ['一辩', '二辩', '三辩', '自由辩', '四辩']);
  assert.ok(out.positionPlan.every(p => /^pos_/.test(p.id)));
  assert.equal(out.positionPlan[0].focus.length, 400);
  assert.equal(out.positionPlan[0].actions.length, 8);
  assert.ok(out.positionPlan[0].actions.every(a => a.length <= 240));
  assert.equal(out.positionPlan[0].pitfalls.length, 6);
  assert.ok(out.positionPlan[0].pitfalls.every(a => a.length <= 240));
  // 模考：rounds ≤6、rules ≤10、长度截断、id 生成
  assert.equal(out.mootPlan.rounds.length, 6);
  assert.ok(out.mootPlan.rounds.every(r => /^moot_/.test(r.id) && r.goal.length <= 300));
  assert.equal(out.mootPlan.rounds[0].tasks.length, 8);
  assert.equal(out.mootPlan.rounds[0].checkpoints.length, 8);
  assert.ok(out.mootPlan.rounds[0].tasks.every(t => t.length <= 240));
  assert.equal(out.mootPlan.rules.length, 10);
  assert.ok(out.mootPlan.rules.every(r => r.length <= 240));
  // 重复 ID：第一个保留 arg_dup，其余自动生成且唯一
  const ids = out.arguments.map(a => a.id);
  assert.equal(ids[0], 'arg_dup');
  assert.equal(new Set(ids).size, ids.length);
  const needIds = out.arguments.flatMap(a => a.evidenceNeeds.map(n => n.id));
  assert.equal(new Set(needIds).size, needIds.length, 'need id 全局唯一');

  // 旧数据缺新字段：normalizeOutlineOutput 缺新字段时给默认（不崩）
  const bare = prep.normalizeOutlineOutput({
    arguments: [{ title: '只有旧字段', claim: '旧主张', mechanism: '旧机制', evidenceNeeds: [{ description: '旧需求', type: '统计数据' }], priority: 'core' }],
    criterion: { main: '旧判准', alternatives: [] },
    opposingArguments: [{ title: '旧预判', evidence: '旧论据', response: '旧回应' }],
    crossExamination: [{ question: '旧质询', expectedAnswer: '旧回答', followUp: '旧追问' }],
  }, room);
  assert.deepEqual(bare.criterion, { main: '旧判准', alternatives: [], defense: '', opponentCriterion: '' });
  assert.deepEqual(bare.arguments[0].logicChain, { sufficiency: '', necessity: '', clarity: '' });
  assert.equal(bare.opposingArguments[0].counterData, '');
  assert.deepEqual(
    { stage: bare.crossExamination[0].stage, anchor: bare.crossExamination[0].anchor, pullBack: bare.crossExamination[0].pullBack, target: bare.crossExamination[0].target },
    { stage: '', anchor: '', pullBack: '', target: '' },
  );
  assert.deepEqual(bare.redLines, []);
  assert.deepEqual(bare.concessions, []);
  assert.deepEqual(bare.positionPlan, []);
  assert.deepEqual(bare.mootPlan, { rounds: [], rules: [] });

  // 旧数据（缺新字段）上重新生成：旧论点/需求 ID 仍复用
  const oldOnlyRoom = {
    ...room,
    dossier: {
      ...prep.emptyDossier(),
      definitions: [{ term: '旧', definition: '旧定义' }],
      criterion: { main: '旧判准', alternatives: [] },
      arguments: [{
        id: 'arg_old_1', title: '只有旧字段', claim: '旧主张', mechanism: '旧机制',
        evidenceNeeds: [{ id: 'need_old_1', description: '旧需求', type: '统计数据' }], priority: 'core',
      }],
      opposingArguments: [{ id: 'opp_old_1', title: '旧预判', evidence: '旧论据', response: '旧回应', priority: 'must' }],
      crossExamination: [{ id: 'cx_old_1', question: '旧质询', expectedAnswer: '旧回答', followUp: '旧追问' }],
    },
  };
  const regen = prep.normalizeOutlineOutput({
    arguments: [{ title: '只有旧字段', claim: '新主张', mechanism: '新机制', logicChain: { sufficiency: 's', necessity: 'n', clarity: 'c' }, evidenceNeeds: [{ description: '旧需求', type: '统计数据' }], priority: 'core' }],
    opposingArguments: [{ id: 'opp_old_1', title: '旧预判', evidence: '旧论据', counterData: '补上对冲', response: '新回应', priority: 'must' }],
    crossExamination: [{ id: 'cx_old_1', stage: '摸', question: '旧质询', anchor: '补锚点', expectedAnswer: '旧回答', followUp: '旧追问' }],
  }, oldOnlyRoom);
  assert.equal(regen.arguments[0].id, 'arg_old_1', '旧数据缺新字段仍复用论点 ID');
  assert.equal(regen.arguments[0].evidenceNeeds[0].id, 'need_old_1');
  assert.equal(regen.opposingArguments[0].id, 'opp_old_1', '旧 id 保留');
  assert.equal(regen.crossExamination[0].id, 'cx_old_1', '旧 id 保留');
  assert.equal(regen.opposingArguments[0].counterData, '补上对冲');
  assert.equal(regen.crossExamination[0].stage, '摸');
  assert.equal(regen.crossExamination[0].anchor, '补锚点');

  // outline 空论点 → 502
  assert.throws(() => prep.normalizeOutlineOutput({ arguments: [] }, room), err => err.status === 502);

  // evidence 输出：空 suggestions / 全无效 → 502
  const withArgs = { ...room, dossier: { ...prep.emptyDossier(), arguments: out.arguments } };
  assert.throws(() => prep.normalizeEvidenceOutput({}, withArgs), err => err.status === 502);
  assert.throws(() => prep.normalizeEvidenceOutput({ suggestions: [{ argumentId: 'nope', queries: [{ query: 'x' }] }] }, withArgs), err => err.status === 502);

  const ev = prep.normalizeEvidenceOutput({
    suggestions: [{
      argumentId: out.arguments[0].id,
      needId: out.arguments[0].evidenceNeeds[0].id,
      queries: Array.from({ length: 8 }, (_, i) => ({ query: `${String(i).padStart(2, '0')}${'q'.repeat(200)}`, purpose: 'p'.repeat(200), kind: i === 5 ? 'weird' : undefined })),
      sourcePriority: Array.from({ length: 10 }, (_, i) => `来源${i}`.repeat(20)),
      counterSearch: 'c'.repeat(600),
      verificationTips: 'v'.repeat(600),
    }],
  }, withArgs);
  assert.equal(ev.suggestions.length, 1);
  assert.equal(ev.suggestions[0].queries.length, 6, 'queries 上限 6 条');
  assert.equal(ev.suggestions[0].queries[0].query.length, 120);
  assert.equal(ev.suggestions[0].queries[0].purpose.length, 120);
  assert.equal(ev.suggestions[0].queries[0].kind, 'support', '缺省 kind → support');
  assert.equal(ev.suggestions[0].queries[5].kind, 'support', '非法 kind → support');
  assert.equal(ev.suggestions[0].sourcePriority.length, 6);
  assert.equal(ev.suggestions[0].counterSearch.length, 300);
  assert.equal(ev.suggestions[0].verificationTips.length, 300);
});

// =========================================================================
// 4. 共享资料：去重、核实、点赞、评论、删除权限
// =========================================================================

test('共享资料：新增/去重/补齐关联/校验；PATCH；点赞；评论；删除权限', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });
  await patchDossier(base, room.id, {
    arguments: [{
      id: 'arg_1', title: '自动化提升就业效率', claim: '自动化提升效率', mechanism: '因为自动化接管重复劳动，所以效率上升',
      evidenceNeeds: [{ id: 'need_1', description: '近三年官方就业效率统计数据', type: '统计数据' }], priority: 'core',
    }],
  });

  // 新增（含标签去重/截断、关联论点/需求）
  let r = await api(base, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_owner',
    material: {
      title: '国家统计局数据', content: '2025 年就业效率统计摘要', url: 'https://stats.gov.cn/ai-2025',
      type: '统计数据', tags: ['就业', 'AI', '就业', 'a'.repeat(30)], verified: true, credibility: 'high',
      argumentId: 'arg_1', needId: 'need_1',
    },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.duplicate, false);
  const m1 = r.data.material;
  assert.match(m1.id, /^mat_/);
  assert.equal(m1.authorId, 'm_owner');
  assert.equal(m1.authorName, '小王');
  assert.equal(m1.source, 'manual');
  assert.equal(m1.verified, true);
  assert.equal(m1.credibility, 'high');
  assert.equal(m1.pinned, false);
  assert.deepEqual(m1.likes, []);
  assert.deepEqual(m1.comments, []);
  assert.deepEqual(m1.tags, ['就业', 'AI', 'a'.repeat(20)], '标签去重且每个 ≤20 字');
  assert.equal(m1.argumentId, 'arg_1');
  assert.equal(m1.needId, 'need_1');
  // 覆盖派生：need_1 已覆盖
  assert.equal(r.data.room.stats.materialCount, 1);
  assert.equal(r.data.room.stats.verifiedCount, 1);
  assert.equal(r.data.room.stats.contributorCount, 1);
  assert.equal(r.data.room.dossier.arguments[0].evidenceNeeds[0].covered, true);
  assert.deepEqual(r.data.room.dossier.arguments[0].evidenceNeeds[0].materialIds, [m1.id]);

  // 去重：同 url（末尾斜杠差异）→ 返回已有项，不新建
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_2', material: { title: '重复标题', content: '重复内容', url: 'https://stats.gov.cn/ai-2025/' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.duplicate, true);
  assert.equal(r.data.material.id, m1.id);
  assert.equal(r.data.room.stats.materialCount, 1);

  // 去重并补齐关联：M2 先无关联，再由他人补 url 相同 + 关联信息
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_owner', material: { title: '机构报告', content: '报告摘要', url: 'https://caict.ac.cn/report' },
  });
  const m2 = r.data.material;
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_2',
    material: { title: '重复报告', content: 'x', url: 'https://caict.ac.cn/report', argumentId: 'arg_1', needId: 'need_1' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.duplicate, true);
  assert.equal(r.data.material.id, m2.id);
  assert.equal(r.data.material.argumentId, 'arg_1', '补齐 argumentId');
  assert.equal(r.data.material.needId, 'need_1', '补齐 needId');
  assert.equal(r.data.room.stats.materialCount, 2);

  // 校验失败
  const badCases = [
    { material: { content: '无标题', url: 'https://a.com/1' } },
    { material: { title: '无内容无链接' } },
    { material: { title: '非法链接', content: 'x', url: 'ftp://a.com/1' } },
    { material: { title: 'javascript 链接', content: 'x', url: 'javascript:alert(1)' } },
    { material: { title: '超长链接', content: 'x', url: `https://a.com/${'a'.repeat(500)}` } },
    { material: { title: '非法类型', content: 'x', type: '乱写' } },
    { material: { title: '非法标签', content: 'x', tags: { a: 1 } } },
    { material: { title: '非法可信度', content: 'x', credibility: 'super' } },
  ];
  for (const body of badCases) {
    r = await api(base, 'POST', `/rooms/${room.id}/materials`, { memberId: 'm_owner', ...body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok(typeof r.data.error === 'string' && r.data.error.length > 0);
  }
  // 非成员不能加资料 / 缺 memberId → 403
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, { memberId: 'stranger', material: { title: 't', content: 'c' } });
  assert.equal(r.status, 403);
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, { material: { title: 't', content: 'c' } });
  assert.equal(r.status, 403);

  // PATCH：成员可改（非作者也可改）；字段校验；url 冲突 409
  r = await api(base, 'PATCH', `/rooms/${room.id}/materials/${m1.id}`, {
    memberId: 'm_2', patch: { title: '国家统计局数据（更新）', content: '更新后的摘录', pinned: true, tags: ['就业', '效率'], credibility: 'medium' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.material.title, '国家统计局数据（更新）');
  assert.equal(r.data.material.content, '更新后的摘录');
  assert.equal(r.data.material.pinned, true);
  assert.deepEqual(r.data.material.tags, ['就业', '效率']);
  assert.equal(r.data.material.credibility, 'medium');
  assert.equal(r.data.material.verified, true, '未传的字段保持不变');

  r = await api(base, 'PATCH', `/rooms/${room.id}/materials/${m1.id}`, { memberId: 'm_2', patch: { url: 'https://caict.ac.cn/report' } });
  assert.equal(r.status, 409, '改成已有资料的 url 应冲突');
  r = await api(base, 'PATCH', `/rooms/${room.id}/materials/${m1.id}`, { memberId: 'm_2', patch: { title: '   ' } });
  assert.equal(r.status, 400);
  r = await api(base, 'PATCH', `/rooms/${room.id}/materials/${m1.id}`, { memberId: 'm_2', patch: { credibility: 'bad' } });
  assert.equal(r.status, 400);
  r = await api(base, 'PATCH', `/rooms/${room.id}/materials/${m1.id}`, { memberId: 'stranger', patch: { title: 'x' } });
  assert.equal(r.status, 403);
  r = await api(base, 'PATCH', `/rooms/${room.id}/materials/mat_nope`, { memberId: 'm_owner', patch: { title: 'x' } });
  assert.equal(r.status, 404);

  // 点赞：切换；同一成员重复点 = 取消；非成员 403
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/like`, { memberId: 'm_2' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.material.likes, ['m_2']);
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/like`, { memberId: 'm_owner' });
  assert.deepEqual(r.data.material.likes, ['m_2', 'm_owner']);
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/like`, { memberId: 'm_2' });
  assert.deepEqual(r.data.material.likes, ['m_owner']);
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/like`, { memberId: 'stranger' });
  assert.equal(r.status, 403);

  // 评论：1–300 字；作者信息；统计
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/comments`, { memberId: 'm_2', text: '这条数据很关键，建议核实口径。' });
  assert.equal(r.status, 200);
  assert.equal(r.data.material.comments.length, 1);
  assert.equal(r.data.material.comments[0].authorId, 'm_2');
  assert.equal(r.data.material.comments[0].authorName, '小李');
  assert.equal(r.data.material.comments[0].text, '这条数据很关键，建议核实口径。');
  assert.match(r.data.material.comments[0].id, /^cmt_/);
  assert.ok(r.data.material.comments[0].at);
  assert.equal(r.data.room.stats.commentCount, 1);
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/comments`, { memberId: 'm_2', text: '   ' });
  assert.equal(r.status, 400);
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/comments`, { memberId: 'm_2', text: 'x'.repeat(301) });
  assert.equal(r.status, 400);
  r = await api(base, 'POST', `/rooms/${room.id}/materials/${m1.id}/comments`, { memberId: 'stranger', text: '非成员评论' });
  assert.equal(r.status, 403);

  // 删除：非作者且非 owner → 403；作者可删；owner 可删他人资料；缺 memberId → 403
  r = await api(base, 'DELETE', `/rooms/${room.id}/materials/${m1.id}?memberId=m_2`);
  assert.equal(r.status, 403);
  assert.match(r.data.error, /作者或房间创建者/);
  r = await api(base, 'DELETE', `/rooms/${room.id}/materials/${m1.id}`);
  assert.equal(r.status, 403);
  // m_2 新增自己的资料，然后由 owner 删除
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_2', material: { title: '小李的资料', content: '内容', url: 'https://example.org/lm' },
  });
  const m3 = r.data.material;
  r = await api(base, 'DELETE', `/rooms/${room.id}/materials/${m3.id}?memberId=m_owner`);
  assert.equal(r.status, 200);
  assert.equal(r.data.room.stats.materialCount, 2);

  // 作者删除自己的资料
  r = await api(base, 'DELETE', `/rooms/${room.id}/materials/${m2.id}?memberId=m_owner`);
  assert.equal(r.status, 200);
  assert.equal(r.data.room.stats.materialCount, 1);
  assert.equal(r.data.room.dossier.arguments[0].evidenceNeeds[0].covered, true, 'm1 仍在，need_1 仍覆盖');
  r = await api(base, 'DELETE', `/rooms/${room.id}/materials/${m2.id}?memberId=m_owner`);
  assert.equal(r.status, 404);
});

// =========================================================================
// 5. research：注入假搜索 / 无搜索配置 / 去重 / 关联 suggestion & need
// =========================================================================

test('research：无搜索配置返回 200 {ok:false}，不报 500', async t => {
  const { server, base } = startApp({ searchProvider: null });
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });

  let r = await api(base, 'POST', `/rooms/${room.id}/research`, { query: '人工智能 就业 数据', memberId: 'm_owner' });
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, false);
  assert.equal(r.data.searchConfigured, false);
  assert.equal(r.data.query, '人工智能 就业 数据');
  assert.deepEqual(r.data.added, []);
  assert.equal(r.data.room.id, room.id);
  assert.match(r.data.message, /未配置联网搜索/);
  assert.equal(r.data.room.stats.materialCount, 0);

  // 成员校验与 query 校验
  r = await api(base, 'POST', `/rooms/${room.id}/research`, { query: 'x', memberId: 'stranger' });
  assert.equal(r.status, 403);
  r = await api(base, 'POST', `/rooms/${room.id}/research`, { query: '   ', memberId: 'm_owner' });
  assert.equal(r.status, 400);
  r = await api(base, 'POST', `/rooms/${room.id}/research`, { query: 'x'.repeat(121), memberId: 'm_owner' });
  assert.equal(r.status, 400);
});

test('research：注入假搜索 → 新增材料、去重补齐、标记 suggestion/need，并反映到 guide', async t => {
  const provider = makeSearchProvider({
    '自动化 就业 数据': [
      { title: '国家统计局 自动化就业数据', url: 'https://stats.gov.cn/auto-2025', snippet: '2025 年自动化相关就业数据摘要', site: 'stats.gov.cn', date: '2026-01-01' },
      { title: '权威机构 自动化岗位报告', url: 'https://caict.ac.cn/auto-report', snippet: '报告显示岗位结构变化', site: 'caict.ac.cn', date: '' },
      { title: '媒体评论 自动化争议', url: 'https://news.example.com/auto', snippet: '争议与成本', site: 'news.example.com', date: '' },
    ],
    '补充查询': [
      { title: '补充材料：教育覆盖案例', url: 'https://example.org/extra', snippet: '教育覆盖案例摘要', site: 'example.org', date: '2025-12-01' },
    ],
  });
  const { server, base } = startApp({ searchProvider: provider });
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });

  // 先有提纲与检索建议
  const modelConfig = { baseURL: 'http://fake.local/v1', model: 'fake-model', apiKey: 'sk-research' };
  installFakeModel([() => textChunks(JSON.stringify(fakeOutline()))]);
  let r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  let roomNow = r.data.room;
  installFakeModel([() => textChunks(JSON.stringify(fakeSuggestions(roomNow)))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  roomNow = r.data.room;
  const [arg1, arg2] = roomNow.dossier.arguments;
  const n1 = arg1.evidenceNeeds[0].id;
  const n2 = arg2.evidenceNeeds[0].id;
  const s1 = roomNow.dossier.evidenceSuggestions.find(s => s.argumentId === arg1.id && s.needId === n1);
  const s2 = roomNow.dossier.evidenceSuggestions.find(s => s.argumentId === arg2.id && s.needId === n2);
  assert.ok(s1 && s2);

  // 预先存在一条 url 相同的资料（无关联）→ research 应复用并补齐关联
  r = await api(base, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_owner', material: { title: '已有材料：自动化就业数据', content: '旧摘录', url: 'https://stats.gov.cn/auto-2025', verified: true },
  });
  const existing = r.data.material;

  // 第一次检索
  r = await api(base, 'POST', `/rooms/${room.id}/research`, {
    query: '自动化 就业 数据', argumentId: arg1.id, needId: n1, suggestionId: s1.id,
    memberId: 'm_owner', title: '就业效率证据',
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let data = r.data;
  assert.equal(data.ok, true);
  assert.equal(data.searchConfigured, true);
  assert.equal(data.query, '自动化 就业 数据');
  assert.equal(data.added.length, 2);
  assert.equal(data.duplicates, 1);
  assert.equal(data.title, '就业效率证据');
  assert.deepEqual(provider.queries, ['自动化 就业 数据']);
  assert.equal(provider.opts[0].count, 6, '搜索调用应传 { count: 6 }');

  roomNow = data.room;
  assert.equal(roomNow.stats.materialCount, 3);
  assert.equal(roomNow.stats.verifiedCount, 3, '检索结果 verified=true');
  assert.equal(roomNow.stats.coveredNeedCount, 1);
  assert.equal(roomNow.stats.searchedSuggestionCount, 1);

  // added 字段与来源前缀
  const addedByUrl = Object.fromEntries(data.added.map(m => [m.url, m]));
  const rep = addedByUrl['https://caict.ac.cn/auto-report'];
  const news = addedByUrl['https://news.example.com/auto'];
  assert.ok(rep && news);
  for (const m of [rep, news]) {
    assert.match(m.id, /^mat_/);
    assert.equal(m.type, '网页检索');
    assert.equal(m.source, 'search');
    assert.equal(m.verified, true);
    assert.equal(m.authorId, 'm_owner');
    assert.equal(m.authorName, '小王');
    assert.equal(m.argumentId, arg1.id);
    assert.equal(m.needId, n1);
    assert.equal(m.suggestionId, s1.id);
  }
  assert.match(rep.content, /^来源：caict\.ac\.cn/);
  assert.match(rep.content, /报告显示岗位结构变化/);
  assert.match(news.content, /^来源：news\.example\.com/);
  assert.deepEqual(rep.tags, ['检索:就业效率证据']);

  // 已存在资料被补齐关联
  const existingNow = roomNow.materials.find(m => m.id === existing.id);
  assert.equal(existingNow.argumentId, arg1.id);
  assert.equal(existingNow.needId, n1);
  assert.equal(existingNow.suggestionId, s1.id);

  // 建议被标记 searched，materialIds 合并（复用 + 新增共 3 条）
  const s1Now = roomNow.dossier.evidenceSuggestions.find(s => s.id === s1.id);
  assert.equal(s1Now.status, 'searched');
  assert.equal(s1Now.materialIds.length, 3);
  assert.ok(s1Now.materialIds.includes(existing.id));
  assert.ok(s1Now.materialIds.includes(rep.id));
  assert.ok(s1Now.materialIds.includes(news.id));
  const s2Now = roomNow.dossier.evidenceSuggestions.find(s => s.id === s2.id);
  assert.equal(s2Now.status, 'suggested', '未检索的建议保持 suggested');

  // 派生：evidenceNeeds 覆盖与 materialIds（materials 中 needId 匹配）
  const need1 = roomNow.dossier.arguments[0].evidenceNeeds[0];
  assert.equal(need1.covered, true);
  assert.equal(need1.materialIds.length, 3);
  // guide：research = 25(3 条) + 15(3/3 已核实) + 15(覆盖 1/2) + 10(已检索 1/2) = 65
  r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  assert.equal(r.data.guide.dimensions.find(d => d.key === 'research').score, 65);

  // 第二次相同检索：全部重复，不新增
  r = await api(base, 'POST', `/rooms/${room.id}/research`, {
    query: '自动化 就业 数据', argumentId: arg1.id, needId: n1, suggestionId: s1.id, memberId: 'm_owner',
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.added.length, 0);
  assert.equal(r.data.duplicates, 3);
  assert.equal(r.data.room.stats.materialCount, 3);
  assert.equal(r.data.room.dossier.evidenceSuggestions.find(s => s.id === s1.id).materialIds.length, 3);

  // 无 suggestionId 的检索：新增材料，但不改变 s2 的检索状态
  r = await api(base, 'POST', `/rooms/${room.id}/research`, {
    query: '补充查询', argumentId: arg2.id, needId: n2, memberId: 'm_2',
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.added.length, 1);
  assert.equal(r.data.duplicates, 0);
  assert.equal(r.data.added[0].authorId, 'm_2');
  assert.equal(r.data.added[0].authorName, '小李');
  assert.equal(r.data.added[0].argumentId, arg2.id);
  assert.equal(r.data.added[0].needId, n2);
  assert.equal(r.data.added[0].suggestionId, null);
  assert.equal(r.data.room.stats.materialCount, 4);
  assert.equal(r.data.room.stats.coveredNeedCount, 2);
  assert.equal(r.data.room.dossier.evidenceSuggestions.find(s => s.id === s2.id).status, 'suggested');
  const roomAfterResearch = r.data.room;

  // 非成员 403
  r = await api(base, 'POST', `/rooms/${room.id}/research`, { query: '补充查询', memberId: 'stranger' });
  assert.equal(r.status, 403);

  // 重新生成检索建议：同 (argumentId, needId) 复用旧 ID，并保留 searched 状态与 materialIds
  installFakeModel([() => textChunks(JSON.stringify(fakeSuggestions(roomAfterResearch)))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const regen = r.data.room.dossier.evidenceSuggestions;
  const s1Regen = regen.find(s => s.argumentId === arg1.id && s.needId === n1);
  const s2Regen = regen.find(s => s.argumentId === arg2.id && s.needId === n2);
  assert.equal(s1Regen.id, s1.id);
  assert.equal(s1Regen.status, 'searched');
  assert.equal(s1Regen.materialIds.length, 3);
  assert.equal(s2Regen.id, s2.id);
  assert.equal(s2Regen.status, 'suggested');

  // 导出包含检索建议与共享资料
  r = await api(base, 'GET', `/rooms/${room.id}/export`);
  assert.equal(r.status, 200);
  assert.match(r.data.markdown, /## 三、证据检索建议/);
  assert.match(r.data.markdown, /检索词/);
  assert.match(r.data.markdown, /已检索/);
  assert.match(r.data.markdown, /待检索/);
  assert.match(r.data.markdown, /官方统计/);
  assert.match(r.data.markdown, /已有材料：自动化就业数据/);
  assert.match(r.data.markdown, /权威机构 自动化岗位报告/);
  assert.match(r.data.markdown, /联网检索/);
});

test('research：搜索服务异常 → 502 中文错误', async t => {
  const throwing = { name: 'boom', async search() { throw new Error('搜索接口返回 HTTP 500：upstream error'); } };
  const { server, base } = startApp({ searchProvider: throwing });
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });

  const r = await api(base, 'POST', `/rooms/${room.id}/research`, { query: '人工智能 数据', memberId: 'm_owner' });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /联网检索失败/);
  assert.match(r.data.error, /HTTP 500/);
});

// =========================================================================
// 6. PATCH dossier（ID 规范化/补全）与 validation
// =========================================================================

test('PATCH dossier：ID 保留/补全、数组上限与校验', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });

  // 非成员 403 / 缺 patch 400
  let r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'stranger', patch: { definitions: [] } });
  assert.equal(r.status, 403);
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner' });
  assert.equal(r.status, 400);

  // 缺 id 自动生成；非法字段被过滤/截断；保留已有 id
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, {
    memberId: 'm_owner',
    patch: {
      definitions: [{ term: '效率', definition: '投入产出比' }, { term: '效率', definition: '重复项应去重' }, { term: '' }],
      criterion: { main: '社会总福利', alternatives: ['个人权利', '社会总福利', ''] },
      battlefields: [{ name: '长期 vs 短期', advantage: 'ours' }, { name: '', note: '无名称' }, { name: '另一战场', advantage: 'bad' }],
      arguments: [
        { title: '自动化提升就业效率', claim: 'c1', mechanism: 'm1', evidenceNeeds: [{ description: '近三年官方就业效率统计数据', type: '统计数据' }], priority: 'core' },
        { id: 'arg_custom', title: '扩大优质教育覆盖', claim: 'c2', mechanism: 'm2', evidenceNeeds: [{ id: 'need_custom', description: '权威机构教育资源覆盖调研', type: '学术研究' }], priority: 'bad' },
      ],
      opposingArguments: [{ title: '人工智能导致大规模失业', evidence: 'e1', response: 'r1' }, { id: 'opp_custom', title: '人工智能加剧教育不平等', evidence: 'e2', response: 'r2', priority: 'must' }],
      crossExamination: [{ question: 'Q1', expectedAnswer: 'A1', followUp: 'F1' }, { id: 'cx_custom', question: 'Q2' }],
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let d = r.data.room.dossier;
  assert.equal(d.definitions.length, 1, '重复 term 去重、空 term 丢弃');
  assert.deepEqual(d.criterion, { main: '社会总福利', alternatives: ['个人权利'], defense: '', opponentCriterion: '' });
  assert.equal(d.battlefields.length, 2);
  assert.equal(d.battlefields[0].advantage, 'ours');
  assert.equal(d.battlefields[1].advantage, undefined);
  assert.equal(d.arguments.length, 2);
  assert.match(d.arguments[0].id, /^arg_/);
  assert.equal(d.arguments[1].id, 'arg_custom', '自定义安全 id 保留');
  assert.equal(d.arguments[1].priority, 'support', '非法 priority → support');
  assert.match(d.arguments[0].evidenceNeeds[0].id, /^need_/);
  assert.equal(d.arguments[1].evidenceNeeds[0].id, 'need_custom');
  assert.equal(d.opposingArguments[0].id.match(/^opp_/) !== null, true);
  assert.equal(d.opposingArguments[0].priority, 'should');
  assert.equal(d.opposingArguments[1].id, 'opp_custom');
  assert.equal(d.opposingArguments[1].priority, 'must');
  assert.match(d.crossExamination[0].id, /^cx_/);
  assert.equal(d.crossExamination[1].id, 'cx_custom');
  const arg0Id = d.arguments[0].id;

  // PATCH criterion（含判准防御/对方判准）——第二次 PATCH 只传 criterion，检验不丢新字段
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, {
    memberId: 'm_owner',
    patch: { criterion: { main: '社会总福利', alternatives: ['个人权利'], defense: '长期福利更合题', opponentCriterion: '对方可能主张个人权利' } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.room.dossier.criterion, {
    main: '社会总福利', alternatives: ['个人权利'], defense: '长期福利更合题', opponentCriterion: '对方可能主张个人权利',
  });

  // 第二次 PATCH：只传 arguments，省略 id 的同名论点保留旧 id；删除的论点对应建议同步清理
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, {
    memberId: 'm_owner',
    patch: {
      arguments: [
        { title: '自动化提升就业效率', claim: 'c1-new', mechanism: 'm1', evidenceNeeds: [{ description: '近三年官方就业效率统计数据', type: '统计数据' }], priority: 'core' },
      ],
    },
  });
  assert.equal(r.status, 200);
  d = r.data.room.dossier;
  assert.equal(d.arguments.length, 1);
  assert.equal(d.arguments[0].id, arg0Id, '同标题论点保留旧 ID');
  assert.equal(d.arguments[0].claim, 'c1-new');
  assert.match(d.arguments[0].evidenceNeeds[0].id, /^need_/);
  assert.deepEqual(d.arguments[0].logicChain, { sufficiency: '', necessity: '', clarity: '' }, '缺 logicChain 补默认');
  assert.equal(d.criterion.defense, '长期福利更合题', '未传 criterion 时新字段保留');

  // 校验：非数组 400
  for (const patch of [
    { definitions: 'x' }, { criterion: 'x' }, { arguments: {} }, { opposingArguments: 'x' }, { crossExamination: {} },
    { redLines: 'x' }, { concessions: {} }, { positionPlan: 'x' }, { mootPlan: 'x' }, { mootPlan: { rounds: 'x' } }, { mootPlan: { rules: {} } },
  ]) {
    r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner', patch });
    assert.equal(r.status, 400, JSON.stringify(patch));
  }
  // criterion: null 清空
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner', patch: { criterion: null } });
  assert.equal(r.status, 200);
  assert.equal(r.data.room.dossier.criterion, null);
});

test('PATCH dossier：培训新字段（逻辑链/数据对冲/质询阶段/底线/让步/辩位/模考）规范化', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, { topic: '人工智能利大于弊', memberId: 'm_owner', memberName: '小王' });

  // 顶层非数组/非法类型 400
  for (const patch of [{ redLines: 'x' }, { concessions: 1 }, { positionPlan: {} }, { mootPlan: 'x' }, { mootPlan: { rounds: {} } }, { mootPlan: { rules: 'x' } }]) {
    const r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner', patch });
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.ok(typeof r.data.error === 'string' && /应为/.test(r.data.error));
  }

  // 首轮：新字段全量写入；缺 id 生成 red_/con_/pos_/moot_；别名归一；非法枚举与超限截断
  let r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, {
    memberId: 'm_owner',
    patch: {
      arguments: [
        {
          id: 'arg_1', title: '自动化提升就业效率', claim: 'c', mechanism: 'm',
          logicChain: { sufficiency: '正着说通', necessity: '反着也通', clarity: '一句话复述' }, priority: 'core',
        },
        { id: 'arg_2', title: '扩大教育覆盖', claim: 'c2', mechanism: 'm2', logicChain: { sufficiency: 's'.repeat(900), necessity: 123, clarity: null }, priority: 'support' },
      ],
      opposingArguments: [
        { id: 'opp_1', title: '短期成本', evidence: 'e1', counterData: '拆口径：'.repeat(300), response: 'r1', priority: 'must' },
        { id: 'opp_2', title: '教育不平等', evidence: 'e2', response: 'r2' },
      ],
      crossExamination: [
        { id: 'cx_1', stage: '摸', question: 'Q1', anchor: 'A'.repeat(600), expectedAnswer: 'E1', followUp: 'F1', pullBack: 'P'.repeat(600), target: 'T'.repeat(300) },
        { stage: '打', question: 'Q2' },
        { stage: '结', question: 'Q3' },
        { stage: '堵', question: 'Q4' },
        { stage: '乱写', question: 'Q5' },
        { stage: '摸阶段（误写）', question: 'Q6' },
        { stage: '摸打', question: 'Q7' },
      ],
      redLines: [
        { statement: '绝不松口长期收益', why: 'w'.repeat(400), pushBack: 'p'.repeat(400) },
        { id: 'red_custom', statement: '绝不承认风险不可控', why: '地基', pushBack: '追问基数' },
        { statement: '绝不松口长期收益', why: '重复应去重' },
        { statement: '' },
        ...Array.from({ length: 10 }, (_, i) => ({ statement: `底线${i}` })),
      ],
      concessions: [
        { item: '承认短期阵痛', exchangeFor: '换长期共识', script: '让步话术' },
        { id: 'con_custom', item: '承认监管不足', exchangeFor: '换制度回应', script: '既然要补制度' },
        { item: '承认短期阵痛', exchangeFor: '重复应去重' },
        ...Array.from({ length: 10 }, (_, i) => ({ item: `让步${i}` })),
      ],
      positionPlan: [
        { position: '正方一辩', focus: '定义判准'.repeat(200), actions: Array.from({ length: 12 }, (_, i) => `动作${i}`.repeat(80)), pitfalls: Array.from({ length: 8 }, (_, i) => `坑${i}`.repeat(80)) },
        { position: '反方二辩', focus: '质询铺垫', actions: ['攻击纰漏', '攻击纰漏', '摸底线'], pitfalls: ['问蠢问题'] },
        { position: 'arg3', focus: '摸打结堵', actions: ['摸', '打', '结', '堵'], pitfalls: ['没小结'] },
        { position: '自由辩论', focus: '弹药库', actions: ['15–20 条短回应'], pitfalls: ['抢麦'] },
        { position: '四辩', focus: '打扫战场', actions: ['补答', '点名', '升华'], pitfalls: ['上来就升华'] },
        { position: '乱写', focus: '应被跳过', actions: ['x'], pitfalls: [] },
        { position: '一辩', focus: '重复辩位应跳过', actions: ['x'], pitfalls: [] },
      ],
      mootPlan: {
        rounds: [
          { name: '模辩 1', goal: '定义判准共识', tasks: ['完整立论', '完整立论', '交叉检验'], checkpoints: ['讲清判准'] },
          { name: '模辩 2', goal: '数据对冲与预判', tasks: ['演练对冲'], checkpoints: ['有锚点'] },
          { name: '模辩 3', goal: '全真计时', tasks: ['全流程'], checkpoints: [] },
          ...Array.from({ length: 6 }, (_, i) => ({ name: `模辩 ${i + 4}`, goal: '额外' })),
        ],
        rules: ['≥3 场', '换对手', '≥3 场', ...Array.from({ length: 12 }, (_, i) => `规则${i}`)],
      },
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let d = r.data.room.dossier;

  // 逻辑链（上限 600；非法类型→''）
  assert.deepEqual(d.arguments[0].logicChain, { sufficiency: '正着说通', necessity: '反着也通', clarity: '一句话复述' });
  assert.equal(d.arguments[1].logicChain.sufficiency.length, 600);
  assert.equal(d.arguments[1].logicChain.necessity, '123');
  assert.equal(d.arguments[1].logicChain.clarity, '');
  // 数据对冲（上限 800）
  assert.equal(d.opposingArguments[0].counterData.length, 800);
  assert.equal(d.opposingArguments[1].counterData, '');
  // 质询：stage 仅摸/打/结/堵；带修饰的只接受唯一阶段；含糊/非法→''；anchor/pullBack 400、target 120
  assert.deepEqual(d.crossExamination.map(c => c.stage), ['摸', '打', '结', '堵', '', '摸', '']);
  assert.equal(d.crossExamination[0].anchor.length, 400);
  assert.equal(d.crossExamination[0].pullBack.length, 400);
  assert.equal(d.crossExamination[0].target.length, 120);
  assert.equal(d.crossExamination[0].id, 'cx_1');
  // 底线：去重、去空、≤8；缺 id → red_，已有自定义 id 保留；上限 240
  assert.equal(d.redLines.length, 8);
  assert.ok(d.redLines.every(x => /^red_/.test(x.id) && x.statement.length <= 240 && x.why.length <= 240 && x.pushBack.length <= 240));
  assert.equal(d.redLines[1].id, 'red_custom', '已有 id 保留');
  assert.equal(new Set(d.redLines.map(x => x.statement)).size, 8, '重复 statement 去掉');
  // 让步：≤8；缺 id → con_；自定义保留；item 160 / exchangeFor 240 / script 240
  assert.equal(d.concessions.length, 8);
  assert.ok(d.concessions.every(x => /^con_/.test(x.id) && x.item.length <= 160 && x.exchangeFor.length <= 240 && x.script.length <= 240));
  assert.equal(d.concessions[1].id, 'con_custom');
  // 辩位：别名归一、非法/重复跳过、≤6；缺 id → pos_；focus 400；actions ≤8×240、pitfalls ≤6×240
  assert.deepEqual(d.positionPlan.map(p => p.position), ['一辩', '二辩', '三辩', '自由辩', '四辩']);
  assert.ok(d.positionPlan.every(p => /^pos_/.test(p.id)));
  assert.equal(d.positionPlan[0].focus.length, 400, 'focus 上限 400');
  assert.equal(d.positionPlan[0].actions.length, 8);
  assert.ok(d.positionPlan[0].actions.every(a => a.length <= 240));
  assert.equal(d.positionPlan[0].pitfalls.length, 6);
  assert.ok(d.positionPlan[0].pitfalls.every(a => a.length <= 240));
  assert.deepEqual(d.positionPlan[1].actions, ['攻击纰漏', '摸底线'], '动作去重');
  // 模考：rounds ≤6（去掉 checkpoints 空的不影响保留；name 去重？同名无重复）、rules ≤10 且去重
  assert.equal(d.mootPlan.rounds.length, 6);
  assert.ok(d.mootPlan.rounds.every(x => /^moot_/.test(x.id) && x.name && x.goal.length <= 300 && x.tasks.length <= 8 && x.checkpoints.length <= 8));
  assert.equal(d.mootPlan.rules.length, 10);
  assert.deepEqual(d.mootPlan.rules.slice(0, 3), ['≥3 场', '换对手', '规则0']);
  assert.ok(d.mootPlan.rules.every(x => x.length <= 240));

  // 第二轮：保留旧 id（按 id 或业务键匹配）；各数组整体替换
  const oldRedIds = d.redLines.map(x => x.id);
  const oldPosIds = d.positionPlan.map(p => p.id);
  const oldMootIds = d.mootPlan.rounds.map(x => x.id);
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, {
    memberId: 'm_owner',
    patch: {
      redLines: [{ statement: '绝不承认风险不可控' }, { statement: '新底线' }],
      positionPlan: [{ position: '一辩', focus: '改：定义判准' }, { position: '三辩', focus: '改：摸打结堵' }],
      mootPlan: { rounds: [{ name: '模辩 2', goal: '保留旧 id 的轮次' }, { name: '新加轮次', goal: '新 id' }] },
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  d = r.data.room.dossier;
  assert.equal(d.redLines[0].id, oldRedIds[1], '按 statement 复用旧 redLine id');
  assert.match(d.redLines[1].id, /^red_/);
  assert.equal(d.positionPlan[0].id, oldPosIds[0], '按 position 复用旧 pos id');
  assert.equal(d.positionPlan[1].id, oldPosIds[2], '三辩复用旧 id');
  assert.equal(d.mootPlan.rounds[0].id, oldMootIds[1], '同名模考轮次复用旧 moot id');
  assert.match(d.mootPlan.rounds[1].id, /^moot_/);
  assert.equal(d.mootPlan.rules.length, 10, 'mootPlan 只传 rounds 时保留旧 rules');
  assert.deepEqual(d.concessions.length, 8, '未传 concessions 时保留旧值');

  // 非法 id（含非法字符/超长）→ 自动生成；旧 id 保留规则同 arguments
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, {
    memberId: 'm_owner',
    patch: {
      redLines: [{ id: 'bad id!', statement: '底线 A' }],
      concessions: [{ id: 'x'.repeat(60), item: '让步 A' }],
      positionPlan: [{ id: 'bad id!', position: '四辩' }],
      mootPlan: { rounds: [{ id: 'bad id!', name: '模辩 X' }], rules: [] },
      crossExamination: [{ id: 'bad id!', stage: '堵', question: '新质询' }],
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  d = r.data.room.dossier;
  assert.match(d.redLines[0].id, /^red_/);
  assert.match(d.concessions[0].id, /^con_/);
  assert.match(d.positionPlan[0].id, /^pos_/);
  assert.match(d.mootPlan.rounds[0].id, /^moot_/);
  assert.match(d.crossExamination[0].id, /^cx_/);
  assert.deepEqual(d.mootPlan.rules, []);

  // mootPlan: null 清空
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner', patch: { mootPlan: null } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.room.dossier.mootPlan, { rounds: [], rules: [] });
});

/**
 * 固定数据的验证场景（供 validation 与 export 测试复用思路；每个测试独立建房间）。
 * 设计口径见各断言注释：
 * - setup=100, framework=100, clash=100, drill=100；research=25+11.25+30=66.25 → 66.3；
 *   readiness = 0.10*100 + 0.30*100 + 0.20*66.3 + 0.25*100 + 0.15*100 = 88.26 → 88；
 * - 4 条共享资料（3 已核实）：M1/M2/M3 分别覆盖 need_1/need_2/need_3，M4 未关联；
 * - 3 个论点：arg_1、arg_2 在发言中被覆盖，arg_3 未覆盖 → argumentCoverage=2/3；
 *   机制举证：arg_1（自动/动化/重复/劳动）、arg_2（资源/覆盖）命中，arg_3 未命中 → mechanismCoverage=2/3；
 * - 3 个预判：opp_1、opp_2 被对方发言命中，opp_3 未命中 → opponentHitRate=2/3；
 * - 6 条有效引用（S1/S2/S8/S3/S10/S4）+ 1 条无效引用（S99）；
 *   可追溯 4 条（S1→M1、S2→M2（经 library 补全）、S3→M3、S4→M4）→ prepCitationShare=4/6；
 *   citationValidity=6/7；S8/S10 为不可追溯来源（去重 2 条）。
 */
const FIXED_DOSSIER = {
  definitions: [
    { term: '效率', definition: '单位投入的产出', note: '避免只看短期' },
    { term: '公平', definition: '机会均等', note: '我方取位：可及性' },
  ],
  criterion: {
    main: '社会总福利', alternatives: ['个人权利'],
    defense: '长期总福利更合题：能同时衡量收益与代价，避免只算短期成本。',
    opponentCriterion: '对方可能以个人权利为判准；拆法是指出公共外部性。',
  },
  battlefields: [{ name: '长期 vs 短期', advantage: 'ours' }],
  arguments: [
    {
      id: 'arg_1', title: '自动化提升就业效率', claim: '自动化降低重复劳动成本，提升就业效率并创造新岗位',
      mechanism: '因为自动化接管重复劳动，所以单位时间产出上升',
      logicChain: { sufficiency: '重复劳动被接管，产出上升', necessity: '没有自动化则效率提升缺少来源', clarity: '机器接重复活，效率自然升' },
      evidenceNeeds: [
        { id: 'need_1', description: '近三年官方就业效率统计数据', type: '统计数据' },
        { id: 'need_2', description: '权威机构岗位结构年度报告', type: '统计数据' },
      ],
      priority: 'core',
    },
    {
      id: 'arg_2', title: '扩大优质教育覆盖', claim: '优质教育资源向欠发达地区覆盖，促进教育公平',
      mechanism: '因为在线资源边际成本低，所以覆盖范围扩大',
      logicChain: { sufficiency: '边际成本低使资源可复制', necessity: '成本不低则覆盖难扩大', clarity: '一份课复制给更多人' },
      evidenceNeeds: [{ id: 'need_3', description: '权威机构教育资源覆盖调研', type: '学术研究' }],
      priority: 'support',
    },
    {
      id: 'arg_3', title: '推动产业转型升级', claim: '技术进步带动产业结构调整与升级',
      mechanism: '因为新技术扩散，所以产业向高附加值环节迁移',
      logicChain: { sufficiency: '技术扩散带动升级', necessity: '无技术扩散则升级缺动力', clarity: '技术扩散推动产业上台阶' },
      evidenceNeeds: [], priority: 'reserve',
    },
  ],
  opposingArguments: [
    { id: 'opp_1', title: '人工智能导致大规模失业', evidence: '行业裁员报道与岗位替代研究', counterData: '拆年份与基数：对方可能只取调整初期数据、未区分存量替换与新增岗位。', response: '承认短期替代，但长期创造新岗位', priority: 'must' },
    { id: 'opp_2', title: '人工智能加剧教育不平等', evidence: '数字鸿沟调研与资源分配不均', counterData: '拆使用率与可及性、看样本地域与人均口径，用普惠覆盖数据对冲。', response: '制度配套与普惠措施', priority: 'should' },
    { id: 'opp_3', title: '隐私泄露风险被低估', evidence: '数据安全事件与监管空白研究', counterData: '追问事件发生率、基数与时间，区分个案与整体。', response: '承认风险，以制度回应与试点经验说明可控', priority: 'should' },
  ],
  crossExamination: [
    { id: 'cx_1', stage: '摸', question: '对方如何衡量短期成本与长期收益？', anchor: '对方承认要看长期，锁定长期比较战场。', expectedAnswer: '看长期', followUp: '按长期标准，我方收益是否更可持续？', pullBack: '您还没回答是否同意看长期。', target: '对方一辩' },
    { id: 'cx_2', stage: '打', question: '风险来自技术本身还是制度缺位？', anchor: '对方承认制度缺位，则风险可控。', expectedAnswer: '制度缺位', followUp: '那是否应该补制度而不是否定收益？', pullBack: '您方还没回答风险来源。', target: '对方二辩' },
    { id: 'cx_3', stage: '结', question: '对方数据口径是什么？', anchor: '小结：对方数据为局部口径，未证成整体结论。', expectedAnswer: '局部数据', followUp: '换成全国口径是否还成立？', pullBack: '小结时间属于我方。', target: '对方三辩' },
  ],
  redLines: [
    { statement: '绝不松口长期整体收益存在', why: '立论地基', pushBack: '短期成本不否定长期收益，请放回长期比较。' },
    { statement: '绝不承认风险不可控', why: '可控与否看制度补位', pushBack: '请追问发生率与基数。' },
  ],
  concessions: [
    { item: '承认短期转型阵痛真实存在', exchangeFor: '换取对方承认要看长期整体净收益', script: '我方承认短期成本，但请看长期净收益。' },
  ],
  positionPlan: [
    { position: '一辩', focus: '定义+判准+陈词', actions: ['界定关键词并写明判断边界', '立起主判准'], pitfalls: ['定义切题'] },
    { position: '二辩', focus: '质询+阐释+铺垫', actions: ['攻击纰漏', '摸底线建共识'], pitfalls: ['问蠢问题'] },
    { position: '三辩', focus: '摸打结堵', actions: ['摸前提', '追占比', '当场小结', '回避时拉回'], pitfalls: ['没小结'] },
    { position: '四辩', focus: '打扫战场+逻辑总结+价值升华', actions: ['补答与点名', '逻辑总结', '价值升华'], pitfalls: ['上来就升华'] },
    { position: '自由辩', focus: '弹药库+让位规则', actions: ['每人 15–20 条短回应', '同时站起用眼神让位'], pitfalls: ['抢麦'] },
  ],
  mootPlan: {
    rounds: [
      { name: '模辩 1', goal: '定义与判准共识', tasks: ['完整立论'], checkpoints: ['30 秒讲清判准', '全队无分歧'] },
      { name: '模辩 2', goal: '数据对冲与攻防预判', tasks: ['演练数据对冲'], checkpoints: ['每个核心数据有反数据拆解', '每组质询有锚点'] },
      { name: '模辩 3', goal: '全真流程与计时', tasks: ['全流程计时'], checkpoints: ['四辩能点名未答问题'] },
    ],
    rules: ['正赛前至少 3 场模辩', '换对手/持方', '记录问题并回补', '数据亲自核实'],
  },
};

const FIXED_HISTORY = [
  {
    round: 1, position: 'affirmative_1', speaker: '正方一辩',
    content: '谢谢主席。自动化降低重复劳动成本，提升就业效率，并创造新岗位。根据国家统计局数据[S1]，自动化确实提升了就业效率；中国信息通信研究院报告[S2]也显示岗位数量与质量在变化。',
    citations: [
      { id: 'S1', title: '国家统计局：人工智能与就业效率年度数据', url: 'https://stats.gov.cn/ai-jobs-2025' },
      { id: 'S2' }, // title/url 由 debate.library 补全
      { id: 'S8', title: '外部研究：自动化与就业', url: 'https://external.example.com/study' },
    ],
    invalidCitations: ['S99'],
  },
  {
    round: 2, position: 'negative_1', speaker: '反方一辩',
    content: '对方夸大了收益。人工智能导致大规模失业，行业裁员报道屡见不鲜；同时人工智能加剧教育不平等，数字鸿沟调研显示差距扩大。',
    citations: [
      { id: 'S3', title: '教育部 优质教育资源覆盖调研', url: 'https://moe.gov.cn/edu-2025' },
      { id: 'S10', title: '国际劳工组织 就业报告', url: 'https://ilo.org/report' },
    ],
    invalidCitations: [],
  },
  {
    round: 3, position: 'affirmative_2', speaker: '正方二辩',
    content: '优质教育资源应当向欠发达地区覆盖，促进教育公平，让更多孩子受益。我方引用媒体报道[S4]说明数字鸿沟仍然存在，但可以通过制度配套缓解。',
    citations: [{ id: 'S4', title: '某媒体评论：人工智能的隐忧', url: 'https://news.example.com/ai-risk' }],
    invalidCitations: [],
  },
  {
    round: 4, position: 'negative_2', speaker: '反方二辩',
    content: '我方承认岗位变化会带来短期成本，但这是结构调整的正常现象，不能因此否定长期收益。',
    citations: [],
    invalidCitations: [],
  },
];

async function buildValidationRoom(base) {
  const room = await createRoom(base, {
    topic: '人工智能利大于弊', side: 'affirmative', format: '华辩', debateType: 'value',
    memberId: 'm_owner', memberName: '小王',
  });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });
  await patchDossier(base, room.id, FIXED_DOSSIER);
  await addMaterial(base, room.id, { ...MATERIALS.m1, argumentId: 'arg_1', needId: 'need_1' });
  await addMaterial(base, room.id, { ...MATERIALS.m2, argumentId: 'arg_1', needId: 'need_2' });
  await addMaterial(base, room.id, { ...MATERIALS.m3, argumentId: 'arg_2', needId: 'need_3' });
  await addMaterial(base, room.id, { ...MATERIALS.m4 });
  return room;
}

test('validation：固定数据精确断言 metrics / counts / breakdown / composite', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await buildValidationRoom(base);

  const debate = {
    id: 'debate_fixed_1',
    topic: '人工智能利大于弊',
    library: [{ id: 'S2', title: '中国信息通信研究院 人工智能就业影响报告', url: 'https://caict.ac.cn/ai-report-2025' }],
    history: FIXED_HISTORY,
  };
  let r = await api(base, 'POST', `/rooms/${room.id}/validation`, { memberId: 'm_owner', debate });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const report = r.data.report;

  // ---- metrics（精确值） ----
  // 就绪度 93 的推导：setup=100；framework=100；research = 材料 4 条（3–5 档）→25 + 已核实 3/4×15=11.25
  //   + 覆盖 3/3×30=30 + 已检索 0 = 66.25 → 66.3；clash=100；drill=100；
  //   readiness = 0.10*100 + 0.30*100 + 0.20*66.3 + 0.25*100 + 0.15*100 = 93.26 → 93。
  assert.equal(report.metrics.readiness, 93);
  assert.equal(report.metrics.evidenceCoverage, 1);
  assert.equal(report.metrics.searchedSuggestionRate, 0);
  assert.equal(report.metrics.prepCitationShare, 0.667, '4/6');
  assert.equal(report.metrics.citationValidity, 0.857, '6/7');
  assert.equal(report.metrics.argumentCoverage, 0.667, '2/3');
  assert.equal(report.metrics.mechanismCoverage, 0.667, '2/3：arg_1/arg_2 机制关键词命中，arg_3 未命中');
  assert.equal(report.metrics.opponentHitRate, 0.667, '2/3');
  // composite = 100 × (0.20×0.93 + 0.15×1 + 0.10×0 + 0.20×(4/6) + 0.15×(6/7) + 0.05×(2/3) + 0.05×(2/3) + 0.10×(2/3))
  //           = 73.1238… → 73.1
  assert.equal(report.metrics.composite, 73.1);

  // ---- counts ----
  assert.deepEqual(report.counts, {
    speeches: 4,
    arguments: 3,
    argumentsMatched: 2,
    mechanismMatched: 2,
    needs: 3,
    needsCovered: 3,
    suggestions: 0,
    suggestionsSearched: 0,
    validCitations: 6,
    invalidCitations: 1,
    traceableCitations: 4,
    opposing: 3,
    opponentHits: 2,
  });

  // ---- breakdown.arguments ----
  const argBreak = Object.fromEntries(report.breakdown.arguments.map(a => [a.id, a]));
  assert.equal(argBreak.arg_1.matchedInDebate, true);
  assert.equal(argBreak.arg_1.mechanismMatched, true, 'arg_1 机制关键词（自动/重复/劳动）在正方一辩发言命中');
  assert.equal(argBreak.arg_1.evidenceCited, true, 'arg_1 关联材料 M1/M2 被引用');
  assert.equal(argBreak.arg_1.linkedMaterialCount, 2);
  assert.equal(argBreak.arg_1.matchedRound, 1);
  assert.equal(argBreak.arg_1.matchedBy, 'citation');
  assert.equal(argBreak.arg_2.matchedInDebate, true);
  assert.equal(argBreak.arg_2.mechanismMatched, true, 'arg_2 机制关键词（资源/覆盖）在正方二辩发言命中');
  assert.equal(argBreak.arg_2.evidenceCited, false, 'arg_2 关联材料 M3 未被引用（S4 命中的是未关联的 M4）');
  assert.equal(argBreak.arg_2.linkedMaterialCount, 1);
  assert.equal(argBreak.arg_2.matchedRound, 3);
  assert.equal(argBreak.arg_2.matchedBy, 'title-fragment', '命中 title 连续 4 字「优质教育」');
  assert.equal(argBreak.arg_3.matchedInDebate, false);
  assert.equal(argBreak.arg_3.mechanismMatched, false, 'arg_3 机制关键词未在发言中出现');
  assert.equal(argBreak.arg_3.evidenceCited, false);
  assert.equal(argBreak.arg_3.linkedMaterialCount, 0);
  assert.equal(argBreak.arg_3.matchedRound, null);

  // ---- breakdown.needs ----
  assert.equal(report.breakdown.needs.length, 3);
  assert.deepEqual(report.breakdown.needs.map(n => n.id), ['need_1', 'need_2', 'need_3']);
  for (const n of report.breakdown.needs) {
    assert.equal(n.covered, true);
    assert.equal(n.citedInDebate, true, `${n.id} 对应材料在辩论中被引用`);
  }

  // ---- breakdown.opposing ----
  const oppBreak = Object.fromEntries(report.breakdown.opposing.map(o => [o.id, o]));
  assert.equal(oppBreak.opp_1.hit, true);
  assert.equal(oppBreak.opp_1.hitRound, 2);
  assert.equal(oppBreak.opp_1.hitBy, '反方一辩');
  assert.ok(oppBreak.opp_1.hitSnippet.length <= 60);
  assert.match(oppBreak.opp_1.hitSnippet, /大规模失业/);
  assert.equal(oppBreak.opp_2.hit, true);
  assert.equal(oppBreak.opp_2.hitRound, 2);
  assert.match(oppBreak.opp_2.hitSnippet, /教育不平等/);
  assert.equal(oppBreak.opp_3.hit, false);
  assert.equal(oppBreak.opp_3.hitRound, null);
  assert.equal(oppBreak.opp_3.hitBy, null);
  assert.equal(oppBreak.opp_3.hitSnippet, '');

  // ---- breakdown.citations ----
  assert.equal(report.breakdown.citations.valid, 6);
  assert.equal(report.breakdown.citations.invalid, 1);
  assert.equal(report.breakdown.citations.traceable, 4);
  const unmatchedIds = report.breakdown.citations.unmatchedSources.map(s => s.id).sort();
  assert.deepEqual(unmatchedIds, ['S10', 'S8'], '有效但不可追溯的来源去重后 2 条');
  const s8 = report.breakdown.citations.unmatchedSources.find(s => s.id === 'S8');
  assert.equal(s8.title, '外部研究：自动化与就业');
  assert.equal(s8.url, 'https://external.example.com/study');

  // ---- weights / dimensions ----
  assert.deepEqual(report.weights, {
    readiness: 0.20, evidenceCoverage: 0.15, searchedSuggestionRate: 0.10,
    prepCitationShare: 0.20, citationValidity: 0.15, argumentCoverage: 0.05,
    mechanismCoverage: 0.05, opponentHitRate: 0.10,
  });
  assert.deepEqual(report.breakdown.dimensions.map(d => d.key), [
    'readiness', 'evidenceCoverage', 'searchedSuggestionRate', 'prepCitationShare',
    'citationValidity', 'argumentCoverage', 'mechanismCoverage', 'opponentHitRate',
  ]);
  const dims = Object.fromEntries(report.breakdown.dimensions.map(d => [d.key, d]));
  assert.equal(dims.readiness.score, 93);
  assert.equal(dims.readiness.weight, 0.2);
  assert.equal(dims.evidenceCoverage.score, 100);
  assert.equal(dims.searchedSuggestionRate.score, 0);
  assert.equal(dims.prepCitationShare.score, 66.7);
  assert.equal(dims.citationValidity.score, 85.7);
  assert.equal(dims.argumentCoverage.score, 66.7);
  assert.equal(dims.argumentCoverage.weight, 0.05);
  assert.equal(dims.mechanismCoverage.score, 66.7);
  assert.equal(dims.mechanismCoverage.label, '机制举证覆盖');
  assert.equal(dims.mechanismCoverage.weight, 0.05);
  assert.equal(dims.opponentHitRate.score, 66.7);

  // ---- notes / suggestions / 报告元信息 ----
  assert.match(report.id, /^vr_/);
  assert.equal(report.debateId, 'debate_fixed_1');
  assert.equal(report.topic, '人工智能利大于弊');
  assert.ok(report.createdAt);
  assert.ok(Array.isArray(report.notes) && report.notes.length >= 7);
  assert.ok(report.notes.some(n => /composite/.test(n) && /权重/.test(n)));
  assert.ok(report.notes.some(n => /机制举证覆盖/.test(n) && /≥2 个不同关键词/.test(n)));
  assert.ok(report.notes.some(n => /5 个维度/.test(n) && /辩位演练 0\.15/.test(n)));
  assert.ok(report.notes.some(n => /评委述票口径/.test(n) && /评委更看重机制层举证/.test(n)));
  assert.ok(report.notes.some(n => /可追溯/.test(n)));
  assert.ok(report.notes.some(n => /无效引用/.test(n)));
  assert.ok(Array.isArray(report.suggestions) && report.suggestions.length >= 1 && report.suggestions.length <= 3);
  assert.ok(report.suggestions.some(s => s.includes('引用规范')), report.suggestions.join(' | '));
  assert.ok(report.suggestions.some(s => s.includes('备赛衔接')), report.suggestions.join(' | '));
  // arg_3 机制未说清 → 机制举证建议优先于「论点执行」（建议上限 3 条）
  assert.ok(report.suggestions.some(s => /机制举证/.test(s) && /2\/3/.test(s) && /评委明确表示不认没有机理层面举证的论断/.test(s)), report.suggestions.join(' | '));

  // 报告追加到房间
  assert.equal(r.data.room.validationReports.length, 1);
  assert.equal(r.data.room.validationReports[0].id, report.id);
  assert.equal(r.data.room.validationReports[0].metrics.composite, 73.1);
  r = await api(base, 'GET', `/rooms/${room.id}`);
  assert.equal(r.data.room.validationReports.length, 1);

  // ---- 缺 debate / 空 history：不崩溃，指标按空口径 ----
  r = await api(base, 'POST', `/rooms/${room.id}/validation`, { memberId: 'm_owner' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const emptyReport = r.data.report;
  assert.equal(emptyReport.counts.speeches, 0);
  assert.equal(emptyReport.metrics.argumentCoverage, 0);
  assert.equal(emptyReport.metrics.mechanismCoverage, 0);
  assert.equal(emptyReport.metrics.citationValidity, 0);
  assert.equal(emptyReport.metrics.prepCitationShare, 0);
  assert.equal(emptyReport.metrics.opponentHitRate, 0);
  assert.equal(emptyReport.metrics.evidenceCoverage, 1, '证据需求全部覆盖');
  assert.equal(emptyReport.metrics.readiness, 93);
  // composite = 100 × (0.20×0.93 + 0.15×1) = 33.6
  assert.equal(emptyReport.metrics.composite, 33.6);
  assert.ok(emptyReport.notes.some(n => /无发言记录/.test(n)));
  assert.ok(emptyReport.suggestions.some(s => /没有发言记录/.test(s)));
  assert.equal(r.data.room.validationReports.length, 2);
  assert.equal(r.data.room.validationReports[1].id, emptyReport.id);

  // ---- 报告最多保留 20 条 ----
  for (let i = 0; i < 19; i++) {
    r = await api(base, 'POST', `/rooms/${room.id}/validation`, { debate: { id: `loop_${i}`, history: [] } });
    assert.equal(r.status, 200);
  }
  r = await api(base, 'GET', `/rooms/${room.id}`);
  assert.equal(r.data.room.validationReports.length, 20, '最多保留 20 条');
  assert.equal(r.data.room.validationReports[19].debateId, 'loop_18', '最新报告在末尾');
  assert.equal(r.data.room.validationReports[0].debateId, '未关联辩论', '最早的固定报告被挤出（保留最近 20 条）');
});

test('validation：缺 library 时仍可计算；side=negative 的侧别归属', () => {
  const now = new Date().toISOString();
  const room = {
    ...prep.emptyRoom(),
    id: 'prep_unit_val',
    code: 'ABCDEF',
    name: '反方备赛组',
    topic: '算法推荐是否利大于弊',
    side: 'negative',
    format: '华辩',
    debateType: 'auto',
    createdAt: now,
    updatedAt: now,
    members: [{ id: 'm1', name: 'A', role: 'owner', joinedAt: now }],
    materials: [{
      id: 'mat_x', title: '官方数据报告', content: '信息茧房调研数据', url: 'https://x.gov.cn/report', type: '统计数据',
      tags: [], authorId: 'm1', authorName: 'A', source: 'manual', verified: true,
      argumentId: 'arg_x', needId: 'need_x', suggestionId: null, credibility: 'high', pinned: false,
      likes: [], comments: [], createdAt: now, updatedAt: now,
    }],
    dossier: {
      ...prep.emptyDossier(),
      criterion: { main: '信息环境质量', alternatives: [] },
      arguments: [{
        id: 'arg_x', title: '算法推荐加剧信息茧房', claim: '算法推荐让用户只接触同类信息，加剧信息茧房',
        mechanism: '因为推荐系统偏好高互动内容，所以信息来源收窄',
        evidenceNeeds: [{ id: 'need_x', description: '信息茧房调研数据', type: '统计数据' }],
        priority: 'core',
      }],
      opposingArguments: [{
        id: 'opp_x', title: '算法推荐提升信息获取效率', evidence: '平台效率研究', response: '效率不等于信息质量', priority: 'must',
      }],
      crossExamination: [
        { id: 'c1', question: 'Q1', expectedAnswer: 'A1', followUp: 'F1' },
        { id: 'c2', question: 'Q2', expectedAnswer: 'A2', followUp: 'F2' },
        { id: 'c3', question: 'Q3', expectedAnswer: 'A3', followUp: 'F3' },
      ],
    },
  };
  // 反方站：negative 发言 = 我方；affirmative 发言 = 对方；无 library，citations 自带 title/url
  const debate = {
    id: 'd_neg',
    history: [
      {
        round: 1, position: 'affirmative_1', speaker: '正方一辩',
        content: '算法推荐提升信息获取效率，平台效率研究显示用户更满意。',
        citations: [], invalidCitations: [],
      },
      {
        round: 2, position: 'negative_1', speaker: '反方一辩',
        content: '算法推荐加剧信息茧房，让用户只接触同类信息；根据官方数据报告[S1]，信息茧房调研显示来源收窄。',
        citations: [{ id: 'S1', title: '官方数据报告', url: 'https://x.gov.cn/report' }],
        invalidCitations: ['S7'],
      },
    ],
  };
  const report = prep.buildValidationReport(room, debate);
  assert.equal(report.counts.speeches, 2);
  assert.equal(report.metrics.evidenceCoverage, 1);
  assert.equal(report.metrics.argumentCoverage, 1, '论点只在反方（我方）发言中命中');
  assert.equal(report.metrics.mechanismCoverage, 1, '机制关键词（推荐/信息/来源/收窄）在我方发言命中');
  assert.equal(report.metrics.opponentHitRate, 1, '预判论点只在正方（对方）发言中命中');
  assert.equal(report.metrics.citationValidity, 0.5, '1 有效 + 1 无效');
  assert.equal(report.metrics.prepCitationShare, 1);
  assert.equal(report.metrics.searchedSuggestionRate, 0, '无检索建议记 0');
  // readiness：setup 65、framework 38（10 判准 + 8 单论点 + 20 机制 + 0 逻辑链）、research 60、clash 43（8+20+15）、drill 0
  //   = 0.10*65 + 0.30*38 + 0.20*60 + 0.25*43 = 40.65 → 41
  assert.equal(report.metrics.readiness, 41);
  assert.equal(report.metrics.composite, 70.7,
    '100 × (0.20×0.41 + 0.15×1 + 0.10×0 + 0.20×1 + 0.15×0.5 + 0.05×1 + 0.05×1 + 0.10×1) = 70.65 → 70.7');
  assert.equal(report.breakdown.arguments[0].matchedInDebate, true);
  assert.equal(report.breakdown.arguments[0].mechanismMatched, true);
  assert.equal(report.breakdown.arguments[0].evidenceCited, true);
  assert.equal(report.breakdown.opposing[0].hit, true);
  assert.equal(report.breakdown.opposing[0].hitRound, 1);
  assert.equal(report.breakdown.opposing[0].hitBy, '正方一辩');
  assert.equal(report.breakdown.citations.unmatchedSources.length, 0);
  assert.equal(report.breakdown.needs[0].citedInDebate, true);
});

// =========================================================================
// 7. 导出 Markdown
// =========================================================================

test('export：Markdown 关键小节、覆盖状态、验证摘要与文件名', async t => {
  const { server, base } = startApp();
  t.after(() => server.close());
  const room = await createRoom(base, {
    topic: '人工智能利大于弊', side: 'affirmative', format: '华辩', debateType: 'value',
    memberId: 'm_owner', memberName: '小王',
  });
  await api(base, 'POST', '/rooms/join', { code: room.code, memberId: 'm_2', memberName: '小李' });
  await patchDossier(base, room.id, {
    ...FIXED_DOSSIER,
    definitions: [{ term: '效率', definition: '投入产出比', note: '避免只看短期' }],
    battlefields: [{ name: '长期 vs 短期', note: '对方强调短期成本', advantage: 'ours' }],
    arguments: [
      {
        id: 'arg_1', title: '自动化提升就业效率', claim: '自动化降低重复劳动成本，提升就业效率并创造新岗位',
        mechanism: '因为自动化接管重复劳动，所以单位时间产出上升',
        evidenceNeeds: [
          { id: 'need_1', description: '近三年官方就业效率统计数据', type: '统计数据' },
          { id: 'need_2', description: '权威机构岗位结构年度报告', type: '统计数据' },
        ],
        priority: 'core',
      },
      {
        id: 'arg_2', title: '扩大优质教育覆盖', claim: '优质教育资源向欠发达地区覆盖，促进教育公平',
        mechanism: '因为在线资源边际成本低，所以覆盖范围扩大',
        evidenceNeeds: [{ id: 'need_3', description: '权威机构教育资源覆盖调研', type: '学术研究' }],
        priority: 'support',
      },
    ],
    opposingArguments: FIXED_DOSSIER.opposingArguments.slice(0, 2),
    crossExamination: FIXED_DOSSIER.crossExamination,
  });
  // M1 覆盖 need_1；M2 未核实且不关联；need_2/need_3 未覆盖
  await addMaterial(base, room.id, { ...MATERIALS.m1, argumentId: 'arg_1', needId: 'need_1' });
  await addMaterial(base, room.id, { ...MATERIALS.m2, verified: false });

  // 生成一份验证报告（1 有效可追溯 + 1 无效）
  let r = await api(base, 'POST', `/rooms/${room.id}/validation`, {
    memberId: 'm_owner',
    debate: {
      id: 'debate_export',
      history: [
        {
          round: 1, position: 'affirmative_1', speaker: '正方一辩',
          content: '自动化提升就业效率，根据国家统计局数据[S1]。',
          citations: [{ id: 'S1', title: '国家统计局：人工智能与就业效率年度数据', url: 'https://stats.gov.cn/ai-jobs-2025' }],
          invalidCitations: ['S9'],
        },
      ],
    },
  });
  assert.equal(r.status, 200);

  r = await api(base, 'GET', `/rooms/${room.id}/export`);
  assert.equal(r.status, 200);
  const { markdown, filename } = r.data;
  assert.equal(filename, '备赛-人工智能利大于弊-正方.md');
  assert.ok(markdown.includes('# 备赛手册：人工智能利大于弊'));
  assert.match(markdown, /\*\*持方\*\*：正方/);
  assert.match(markdown, /\*\*赛制\*\*：华辩/);
  assert.match(markdown, /\*\*辩题类型\*\*：价值辩/);
  assert.match(markdown, /\*\*房间码\*\*：/);
  assert.match(markdown, /## 一、辩题拆解/);
  assert.match(markdown, /### 1\. 定义/);
  assert.match(markdown, /\| 效率 \| 投入产出比 \| 避免只看短期 \|/);
  assert.match(markdown, /### 2\. 判准/);
  assert.match(markdown, /主判准\*\*：社会总福利/);
  assert.match(markdown, /备选\/防守判准\*\*：个人权利/);
  assert.match(markdown, /判准防御\*\*：长期总福利更合题/);
  assert.match(markdown, /预判对方判准\*\*：对方可能以个人权利为判准/);
  assert.match(markdown, /### 3\. 战场/);
  assert.match(markdown, /长期 vs 短期/);
  assert.match(markdown, /## 二、论点提纲/);
  assert.match(markdown, /自动化提升就业效率/);
  assert.match(markdown, /扩大优质教育覆盖/);
  assert.match(markdown, /\*\*机制\*\*：因为自动化接管重复劳动/);
  assert.match(markdown, /\*\*逻辑链自检\*\*：充分性：待补 ｜ 必要性：待补 ｜ 清晰性：待补/);
  assert.match(markdown, /\[x\] 近三年官方就业效率统计数据（统计数据） — 已覆盖：国家统计局/);
  assert.match(markdown, /\[ \] 权威机构岗位结构年度报告（统计数据） — 未覆盖/);
  assert.match(markdown, /\[ \] 权威机构教育资源覆盖调研（学术研究） — 未覆盖/);
  assert.match(markdown, /预判对方论点与回应/);
  assert.match(markdown, /人工智能导致大规模失业/);
  assert.match(markdown, /数据对冲\/口径拆解：拆年份与基数/);
  assert.match(markdown, /我方回应：承认短期替代/);
  assert.match(markdown, /### 质询问题（摸—打—结—堵）/);
  assert.match(markdown, /1\. \[摸\] \*\*问\*\*：对方如何衡量短期成本与长期收益？/);
  assert.match(markdown, /2\. \[打\] \*\*问\*\*：风险来自技术本身还是制度缺位？/);
  assert.match(markdown, /阶段：摸（简单问题探前提\/底线）/);
  assert.match(markdown, /锚点：对方承认要看长期/);
  assert.match(markdown, /拉回话术：您还没回答是否同意看长期/);
  assert.match(markdown, /建议对象：对方一辩/);
  assert.match(markdown, /预期回答：看长期/);
  assert.match(markdown, /### 底线与让步/);
  assert.match(markdown, /绝不松口长期整体收益存在/);
  assert.match(markdown, /为什么不能松口：立论地基/);
  assert.match(markdown, /对方压迫时怎么顶回去：短期成本不否定长期收益/);
  assert.match(markdown, /承认短期转型阵痛真实存在/);
  assert.match(markdown, /换取：换取对方承认要看长期整体净收益/);
  assert.match(markdown, /### 辩位分工/);
  assert.match(markdown, /\*\*一辩\*\*：定义\+判准\+陈词/);
  assert.match(markdown, /关键动作：界定关键词并写明判断边界；立起主判准/);
  assert.match(markdown, /避坑：定义切题/);
  assert.match(markdown, /\*\*自由辩\*\*/);
  assert.match(markdown, /### 模考计划/);
  assert.match(markdown, /\*\*模辩 1\*\*：定义与判准共识/);
  assert.match(markdown, /检查点：30 秒讲清判准；全队无分歧/);
  assert.match(markdown, /\*\*模考规则\*\*：正赛前至少 3 场模辩/);
  assert.match(markdown, /## 三、证据检索建议/);
  assert.match(markdown, /尚未生成证据检索建议/);
  assert.match(markdown, /## 四、共享资料清单/);
  assert.match(markdown, /国家统计局：人工智能与就业效率年度数据/);
  assert.match(markdown, /已核实/);
  assert.match(markdown, /未核实/);
  assert.match(markdown, /https:\/\/stats\.gov\.cn\/ai-jobs-2025/);
  assert.match(markdown, /手动添加/);
  assert.match(markdown, /## 五、验证报告摘要/);
  assert.match(markdown, /综合得分\*\*：/);
  assert.match(markdown, /备赛资料引用占比/);
  assert.match(markdown, /改进建议/);
  assert.match(markdown, /## 六、下一步建议/);
  assert.match(markdown, /由 debate-arena 备赛工作台生成/);

  // 非法字符在文件名中被清理
  r = await api(base, 'PATCH', `/rooms/${room.id}`, { memberId: 'm_owner', patch: { topic: 'AI/治理: 利大于弊?' } });
  assert.equal(r.status, 200);
  r = await api(base, 'GET', `/rooms/${room.id}/export`);
  assert.equal(r.data.filename, '备赛-AI治理利大于弊-正方.md');
  assert.ok(!/[/\\:*?"<>|]/.test(r.data.filename));

  // 旧数据（缺全部培训新字段）：export 容错，显示「尚未…」，不崩溃
  const svc = prep.createPrepService({ dataFile: null });
  const oldRoom = svc.createRoom({ topic: '旧房间缺新字段', memberId: 'm_old', memberName: '旧' });
  const oldMarkdown = prep.buildExportMarkdown({
    ...svc.getRoom(oldRoom.id),
    dossier: {
      ...prep.emptyDossier(),
      criterion: { main: '旧判准', alternatives: [] },
      arguments: [{ id: 'arg_old', title: '旧论点', claim: '旧主张', mechanism: '旧机制', evidenceNeeds: [], priority: 'core' }],
      opposingArguments: [{ id: 'opp_old', title: '旧预判', evidence: '旧论据', response: '旧回应', priority: 'must' }],
      crossExamination: [{ id: 'cx_old', question: '旧质询', expectedAnswer: '旧答', followUp: '旧追问' }],
    },
  }).markdown;
  assert.match(oldMarkdown, /判准防御\*\*：（尚未填写判准防御/);
  assert.match(oldMarkdown, /预判对方判准\*\*：（尚未预判对方判准）/);
  assert.match(oldMarkdown, /逻辑链自检\*\*：充分性：待补 ｜ 必要性：待补 ｜ 清晰性：待补/);
  assert.match(oldMarkdown, /数据对冲\/口径拆解：（尚未准备数据对冲/);
  assert.match(oldMarkdown, /旧质询/);
  assert.match(oldMarkdown, /锚点：（尚未写锚点\/小结句）/);
  assert.match(oldMarkdown, /拉回话术：（尚未写拉回话术）/);
  assert.match(oldMarkdown, /建议对象：（尚未指定盘问对象）/);
  assert.match(oldMarkdown, /（尚未确定底线口供）/);
  assert.match(oldMarkdown, /（尚未准备可让步项）/);
  assert.match(oldMarkdown, /（尚未安排辩位分工）/);
  assert.match(oldMarkdown, /（尚未制定模考计划）/);

  // 未知房间 404
  r = await api(base, 'GET', '/rooms/prep_nope/export');
  assert.equal(r.status, 404);
});

// =========================================================================
// 8. 持久化 / 容错 / 内存模式
// =========================================================================

test('旧数据兼容：缺培训新字段的房间重新加载后可读、可引导、可验证、可导出', () => {
  // 直接构造旧版落盘 JSON（无 redLines/concessions/positionPlan/mootPlan；论点无 logicChain；预判无 counterData；
  // 质询无 stage/anchor/pullBack/target；criterion 无 defense/opponentCriterion；建议 queries 无 kind）
  const oldFile = path.join(TMP_DIR, 'old-state.json');
  const now = '2026-01-01T00:00:00.000Z';
  const oldRoom = {
    id: 'prep_oldroom', code: 'OLD123', name: '旧房间', topic: '人工智能利大于弊',
    side: 'affirmative', format: '华辩', debateType: 'auto', createdAt: now, updatedAt: now,
    members: [{ id: 'm_old', name: '老队员', role: 'owner', joinedAt: now }],
    materials: [{
      id: 'mat_old', title: '旧资料', content: '旧内容', url: 'https://old.gov.cn/1', type: '统计数据',
      tags: [], authorId: 'm_old', authorName: '老队员', source: 'manual', verified: true,
      argumentId: 'arg_old', needId: 'need_old', suggestionId: null, credibility: 'high', pinned: false,
      likes: [], comments: [], createdAt: now, updatedAt: now,
    }],
    dossier: {
      definitions: [{ term: '效率', definition: '投入产出比' }],
      criterion: { main: '社会总福利', alternatives: ['个人权利'] },
      battlefields: [],
      arguments: [{
        id: 'arg_old', title: '自动化提升就业效率', claim: '自动化提升就业效率', mechanism: '因为自动化接管重复劳动，所以效率上升',
        evidenceNeeds: [{ id: 'need_old', description: '近三年官方就业效率统计数据', type: '统计数据' }], priority: 'core',
      }],
      opposingArguments: [{ id: 'opp_old', title: '人工智能导致失业', evidence: '裁员报道', response: '长期创造新岗位', priority: 'must' }],
      crossExamination: [{ id: 'cx_old', question: '对方数据口径是什么？', expectedAnswer: '局部数据', followUp: '全国口径呢？' }],
      evidenceSuggestions: [{
        id: 'sug_old', argumentId: 'arg_old', argumentTitle: '自动化提升就业效率', needId: 'need_old',
        needDescription: '近三年官方就业效率统计数据',
        queries: [{ query: '就业效率 2025 官方统计', purpose: '证明效率提升' }],
        sourcePriority: ['官方统计'], counterSearch: '找裁员反例', verificationTips: '核对口径',
        status: 'suggested', materialIds: [], createdAt: now,
      }],
      generatedAt: now, outlineVersion: 1, suggestionsGeneratedAt: null,
    },
    validationReports: [],
  };
  fs.writeFileSync(oldFile, JSON.stringify({ version: 1, savedAt: now, rooms: [oldRoom] }), 'utf8');

  const svc = prep.createPrepService({ dataFile: oldFile });
  const room = svc.getRoom('prep_oldroom');
  assert.ok(room);
  // hydrateRoom 补齐默认值
  assert.deepEqual(room.dossier.redLines, []);
  assert.deepEqual(room.dossier.concessions, []);
  assert.deepEqual(room.dossier.positionPlan, []);
  assert.deepEqual(room.dossier.mootPlan, { rounds: [], rules: [] });
  assert.deepEqual(room.dossier.criterion, { main: '社会总福利', alternatives: ['个人权利'], defense: '', opponentCriterion: '' });
  assert.deepEqual(room.dossier.arguments[0].logicChain, { sufficiency: '', necessity: '', clarity: '' });
  assert.equal(room.dossier.opposingArguments[0].counterData, '');
  assert.equal(room.dossier.crossExamination[0].stage, '');
  assert.equal(room.dossier.crossExamination[0].anchor, '');
  assert.equal(room.dossier.crossExamination[0].pullBack, '');
  assert.equal(room.dossier.crossExamination[0].target, '');
  assert.equal(room.dossier.evidenceSuggestions[0].queries[0].kind, 'support', '旧 queries 缺 kind → support');

  // 可引导（5 维、无 NaN；旧数据不崩）
  const guide = svc.getGuide('prep_oldroom');
  assert.equal(guide.dimensions.length, 5);
  for (const d of guide.dimensions) assert.ok(Number.isFinite(d.score), `${d.key} score 有限`);
  assert.ok(Number.isFinite(guide.readiness));
  assert.equal(guide.trainingCards.length, 5);
  assert.equal(guide.drillPlan.rounds.length, 3);

  // 可验证（旧房间字段缺失时机制/论点/质询按空口径）
  const report = prep.buildValidationReport(room, {
    id: 'old_debate',
    history: [{ round: 1, position: 'affirmative_1', speaker: '正方一辩', content: '自动化提升就业效率，因为自动化接管重复劳动，所以效率上升。', citations: [], invalidCitations: [] }],
  });
  assert.equal(report.metrics.argumentCoverage, 1);
  assert.equal(report.metrics.mechanismCoverage, 1);
  assert.ok(Number.isFinite(report.metrics.composite));
  assert.equal(report.counts.mechanismMatched, 1);

  // 可导出（缺新字段显示「尚未…」）
  const md = prep.buildExportMarkdown(room).markdown;
  assert.match(md, /对方数据口径是什么？/);
  assert.match(md, /锚点：（尚未写锚点\/小结句）/);
  assert.match(md, /（尚未安排辩位分工）/);
  assert.match(md, /（尚未制定模考计划）/);

  // 旧房间可继续 PATCH 新字段
  svc.patchDossier('prep_oldroom', {
    memberId: 'm_old',
    patch: { redLines: [{ statement: '绝不松口长期收益' }], mootPlan: { rounds: [{ name: '模辩 1', goal: '定义判准' }] } },
  });
  const updated = svc.getRoom('prep_oldroom');
  assert.equal(updated.dossier.redLines.length, 1);
  assert.match(updated.dossier.redLines[0].id, /^red_/);
  assert.equal(updated.dossier.mootPlan.rounds[0].name, '模辩 1');
  assert.match(updated.dossier.mootPlan.rounds[0].id, /^moot_/);
  assert.equal(updated.dossier.arguments[0].id, 'arg_old', '旧论点 id 保留');
});

test('持久化：默认 PREP_DATA_FILE 路由写入、重新加载仍在、无密钥；损坏文件容错；内存模式', async t => {
  // 1) 默认导出路由（不注入 dataFile）→ 懒加载 service 读取 process.env.PREP_DATA_FILE
  const defaultRouter = require('../src/routes/prep');
  const app1 = express();
  app1.use(express.json({ limit: '2mb' }));
  app1.use('/api/prep', defaultRouter);
  const server1 = app1.listen(0);
  t.after(() => server1.close());
  const base1 = `http://127.0.0.1:${server1.address().port}/api/prep`;
  const room = await createRoom(base1, { topic: '持久化测试辩题', memberId: 'm_persist', memberName: '持久' });
  await api(base1, 'POST', '/rooms/join', { code: room.code, memberId: 'm_p2', memberName: '队友' });
  let r = await api(base1, 'POST', `/rooms/${room.id}/materials`, {
    memberId: 'm_persist',
    material: { title: '持久化资料', content: '内容', url: 'https://persist.example.com/1', verified: true, tags: ['持久'] },
  });
  assert.equal(r.status, 200);
  const matId = r.data.material.id;
  r = await api(base1, 'POST', `/rooms/${room.id}/materials/${matId}/like`, { memberId: 'm_p2' });
  assert.deepEqual(r.data.material.likes, ['m_p2']);
  r = await api(base1, 'POST', `/rooms/${room.id}/materials/${matId}/comments`, { memberId: 'm_p2', text: '评论保留' });
  assert.equal(r.data.material.comments.length, 1);
  await patchDossier(base1, room.id, {
    criterion: { main: '持久化判准', alternatives: [] },
    arguments: [{ id: 'arg_p', title: '持久化论点', claim: 'c', mechanism: 'm', evidenceNeeds: [{ id: 'need_p', description: '需求', type: '统计数据' }], priority: 'core' }],
  }, 'm_persist');

  // 2) 新 service（重新加载文件）→ 数据仍在
  const service2 = prep.createPrepService({ dataFile: DATA_FILE, searchProvider: null });
  const loaded = service2.getRoom(room.id);
  assert.equal(loaded.topic, '持久化测试辩题');
  assert.equal(loaded.members.length, 2);
  assert.equal(loaded.materials.length, 1);
  assert.equal(loaded.materials[0].id, matId);
  assert.deepEqual(loaded.materials[0].likes, ['m_p2']);
  assert.equal(loaded.materials[0].comments.length, 1);
  assert.equal(loaded.materials[0].comments[0].text, '评论保留');
  assert.equal(loaded.dossier.criterion.main, '持久化判准');
  assert.equal(loaded.dossier.arguments[0].id, 'arg_p');
  assert.equal(loaded.dossier.arguments[0].evidenceNeeds[0].covered, false);
  assert.equal(loaded.stats.materialCount, 1);
  assert.equal(service2.listRooms('m_persist').length, 1);
  assert.equal(service2.listRooms('m_p2').length, 1);

  // 数据文件：合法 JSON，不包含 API Key 等敏感信息
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const parsedFile = JSON.parse(raw);
  assert.equal(parsedFile.version, 1);
  assert.ok(Array.isArray(parsedFile.rooms));
  const saved = parsedFile.rooms.find(x => x.id === room.id);
  assert.ok(saved);
  assert.ok(!raw.includes('apiKey') && !raw.includes('sk-'));
  assert.equal(saved.dossier.generatedAt, null, '不是模型生成，不写 generatedAt');

  // 3) 环境变量生效：不传 dataFile 时读取 PREP_DATA_FILE
  const envService = prep.createPrepService();
  assert.equal(envService.dataFile, DATA_FILE);

  // 4) 损坏数据文件：不抛错，从空数据启动；后续写入恢复为合法 JSON
  const corruptFile = path.join(TMP_DIR, 'corrupt.json');
  fs.writeFileSync(corruptFile, '{ this is not json', 'utf8');
  const corruptService = prep.createPrepService({ dataFile: corruptFile });
  assert.deepEqual(corruptService.listRooms('m'), []);
  const cr = corruptService.createRoom({ topic: '损坏恢复', memberId: 'm_c', memberName: 'C' });
  assert.equal(cr.topic, '损坏恢复');
  const reloaded = prep.createPrepService({ dataFile: corruptFile });
  assert.equal(reloaded.getRoom(cr.id).topic, '损坏恢复');
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(corruptFile, 'utf8')));

  // 5) 写入失败容错：dataFile 的父路径是文件 → save 不抛错、请求仍成功、内存状态有效
  const blocker = path.join(TMP_DIR, 'blocker-file');
  fs.writeFileSync(blocker, 'x', 'utf8');
  const blockedService = prep.createPrepService({ dataFile: path.join(blocker, 'state.json') });
  const br = blockedService.createRoom({ topic: '写盘失败仍可用', memberId: 'm_b', memberName: 'B' });
  assert.equal(blockedService.getRoom(br.id).topic, '写盘失败仍可用');

  // 6) 内存模式：不写文件
  const mem = prep.createPrepService({ dataFile: null });
  assert.equal(mem.dataFile, null);
  assert.equal(mem.memoryOnly, true);
  const mr = mem.createRoom({ topic: '内存模式', memberId: 'm_mem', memberName: 'M' });
  assert.equal(mem.getRoom(mr.id).topic, '内存模式');
  assert.equal(fs.existsSync(path.join(TMP_DIR, 'prep-state.json.undefined.tmp')), false);
});

// =========================================================================
// 9. dev-mock 备赛分支（离线演示可用性 + 现有分支不回归）
// =========================================================================

test('dev-mock：识别备赛提纲/检索建议 prompt，返回可规范化、内容丰富的演示 JSON；现有分支不回归', () => {
  const room = prep.createPrepService({ dataFile: null }).createRoom({
    topic: '人工智能利大于弊', side: 'affirmative', format: '华辩', debateType: 'value',
    memberId: 'm_mock', memberName: '演示',
  });

  // 提纲：system 含「备赛提纲」
  const outlineMsgs = prep.buildOutlineMessages(room);
  const outlineChunks = devMock.mockChat({
    messages: [
      { role: 'system', content: outlineMsgs.system },
      { role: 'user', content: outlineMsgs.user },
    ],
  });
  const outlineText = outlineChunks.map(c => c.choices[0].delta.content).join('');
  const outlineParsed = JSON.parse(outlineText);
  assert.equal(outlineParsed.arguments.length, 3);
  for (const a of outlineParsed.arguments) {
    assert.ok(a.title && a.claim && a.mechanism && a.priority);
    assert.ok(a.evidenceNeeds.length >= 1 && a.evidenceNeeds.length <= 2);
    assert.ok(a.logicChain && a.logicChain.sufficiency && a.logicChain.necessity && a.logicChain.clarity, '每个论点逻辑链三项');
    for (const n of a.evidenceNeeds) assert.ok(n.description && n.type);
  }
  assert.ok(outlineParsed.opposingArguments.length >= 2);
  for (const o of outlineParsed.opposingArguments) assert.ok(o.counterData && o.counterData.length >= 10, '每个预判有数据对冲');
  assert.ok(outlineParsed.crossExamination.length >= 3);
  assert.deepEqual([...new Set(outlineParsed.crossExamination.map(c => c.stage))].sort(), ['打', '摸', '结', '堵'].sort(), '质询覆盖摸/打/结/堵');
  for (const c of outlineParsed.crossExamination) assert.ok(c.anchor && c.pullBack && c.target, '质询含锚点/拉回/对象');
  assert.ok(outlineParsed.criterion.main);
  assert.ok(outlineParsed.criterion.defense && outlineParsed.criterion.opponentCriterion, '判准防御+对方判准');
  assert.ok(outlineParsed.redLines.length >= 2 && outlineParsed.redLines.every(r => r.statement && r.why && r.pushBack));
  assert.ok(outlineParsed.concessions.length >= 1 && outlineParsed.concessions.every(c => c.item && c.exchangeFor && c.script));
  assert.deepEqual(outlineParsed.positionPlan.map(p => p.position), ['一辩', '二辩', '三辩', '四辩', '自由辩']);
  for (const p of outlineParsed.positionPlan) assert.ok(p.focus && p.actions.length >= 2 && p.pitfalls.length >= 1);
  assert.equal(outlineParsed.mootPlan.rounds.length, 3);
  for (const rd of outlineParsed.mootPlan.rounds) assert.ok(rd.name && rd.goal && rd.tasks.length >= 2 && rd.checkpoints.length >= 2);
  assert.ok(outlineParsed.mootPlan.rules.length >= 3);
  const normalizedOutline = prep.normalizeOutlineOutput(outlineParsed, room);
  assert.equal(normalizedOutline.arguments.length, 3);
  const totalNeeds = normalizedOutline.arguments.reduce((n, a) => n + a.evidenceNeeds.length, 0);
  assert.equal(totalNeeds, 6);
  assert.ok(normalizedOutline.arguments.every(a => /^arg_/.test(a.id)));
  assert.ok(normalizedOutline.arguments.every(a => a.evidenceNeeds.every(n => /^need_/.test(n.id))));
  // 新数组规范化后：id 前缀与内容完整
  assert.equal(normalizedOutline.redLines.length, outlineParsed.redLines.length);
  assert.ok(normalizedOutline.redLines.every(r => /^red_/.test(r.id)));
  assert.ok(normalizedOutline.concessions.every(c => /^con_/.test(c.id)));
  assert.equal(normalizedOutline.positionPlan.length, 5);
  assert.ok(normalizedOutline.positionPlan.every(p => /^pos_/.test(p.id)));
  assert.equal(normalizedOutline.mootPlan.rounds.length, 3);
  assert.ok(normalizedOutline.mootPlan.rounds.every(r => /^moot_/.test(r.id)));
  assert.ok(normalizedOutline.mootPlan.rules.length >= 3);
  for (const a of normalizedOutline.arguments) {
    for (const k of ['sufficiency', 'necessity', 'clarity']) assert.ok(a.logicChain[k], `normalized logicChain.${k}`);
  }
  assert.ok(normalizedOutline.opposingArguments.every(o => o.counterData));
  assert.ok(normalizedOutline.crossExamination.every(c => ['摸', '打', '结', '堵'].includes(c.stage) && c.anchor && c.pullBack && c.target));

  // 证据检索建议：用 mock 提纲生成 prompt（含 6 个 needId），mock 应返回 6 条对应建议
  const roomAfterOutline = {
    ...room,
    dossier: { ...room.dossier, ...normalizedOutline },
  };
  const evMsgs = prep.buildEvidenceMessages(roomAfterOutline);
  assert.match(evMsgs.system, /证据检索建议/);
  assert.match(evMsgs.system, /support/);
  assert.match(evMsgs.system, /counter/);
  assert.match(evMsgs.system, /verify/);
  const evChunks = devMock.mockChat({
    messages: [
      { role: 'system', content: evMsgs.system },
      { role: 'user', content: evMsgs.user },
    ],
  });
  const evText = evChunks.map(c => c.choices[0].delta.content).join('');
  const evParsed = JSON.parse(evText);
  assert.equal(evParsed.suggestions.length, 6, '6 条检索建议');
  const evNormalized = prep.normalizeEvidenceOutput(evParsed, roomAfterOutline);
  assert.equal(evNormalized.suggestions.length, 6);
  const needIds = new Set(normalizedOutline.arguments.flatMap(a => a.evidenceNeeds.map(n => n.id)));
  let queryCount = 0;
  for (const s of evNormalized.suggestions) {
    assert.ok(normalizedOutline.arguments.some(a => a.id === s.argumentId), 'argumentId 必须对应提纲');
    assert.ok(needIds.has(s.needId), 'needId 必须对应提纲');
    assert.equal(s.queries.length, 4, '每条建议 4 个检索词');
    const kinds = s.queries.map(q => q.kind).sort();
    assert.deepEqual(kinds, ['counter', 'support', 'support', 'verify'], 'support×2 / counter×1 / verify×1');
    assert.ok(s.counterSearch && s.verificationTips);
    assert.match(s.verificationTips, /一手来源|口径/);
    assert.ok(s.sourcePriority.length >= 2);
    for (const q of s.queries) {
      queryCount++;
      assert.ok(q.query.length >= 8 && q.query.length <= 120);
      assert.match(q.query, /20\d\d|官方|权威|学术|调研|报告|数据/, 'query 应具体（含年份/机构/指标词）');
      assert.ok(q.purpose);
    }
  }
  assert.equal(queryCount, 24, '6 条建议 × 4 检索词（正查 2、反查 1、口径核实 1）');
  assert.ok(evNormalized.suggestions.every(s => s.status === 'suggested' && s.materialIds.length === 0));

  // 现有分支不回归：资料研究员 / 发言 / 搜索
  const researchChunks = devMock.mockChat({
    messages: [
      { role: 'system', content: '你是辩论资料研究员。' },
      { role: 'user', content: '辩题："人工智能利大于弊"。请开始搜索并整理材料。' },
    ],
  });
  const researchParsed = JSON.parse(researchChunks.map(c => c.choices[0].delta.content).join(''));
  assert.equal(researchParsed.materials.length, 3);
  assert.equal(researchParsed.materials[0].title, '行业报告要点');

  const speechChunks = devMock.mockChat({
    messages: [
      { role: 'system', content: '你是辩手。' },
      { role: 'user', content: '辩题："人工智能利大于弊"' },
    ],
  });
  const speechText = speechChunks.map(c => c.choices[0].delta.content).join('');
  assert.match(speechText, /演示发言/);
  assert.match(speechText, /\[S99\]/);

  const search = devMock.mockSearch({ query: '就业数据' });
  assert.equal(search.data.webPages.value.length, 3);
  assert.match(search.data.webPages.value[0].name, /就业数据/);
});

// =========================================================================
// 9.5 终端工作台新增的服务能力（listAllRooms / linkMaterialSuggestion）
// =========================================================================

test('listAllRooms：不按成员过滤，列出本机全部房间（含非成员房间；按更新时间倒序）', () => {
  const svc = prep.createPrepService({ dataFile: null });
  const r1 = svc.createRoom({ topic: '排序一', memberId: 'm_a', memberName: '甲' });
  const r2 = svc.createRoom({ topic: '排序二', memberId: 'm_b', memberName: '乙' });
  // 'm_c' 不属于任何房间：listRooms 为空，listAllRooms 仍返回 2 个
  assert.equal(svc.listRooms('m_c').length, 0);
  // 更新 r1（改名），使 r1 的 updatedAt 晚于 r2 → 列表按更新时间倒序时 r1 在前
  svc.patchRoom(r1.id, { memberId: 'm_a', patch: { name: '排序一（更新）' } });
  const all = svc.listAllRooms();
  assert.equal(all.length, 2);
  assert.deepEqual(all.map(x => x.id).sort(), [r1.id, r2.id].sort());
  assert.equal(all[0].id, r1.id);
  // 摘要字段（不含资料正文/dossier，避免终端列表过重）
  assert.ok(all[0].topic && all[0].code && all[0].id);
  assert.equal(all[0].materials, undefined);
  assert.equal(all[0].dossier, undefined);
});

test('linkMaterialSuggestion：把已有资料挂到检索建议（置 searched、合并 materialIds、补关联，不新建/不重复）', async () => {
  const svc = prep.createPrepService({ dataFile: null });
  const room = svc.createRoom({ topic: '人工智能利大于弊', memberId: 'm_l', memberName: '甲' });
  // 用假模型（dev-mock 的备赛分支）生成提纲与检索建议，得到真实的 suggestion/need/argument ID
  const modelConfig = { baseURL: 'http://fake.local/v1', model: 'fake-model', apiKey: 'sk-test-secret-456' };
  installFakeModel([
    params => devMock.mockChat(params),
    params => devMock.mockChat(params),
  ]);
  await svc.generateOutline(room.id, { memberId: 'm_l', modelConfig });
  await svc.generateEvidenceSuggestions(room.id, { memberId: 'm_l', modelConfig });

  const before = svc.getRoom(room.id);
  const sug = before.dossier.evidenceSuggestions[0];
  assert.ok(sug && sug.id, '应生成检索建议');
  assert.equal(sug.status, 'suggested');
  assert.equal(sug.materialIds.length, 0);
  assert.equal(before.materials.length, 0);
  const argId = sug.argumentId;
  const needId = sug.needId;

  const added = svc.addMaterial(room.id, {
    memberId: 'm_l',
    material: { title: '资料一', content: '内容', url: 'https://example.org/a', type: '统计数据' },
  });
  const mid = added.material.id;
  assert.equal(svc.getRoom(room.id).materials.length, 1);
  assert.equal(added.material.argumentId, null, '手动添加未指定关联');

  const linked = svc.linkMaterialSuggestion(room.id, mid, { memberId: 'm_l', suggestionId: sug.id });
  assert.equal(linked.suggestion.status, 'searched');
  assert.deepEqual(linked.suggestion.materialIds, [mid]);
  assert.equal(linked.material.suggestionId, sug.id);
  assert.equal(linked.material.argumentId, argId, '从建议补论点关联');
  assert.equal(linked.material.needId, needId, '从建议补需求关联');
  // 幂等：重复关联不新增资料、不重复 materialIds
  const again = svc.linkMaterialSuggestion(room.id, mid, { memberId: 'm_l', suggestionId: sug.id });
  assert.equal(again.room.materials.length, 1);
  assert.deepEqual(again.suggestion.materialIds, [mid]);
  // 统计：已检索建议数与需求覆盖
  assert.equal(again.room.stats.searchedSuggestionCount, 1);
  assert.equal(again.room.stats.coveredNeedCount, 1);
  // 不存在的建议 / 非成员 / 不存在的资料 / 缺少 suggestionId
  assert.throws(() => svc.linkMaterialSuggestion(room.id, mid, { memberId: 'm_l', suggestionId: 'sug_nope' }), /证据检索建议不存在/);
  assert.throws(() => svc.linkMaterialSuggestion(room.id, 'mat_nope', { memberId: 'm_l', suggestionId: sug.id }), /资料不存在/);
  assert.throws(() => svc.linkMaterialSuggestion(room.id, mid, { memberId: 'stranger', suggestionId: sug.id }), /不是该备赛房间的成员/);
  assert.throws(() => svc.linkMaterialSuggestion(room.id, mid, { memberId: 'm_l' }), /缺少 suggestionId/);
});

// =========================================================================
// 10. 解耦红线
// =========================================================================

test('解耦红线：prep 模块不依赖 debateEngine / realtime / analysisService / routes/debate', () => {
  const prepDir = path.join(__dirname, '../src/prep');
  const files = [
    ...fs.readdirSync(prepDir).filter(f => f.endsWith('.js')).map(f => path.join(prepDir, f)),
    path.join(__dirname, '../src/routes/prep.js'),
  ];
  assert.ok(files.length >= 5);
  const forbidden = /require\(\s*['"][^'"]*(debateEngine|realtime|analysisService|routes\/debate|rag\/|agent\/runAgent)[^'"]*['"]\s*\)/;
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(!forbidden.test(src), `${path.basename(file)} 不应依赖禁用的竞技场/分析模块`);
  }
  // prep 内没有 require('openai') 直接依赖，模型调用统一走 services/aiService
  for (const file of files) {
    assert.ok(!/require\(\s*['"]openai['"]\s*\)/.test(fs.readFileSync(file, 'utf8')), `${path.basename(file)} 不应直接 require openai`);
  }
});
