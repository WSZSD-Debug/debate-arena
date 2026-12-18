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

/** 假模型用的标准提纲 JSON（不带 id，用于测试自动补全/保留旧 id） */
function fakeOutline(overrides = {}) {
  return {
    definitions: [{ term: '效率', definition: '投入产出比', note: '避免只看短期' }],
    criterion: { main: '社会总福利', alternatives: ['个人权利'] },
    battlefields: [{ name: '长期 vs 短期', note: '对方强调短期成本', advantage: 'ours' }],
    arguments: [
      {
        title: '自动化提升就业效率',
        claim: '自动化降低重复劳动成本，提升就业效率并创造新岗位',
        mechanism: '因为自动化接管重复劳动，所以单位时间产出上升',
        evidenceNeeds: [{ description: '近三年官方就业效率统计数据', type: '统计数据' }],
        priority: 'core',
      },
      {
        title: '扩大优质教育覆盖',
        claim: '优质教育资源向欠发达地区覆盖，促进教育公平',
        mechanism: '因为在线资源边际成本低，所以覆盖范围扩大',
        evidenceNeeds: [{ description: '权威机构关于教育资源覆盖的调研', type: '学术研究' }],
        priority: 'support',
      },
    ],
    opposingArguments: [
      { title: '人工智能导致大规模失业', evidence: '行业裁员报道与岗位替代研究', response: '承认短期替代，但长期创造新岗位', priority: 'must' },
      { title: '人工智能加剧教育不平等', evidence: '数字鸿沟调研', response: '制度配套与普惠措施', priority: 'should' },
    ],
    crossExamination: [
      { question: '对方如何衡量短期成本与长期收益？', expectedAnswer: '看长期', followUp: '按长期标准，我方收益是否更可持续？' },
      { question: '风险来自技术本身还是制度缺位？', expectedAnswer: '制度缺位', followUp: '那是否应该补制度而不是否定收益？' },
      { question: '对方数据口径是什么？', expectedAnswer: '局部数据', followUp: '换成全国口径是否还成立？' },
    ],
    ...overrides,
  };
}

/** 假模型用的证据检索建议：按当前提纲的论点/需求 ID 动态生成 */
function fakeSuggestions(room, extra = []) {
  const suggestions = room.dossier.arguments.flatMap(arg => arg.evidenceNeeds.map(need => ({
    argumentId: arg.id,
    needId: need.id,
    queries: [
      { query: `${need.description} 2025 官方统计`, purpose: `证明「${need.description}」` },
      { query: `${arg.title} 学术研究 2024-2025`, purpose: '补充学理依据' },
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
  for (const key of ['definitions', 'battlefields', 'arguments', 'opposingArguments', 'crossExamination', 'evidenceSuggestions']) {
    assert.ok(Array.isArray(room.dossier[key]), key);
  }
  assert.equal(room.dossier.criterion, null);
  assert.equal(room.dossier.generatedAt, null);
  assert.equal(room.dossier.outlineVersion, 0);
  assert.equal(room.dossier.suggestionsGeneratedAt, null);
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

  // 空房间：setup 65 → 0.15*65 = 9.75 → round 10
  assert.equal(guide.readiness, 10);
  assert.equal(guide.level, '起步');
  assert.deepEqual(guide.dimensions.map(d => d.key), ['setup', 'framework', 'research', 'clash']);
  assert.deepEqual(guide.dimensions.map(d => d.weight), [0.15, 0.30, 0.30, 0.25]);
  assert.equal(guide.dimensions[0].score, 65);
  assert.equal(guide.dimensions[1].score, 0);
  assert.equal(guide.dimensions[2].score, 0);
  assert.equal(guide.dimensions[3].score, 0);
  for (const d of guide.dimensions) assert.ok(d.label && d.hint);

  // steps：7 个步骤，含固定 id 与 action.tab
  assert.deepEqual(guide.steps.map(s => s.id), ['setup', 'outline', 'suggestions', 'research', 'clash', 'share', 'validate']);
  const tabs = ['guide', 'outline', 'evidence', 'materials', 'validation'];
  for (const s of guide.steps) {
    assert.ok(['done', 'doing', 'todo'].includes(s.status));
    assert.ok(tabs.includes(s.action.tab), s.action.tab);
    assert.ok(s.action.label && s.title && s.description);
  }
  assert.equal(guide.steps.find(s => s.id === 'outline').status, 'todo');
  assert.equal(guide.steps.find(s => s.id === 'setup').status, 'doing');

  // nextActions 1–4 条，优先级递增，首条为生成提纲
  assert.ok(guide.nextActions.length >= 1 && guide.nextActions.length <= 4);
  assert.deepEqual(guide.nextActions.map(a => a.priority), guide.nextActions.map((_, i) => i + 1));
  assert.equal(guide.nextActions[0].id, 'generate-outline');
  assert.equal(guide.nextActions[0].tab, 'outline');

  // questions 2–5 个，针对缺失项
  assert.ok(guide.questions.length >= 2 && guide.questions.length <= 5);
  assert.ok(guide.questions.some(q => q.id === 'q-criterion'));
  assert.ok(guide.questions.some(q => q.id === 'q-opposing'));
  for (const q of guide.questions) assert.ok(q.question && q.why && q.placeholder);

  // researchPlan：至少 4 个 phase，含任务/来源优先级/tips；来源优先级体现官方统计优先
  assert.ok(guide.researchPlan.length >= 4);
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

  // auto + 政策类关键词 → 推断政策辩，researchPlan 切换为需根解损
  const policyAuto = await createRoom(base, { topic: '政府是否应当全面禁止短视频', memberId: 'm_pauto' });
  r = await api(base, 'GET', `/rooms/${policyAuto.id}/guide`);
  guide = r.data.guide;
  assert.equal(guide.meta.debateType, 'policy');
  assert.equal(guide.meta.inferredDebateType, true);
  const policyPlanText = JSON.stringify(guide.researchPlan);
  assert.match(policyPlanText, /需根解损/);
  assert.match(policyPlanText, /根属性/);
  assert.match(policyPlanText, /自动推断/);
  assert.ok(guide.researchPlan.some(p => p.sourcePriority.includes('政策法规')));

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

  // 提纲：2 个论点（各有机制）、2 条证据需求；2 个预判（都有回应）、3 个质询
  await patchDossier(base, room.id, {
    definitions: [{ term: '效率', definition: '投入产出比' }],
    criterion: { main: '社会总福利', alternatives: ['个人权利'] },
    battlefields: [{ name: '长期 vs 短期', advantage: 'ours' }],
    arguments: [
      {
        id: 'arg_1', title: '自动化提升就业效率', claim: '自动化提升就业效率', mechanism: '因为自动化接管重复劳动，所以效率上升',
        evidenceNeeds: [
          { id: 'need_1', description: '近三年官方就业效率统计数据', type: '统计数据' },
          { id: 'need_2', description: '权威机构岗位结构年度报告', type: '统计数据' },
        ],
        priority: 'core',
      },
      {
        id: 'arg_2', title: '扩大优质教育覆盖', claim: '优质教育资源向欠发达地区覆盖', mechanism: '因为在线资源边际成本低，所以覆盖扩大',
        evidenceNeeds: [], priority: 'support',
      },
    ],
    opposingArguments: [
      { id: 'opp_1', title: '人工智能导致大规模失业', evidence: '裁员报道', response: '长期创造新岗位', priority: 'must' },
      { id: 'opp_2', title: '人工智能加剧教育不平等', evidence: '数字鸿沟调研', response: '制度配套与普惠措施', priority: 'should' },
    ],
    crossExamination: [
      { id: 'cx_1', question: '对方如何衡量短期与长期？', expectedAnswer: '看长期', followUp: '按长期标准谁更优？' },
      { id: 'cx_2', question: '风险来自技术还是制度？', expectedAnswer: '制度缺位', followUp: '是否应补制度？' },
      { id: 'cx_3', question: '对方数据口径是什么？', expectedAnswer: '局部数据', followUp: '全国口径是否成立？' },
    ],
  });

  // 3 条材料：2 条已核实、1 条未核实；仅 need_1 被覆盖（need_2 未覆盖）
  await addMaterial(base, room.id, { title: '国家统计局数据', content: '统计摘要', url: 'https://stats.gov.cn/g1', verified: true, argumentId: 'arg_1', needId: 'need_1' });
  await addMaterial(base, room.id, { title: '机构报告', content: '报告摘要', url: 'https://caict.ac.cn/g2', verified: false, argumentId: 'arg_1' });
  await addMaterial(base, room.id, { title: '教育调研', content: '调研摘要', url: 'https://moe.gov.cn/g3', verified: true, argumentId: 'arg_2' });

  let r = await api(base, 'GET', `/rooms/${room.id}/guide`);
  let guide = r.data.guide;
  // setup=100（成员≥2、类型明确）；framework=100；clash=100；
  // research = 材料 3 条→25 + 已核实 2/3×15=10 + 覆盖 1/2×30=15 + 已检索 0 = 50
  // readiness = 0.15*100 + 0.30*100 + 0.30*50 + 0.25*100 = 85 → 可上场
  assert.equal(guide.dimensions[0].score, 100);
  assert.equal(guide.dimensions[1].score, 100);
  assert.equal(guide.dimensions[2].score, 50);
  assert.equal(guide.dimensions[3].score, 100);
  assert.equal(guide.readiness, 85);
  assert.equal(guide.level, '可上场');
  assert.match(guide.dimensions[2].hint, /1 条资料未核实/);
  assert.match(guide.dimensions[2].hint, /1 项证据需求未覆盖/);

  // steps 状态
  const stepStatus = Object.fromEntries(guide.steps.map(s => [s.id, s.status]));
  assert.equal(stepStatus.setup, 'done');
  assert.equal(stepStatus.outline, 'done');
  assert.equal(stepStatus.suggestions, 'doing');
  assert.equal(stepStatus.research, 'doing');
  assert.equal(stepStatus.clash, 'done');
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
  // research = 25 + 3/4×15 (11.25) + 30 + 0 = 66.25 → readiness = 15+30+19.875+25 = 89.875 → 90
  assert.equal(guide.dimensions[2].score, 66.3);
  assert.equal(guide.readiness, 90);
  assert.ok(!guide.nextActions.some(a => a.id === 'cover-needs'));
});

// =========================================================================
// 3. outline / evidence-suggestions（假模型）
// =========================================================================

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
  assert.equal(requests[0].max_tokens, 3600);
  assert.equal(requests[0].messages[0].role, 'system');
  assert.match(requests[0].messages[0].content, /备赛提纲/);
  assert.match(requests[0].messages[0].content, /严禁编造|禁止编造/);
  assert.match(requests[0].messages[1].content, /【辩题】"人工智能利大于弊"/);
  assert.match(requests[0].messages[1].content, /价值辨|价值辩/);
  assert.match(requests[0].messages[1].content, /已有共享资料/);
  // 模型 Key 只透传给 client（modelConfig），不会写进提示词
  assert.ok(!JSON.stringify(requests[0].messages).includes('sk-test-secret-123'));

  assert.ok(d.generatedAt);
  assert.equal(d.outlineVersion, 1);
  assert.ok(d.criterion && d.criterion.main === '社会总福利');
  assert.deepEqual(d.criterion.alternatives, ['个人权利']);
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
  assert.equal(d.opposingArguments.length, 2);
  assert.equal(d.opposingArguments[0].priority, 'must');
  assert.equal(d.crossExamination.length, 3);
  assert.match(d.crossExamination[0].id, /^cx_/);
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

  r = await api(base, 'GET', `/rooms/${room.id}`);
  let roomAfter = r.data.room;
  assert.equal(roomAfter.dossier.outlineVersion, 1, '失败不增加版本号');
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.id), oldArgIds);
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.evidenceNeeds[0].id), oldNeedIds);
  assert.equal(roomAfter.dossier.generatedAt, oldGeneratedAt);

  // 重新生成成功：模型仍不返回 id → 按标题/描述复用旧 ID，版本号 +1
  installFakeModel([() => textChunks(JSON.stringify(fakeOutline()))]);
  r = await api(base, 'POST', `/rooms/${room.id}/outline`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200);
  roomAfter = r.data.room;
  assert.equal(roomAfter.dossier.outlineVersion, 2);
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.id), oldArgIds, '同标题论点复用旧 ID');
  assert.deepEqual(roomAfter.dossier.arguments.map(a => a.evidenceNeeds[0].id), oldNeedIds, '同描述证据需求复用旧 ID');
  assert.notEqual(roomAfter.dossier.generatedAt, oldGeneratedAt);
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
  const payload = {
    suggestions: [
      {
        argumentId: a1.id, needId: n1,
        queries: [{ query: '就业效率 2025 官方统计', purpose: '证明效率提升' }, { query: '自动化 就业 学术研究', purpose: '学理支撑' }],
        sourcePriority: ['官方统计', '权威机构报告'], counterSearch: '找裁员反例', verificationTips: '核对统计口径',
      },
      { argumentId: a2.id, needId: n2, queries: [{ query: '教育资源覆盖 2024 调研', purpose: '证明覆盖扩大' }], sourcePriority: [] },
      { argumentId: 'arg_not_exist', needId: 'need_x', queries: [{ query: '无效论点', purpose: '' }] },
      { argumentId: a2.id, needId: n2, queries: [{ query: '重复条目', purpose: '' }] },
      { argumentId: a1.id, needId: 'need_bogus', queries: [{ query: '补充检索词', purpose: '补充证据' }] },
      { argumentId: a2.id, needId: n2, queries: [{ query: '   ', purpose: '空 query' }] },
    ],
  };
  const requests = installFakeModel([() => textChunks(JSON.stringify(payload))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let room1 = r.data.room;
  const sugs = room1.dossier.evidenceSuggestions;

  // 提示词：含系统特征、完整论点/需求 ID 与辩题
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[0].content, /证据检索建议/);
  assert.match(requests[0].messages[1].content, /【辩题】"人工智能利大于弊"/);
  assert.ok(requests[0].messages[1].content.includes(`argumentId: ${a1.id}`));
  assert.ok(requests[0].messages[1].content.includes(`needId: ${n1}`));
  assert.ok(requests[0].messages[1].content.includes(`needId: ${n2}`));
  assert.match(requests[0].messages[1].content, /反面检索/);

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
    assert.ok(Array.isArray(s.queries) && s.queries.length >= 1 && s.queries.length <= 5);
    assert.ok(s.sourcePriority.length >= 2);
  }
  assert.equal(sugs[0].argumentId, a1.id);
  assert.equal(sugs[0].needId, n1);
  assert.equal(sugs[0].argumentTitle, a1.title);
  assert.equal(sugs[0].queries.length, 2);
  assert.equal(sugs[0].counterSearch, '找裁员反例');
  assert.equal(sugs[1].argumentId, a2.id);
  assert.equal(sugs[1].needId, n2);
  assert.deepEqual(sugs[1].sourcePriority, ['官方统计', '权威机构报告', '学术论文', '主流媒体'], '缺省来源优先级');
  assert.equal(sugs[2].argumentId, a1.id);
  assert.equal(sugs[2].needId, null, '无效 needId 降级为 null');
  assert.match(sugs[2].needDescription, /与论点「/);
  assert.equal(sugs[2].queries[0].query, '补充检索词');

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

  // 重新生成：同 (argumentId, needId) 复用旧 ID；且 key 顺序不变
  installFakeModel([() => textChunks(JSON.stringify(payload))]);
  r = await api(base, 'POST', `/rooms/${room.id}/evidence-suggestions`, { memberId: 'm_owner', modelConfig });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.room.dossier.evidenceSuggestions.map(s => s.id), oldIds);
});

test('规范化边界：数组/字符串上限、重复 ID、空输出', () => {
  const room = prep.emptyRoom();
  room.id = 'prep_unit';
  room.topic = '测试辩题';
  room.members = [{ id: 'm1', name: 'A', role: 'owner', joinedAt: new Date().toISOString() }];

  // outline 上限与重复 ID
  const longArgs = Array.from({ length: 14 }, (_, i) => ({
    id: 'arg_dup',
    title: `${'论'.repeat(300)}${i}`,
    claim: 'c'.repeat(1000),
    mechanism: 'm'.repeat(2000),
    evidenceNeeds: Array.from({ length: 10 }, (_, j) => ({ id: 'need_dup', description: `${'需'.repeat(400)}${j}`, type: '统计数据' })),
    priority: 'core',
  }));
  const parsed = {
    definitions: Array.from({ length: 12 }, (_, i) => ({ term: `t${i}`, definition: 'd'.repeat(700) })),
    criterion: { main: 'x'.repeat(500), alternatives: Array.from({ length: 10 }, (_, i) => `a${i}`) },
    battlefields: Array.from({ length: 15 }, (_, i) => ({ name: `b${i}`, note: 'n'.repeat(500), advantage: 'bad' })),
    arguments: longArgs,
    opposingArguments: Array.from({ length: 15 }, (_, i) => ({ title: `o${i}`, evidence: 'e'.repeat(900), response: 'r'.repeat(1500), priority: 'bad' })),
    crossExamination: Array.from({ length: 25 }, (_, i) => ({ question: `q${i}`, expectedAnswer: 'e'.repeat(900), followUp: 'f'.repeat(900) })),
  };
  const out = prep.normalizeOutlineOutput(parsed, room);
  assert.equal(out.arguments.length, 12);
  assert.equal(out.arguments[0].title.length, 120);
  assert.equal(out.arguments[0].claim.length, 600);
  assert.equal(out.arguments[0].mechanism.length, 1000);
  assert.equal(out.arguments[0].evidenceNeeds.length, 8);
  assert.equal(out.arguments[0].evidenceNeeds[0].description.length, 300);
  assert.equal(out.definitions.length, 8);
  assert.equal(out.definitions[0].definition.length, 500);
  assert.equal(out.criterion.main.length, 300);
  assert.equal(out.criterion.alternatives.length, 6);
  assert.equal(out.battlefields.length, 10);
  assert.equal(out.battlefields[0].advantage, undefined, '非法 advantage 丢弃');
  assert.equal(out.opposingArguments.length, 12);
  assert.equal(out.opposingArguments[0].priority, 'should');
  assert.equal(out.crossExamination.length, 20);
  // 重复 ID：第一个保留 arg_dup，其余自动生成且唯一
  const ids = out.arguments.map(a => a.id);
  assert.equal(ids[0], 'arg_dup');
  assert.equal(new Set(ids).size, ids.length);
  const needIds = out.arguments.flatMap(a => a.evidenceNeeds.map(n => n.id));
  assert.equal(new Set(needIds).size, needIds.length, 'need id 全局唯一');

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
      queries: Array.from({ length: 8 }, (_, i) => ({ query: `${String(i).padStart(2, '0')}${'q'.repeat(200)}`, purpose: 'p'.repeat(200) })),
      sourcePriority: Array.from({ length: 10 }, (_, i) => `来源${i}`.repeat(20)),
      counterSearch: 'c'.repeat(600),
      verificationTips: 'v'.repeat(600),
    }],
  }, withArgs);
  assert.equal(ev.suggestions.length, 1);
  assert.equal(ev.suggestions[0].queries.length, 5);
  assert.equal(ev.suggestions[0].queries[0].query.length, 120);
  assert.equal(ev.suggestions[0].queries[0].purpose.length, 120);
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
  assert.deepEqual(d.criterion, { main: '社会总福利', alternatives: ['个人权利'] });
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

  // 校验：非数组 400
  for (const patch of [{ definitions: 'x' }, { criterion: 'x' }, { arguments: {} }, { opposingArguments: 'x' }, { crossExamination: {} }]) {
    r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner', patch });
    assert.equal(r.status, 400, JSON.stringify(patch));
  }
  // criterion: null 清空
  r = await api(base, 'PATCH', `/rooms/${room.id}/dossier`, { memberId: 'm_owner', patch: { criterion: null } });
  assert.equal(r.status, 200);
  assert.equal(r.data.room.dossier.criterion, null);
});

/**
 * 固定数据的验证场景（供 validation 与 export 测试复用思路；每个测试独立建房间）。
 * 设计口径见各断言注释：
 * - setup=100, framework=100, clash=100；research=25+11.25+30=66.25 → readiness=90；
 * - 4 条共享资料（3 已核实）：M1/M2/M3 分别覆盖 need_1/need_2/need_3，M4 未关联；
 * - 3 个论点：arg_1、arg_2 在发言中被覆盖，arg_3 未覆盖 → argumentCoverage=2/3；
 * - 3 个预判：opp_1、opp_2 被对方发言命中，opp_3 未命中 → opponentHitRate=2/3；
 * - 6 条有效引用（S1/S2/S8/S3/S10/S4）+ 1 条无效引用（S99）；
 *   可追溯 4 条（S1→M1、S2→M2（经 library 补全）、S3→M3、S4→M4）→ prepCitationShare=4/6；
 *   citationValidity=6/7；S8/S10 为不可追溯来源（去重 2 条）。
 */
const FIXED_DOSSIER = {
  criterion: { main: '社会总福利', alternatives: ['个人权利'] },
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
    {
      id: 'arg_3', title: '推动产业转型升级', claim: '技术进步带动产业结构调整与升级',
      mechanism: '因为新技术扩散，所以产业向高附加值环节迁移',
      evidenceNeeds: [], priority: 'reserve',
    },
  ],
  opposingArguments: [
    { id: 'opp_1', title: '人工智能导致大规模失业', evidence: '行业裁员报道与岗位替代研究', response: '承认短期替代，但长期创造新岗位', priority: 'must' },
    { id: 'opp_2', title: '人工智能加剧教育不平等', evidence: '数字鸿沟调研与资源分配不均', response: '制度配套与普惠措施', priority: 'should' },
    { id: 'opp_3', title: '隐私泄露风险被低估', evidence: '数据安全事件与监管空白研究', response: '承认风险，以制度回应与试点经验说明可控', priority: 'should' },
  ],
  crossExamination: [
    { id: 'cx_1', question: '对方如何衡量短期成本与长期收益？', expectedAnswer: '看长期', followUp: '按长期标准，我方收益是否更可持续？' },
    { id: 'cx_2', question: '风险来自技术本身还是制度缺位？', expectedAnswer: '制度缺位', followUp: '那是否应该补制度而不是否定收益？' },
    { id: 'cx_3', question: '对方数据口径是什么？', expectedAnswer: '局部数据', followUp: '换成全国口径是否还成立？' },
  ],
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
  assert.equal(report.metrics.readiness, 90);
  assert.equal(report.metrics.evidenceCoverage, 1);
  assert.equal(report.metrics.searchedSuggestionRate, 0);
  assert.equal(report.metrics.prepCitationShare, 0.667, '4/6');
  assert.equal(report.metrics.citationValidity, 0.857, '6/7');
  assert.equal(report.metrics.argumentCoverage, 0.667, '2/3');
  assert.equal(report.metrics.opponentHitRate, 0.667, '2/3');
  // composite = 100 × (0.2×0.90 + 0.15×1 + 0.10×0 + 0.20×(4/6) + 0.15×(6/7) + 0.10×(2/3) + 0.10×(2/3))
  //           = 72.5238… → 72.5
  assert.equal(report.metrics.composite, 72.5);

  // ---- counts ----
  assert.deepEqual(report.counts, {
    speeches: 4,
    arguments: 3,
    argumentsMatched: 2,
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
  assert.equal(argBreak.arg_1.evidenceCited, true, 'arg_1 关联材料 M1/M2 被引用');
  assert.equal(argBreak.arg_1.linkedMaterialCount, 2);
  assert.equal(argBreak.arg_1.matchedRound, 1);
  assert.equal(argBreak.arg_1.matchedBy, 'citation');
  assert.equal(argBreak.arg_2.matchedInDebate, true);
  assert.equal(argBreak.arg_2.evidenceCited, false, 'arg_2 关联材料 M3 未被引用（S4 命中的是未关联的 M4）');
  assert.equal(argBreak.arg_2.linkedMaterialCount, 1);
  assert.equal(argBreak.arg_2.matchedRound, 3);
  assert.equal(argBreak.arg_2.matchedBy, 'title-fragment', '命中 title 连续 4 字「优质教育」');
  assert.equal(argBreak.arg_3.matchedInDebate, false);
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
    prepCitationShare: 0.20, citationValidity: 0.15, argumentCoverage: 0.10, opponentHitRate: 0.10,
  });
  assert.deepEqual(report.breakdown.dimensions.map(d => d.key), [
    'readiness', 'evidenceCoverage', 'searchedSuggestionRate', 'prepCitationShare',
    'citationValidity', 'argumentCoverage', 'opponentHitRate',
  ]);
  const dims = Object.fromEntries(report.breakdown.dimensions.map(d => [d.key, d]));
  assert.equal(dims.readiness.score, 90);
  assert.equal(dims.readiness.weight, 0.2);
  assert.equal(dims.evidenceCoverage.score, 100);
  assert.equal(dims.searchedSuggestionRate.score, 0);
  assert.equal(dims.prepCitationShare.score, 66.7);
  assert.equal(dims.citationValidity.score, 85.7);
  assert.equal(dims.argumentCoverage.score, 66.7);
  assert.equal(dims.opponentHitRate.score, 66.7);

  // ---- notes / suggestions / 报告元信息 ----
  assert.match(report.id, /^vr_/);
  assert.equal(report.debateId, 'debate_fixed_1');
  assert.equal(report.topic, '人工智能利大于弊');
  assert.ok(report.createdAt);
  assert.ok(Array.isArray(report.notes) && report.notes.length >= 7);
  assert.ok(report.notes.some(n => /composite/.test(n) && /权重/.test(n)));
  assert.ok(report.notes.some(n => /可追溯/.test(n)));
  assert.ok(report.notes.some(n => /无效引用/.test(n)));
  assert.ok(Array.isArray(report.suggestions) && report.suggestions.length >= 1 && report.suggestions.length <= 3);
  assert.ok(report.suggestions.some(s => s.includes('引用规范')), report.suggestions.join(' | '));
  assert.ok(report.suggestions.some(s => s.includes('论点执行')), report.suggestions.join(' | '));
  assert.ok(report.suggestions.some(s => s.includes('备赛衔接')), report.suggestions.join(' | '));

  // 报告追加到房间
  assert.equal(r.data.room.validationReports.length, 1);
  assert.equal(r.data.room.validationReports[0].id, report.id);
  assert.equal(r.data.room.validationReports[0].metrics.composite, 72.5);
  r = await api(base, 'GET', `/rooms/${room.id}`);
  assert.equal(r.data.room.validationReports.length, 1);

  // ---- 缺 debate / 空 history：不崩溃，指标按空口径 ----
  r = await api(base, 'POST', `/rooms/${room.id}/validation`, { memberId: 'm_owner' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const emptyReport = r.data.report;
  assert.equal(emptyReport.counts.speeches, 0);
  assert.equal(emptyReport.metrics.argumentCoverage, 0);
  assert.equal(emptyReport.metrics.citationValidity, 0);
  assert.equal(emptyReport.metrics.prepCitationShare, 0);
  assert.equal(emptyReport.metrics.opponentHitRate, 0);
  assert.equal(emptyReport.metrics.evidenceCoverage, 1, '证据需求全部覆盖');
  assert.equal(emptyReport.metrics.readiness, 90);
  // composite = 100 × (0.2×0.9 + 0.15×1) = 33.0
  assert.equal(emptyReport.metrics.composite, 33);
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
  assert.equal(report.metrics.opponentHitRate, 1, '预判论点只在正方（对方）发言中命中');
  assert.equal(report.metrics.citationValidity, 0.5, '1 有效 + 1 无效');
  assert.equal(report.metrics.prepCitationShare, 1);
  assert.equal(report.metrics.searchedSuggestionRate, 0, '无检索建议记 0');
  // readiness：setup 65、framework 65、research 60、clash 80 → 0.15*65+0.30*65+0.30*60+0.25*80 = 67.25 → 67
  assert.equal(report.metrics.readiness, 67);
  // composite = 100 × (0.2×0.67 + 0.15×1 + 0.10×0 + 0.20×1 + 0.15×0.5 + 0.10×1 + 0.10×1) = 75.9
  assert.equal(report.metrics.composite, 75.9);
  assert.equal(report.breakdown.arguments[0].matchedInDebate, true);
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
  assert.match(markdown, /### 3\. 战场/);
  assert.match(markdown, /长期 vs 短期/);
  assert.match(markdown, /## 二、论点提纲/);
  assert.match(markdown, /自动化提升就业效率/);
  assert.match(markdown, /扩大优质教育覆盖/);
  assert.match(markdown, /\*\*机制\*\*：因为自动化接管重复劳动/);
  assert.match(markdown, /\[x\] 近三年官方就业效率统计数据（统计数据） — 已覆盖：国家统计局/);
  assert.match(markdown, /\[ \] 权威机构岗位结构年度报告（统计数据） — 未覆盖/);
  assert.match(markdown, /\[ \] 权威机构教育资源覆盖调研（学术研究） — 未覆盖/);
  assert.match(markdown, /预判对方论点与回应/);
  assert.match(markdown, /人工智能导致大规模失业/);
  assert.match(markdown, /我方回应：承认短期替代/);
  assert.match(markdown, /质询问题/);
  assert.match(markdown, /对方如何衡量短期成本与长期收益？/);
  assert.match(markdown, /预期回答：看长期/);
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

  // 未知房间 404
  r = await api(base, 'GET', '/rooms/prep_nope/export');
  assert.equal(r.status, 404);
});

// =========================================================================
// 8. 持久化 / 容错 / 内存模式
// =========================================================================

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
    for (const n of a.evidenceNeeds) assert.ok(n.description && n.type);
  }
  assert.ok(outlineParsed.opposingArguments.length >= 2);
  assert.ok(outlineParsed.crossExamination.length >= 3);
  assert.ok(outlineParsed.criterion.main);
  const normalizedOutline = prep.normalizeOutlineOutput(outlineParsed, room);
  assert.equal(normalizedOutline.arguments.length, 3);
  const totalNeeds = normalizedOutline.arguments.reduce((n, a) => n + a.evidenceNeeds.length, 0);
  assert.equal(totalNeeds, 6);
  assert.ok(normalizedOutline.arguments.every(a => /^arg_/.test(a.id)));
  assert.ok(normalizedOutline.arguments.every(a => a.evidenceNeeds.every(n => /^need_/.test(n.id))));

  // 证据检索建议：用 mock 提纲生成 prompt（含 6 个 needId），mock 应返回 6 条对应建议
  const roomAfterOutline = {
    ...room,
    dossier: { ...room.dossier, ...normalizedOutline },
  };
  const evMsgs = prep.buildEvidenceMessages(roomAfterOutline);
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
    assert.ok(s.queries.length >= 1);
    assert.ok(s.counterSearch && s.verificationTips);
    assert.ok(s.sourcePriority.length >= 2);
    for (const q of s.queries) {
      queryCount++;
      assert.ok(q.query.length >= 8 && q.query.length <= 120);
      assert.match(q.query, /20\d\d|官方|权威|学术|调研|报告|数据/, 'query 应具体（含年份/机构/指标词）');
      assert.ok(q.purpose);
    }
  }
  assert.ok(queryCount >= 6 && queryCount <= 12, `检索词数量应丰富（实际 ${queryCount}）`);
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
