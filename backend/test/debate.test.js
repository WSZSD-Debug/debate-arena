const test = require('node:test');
const assert = require('node:assert/strict');
const { DebateEngine } = require('../src/services/debateEngine');
const { searchMaterials } = require('../src/services/analysisService');
const { createApp } = require('../src/index');
const { textChunks, toolCallChunks, installFakeModel, fakeSearchProvider } = require('./helpers');

const rounds = [
  { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 200 },
  { position: 'negative_1', styleId: 'generic_pro', timeLimit: 200 },
];

test('一轮发言：辩手联网搜索 → 引用来源 → 校验出编造的编号', async () => {
  const search = fakeSearchProvider({ '*': [{ title: '就业报告', url: 'https://r.com', snippet: 'AI 带来新岗位' }] });
  const engine = new DebateEngine({ searchProvider: search });
  engine.createDebate('d1', { topic: 'AI 利大于弊', rounds });

  const requests = installFakeModel([
    () => toolCallChunks([{ name: 'web_search', args: { query: 'AI 就业' } }]),
    () => textChunks('AI 带来新岗位[S1]，还有一项数据[S7]。'),
  ]);
  const events = [];
  const record = await engine.runRound('d1', e => events.push(e.type));

  assert.equal(record.speaker, '正方一辩');
  assert.deepEqual(record.citations, [{ id: 'S1', title: '就业报告', url: 'https://r.com' }]);
  assert.deepEqual(record.invalidCitations, ['S7']);
  assert.equal(record.toolCalls[0].name, 'web_search');
  assert.match(requests[0].messages[0].content, /web_search/);
  assert.deepEqual(events.filter(t => t !== 'chunk' && t !== 'step_start'), ['round_start', 'tool_call', 'tool_result', 'round_end']);

  const state = engine.getDebate('d1');
  assert.equal(state.currentRound, 1);
  assert.equal(state.status, 'ready');
  const json = engine.serialize(state);
  assert.equal(json.library[0].url, 'https://r.com');
  assert.equal(json.modelConfig, undefined, '序列化结果不能带模型 Key');
});

test('模型调用失败后本轮可以重试，进度不前进', async () => {
  const engine = new DebateEngine({ searchProvider: null });
  engine.createDebate('d2', { topic: 't', rounds });
  installFakeModel([() => { throw new Error('网络错误'); }]);
  await assert.rejects(engine.runRound('d2'), /网络错误/);
  assert.equal(engine.getDebate('d2').status, 'ready');
  assert.equal(engine.getDebate('d2').currentRound, 0);
});

test('历史记录：最近 6 条全文，更早的截断', () => {
  const engine = new DebateEngine({ searchProvider: null });
  const history = Array.from({ length: 8 }, (_, i) => ({ speaker: `辩手${i}`, content: `第${i}条`.padEnd(200, '字') }));
  const summary = engine.buildHistorySummary(history);
  assert.equal((summary.match(/已省略/g) || []).length, 2);
  assert.ok(summary.includes(history[7].content));
});

test('资料研究 Agent：丢弃没有真实来源的材料', async () => {
  const search = fakeSearchProvider({ '*': [{ title: '统计公报', url: 'https://s.com', snippet: '2025 年数据' }] });
  installFakeModel([
    () => toolCallChunks([{ name: 'web_search', args: { query: '统计数据' } }]),
    () => textChunks(JSON.stringify({
      materials: [
        { title: '有来源', content: '2025 年数据', usage: '正方', sourceIds: ['S1'] },
        { title: '编造来源', content: '不存在', usage: '反方', sourceIds: ['S5'] },
        { title: '没写来源', content: '不存在', usage: '反方' },
      ],
    })),
  ]);
  const out = await searchMaterials('辩题', {}, { searchProvider: search });
  assert.equal(out.mode, 'web');
  assert.deepEqual(out.materials.map(m => m.title), ['有来源']);
  assert.equal(out.materials[0].sources[0].url, 'https://s.com');
  assert.equal(out.droppedCount, 2);
  assert.deepEqual(out.searchKeywords, ['统计数据']);
});

test('接口：创建辩论 → SSE 推送工具调用和发言', async t => {
  const server = createApp().listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/debate`;

  const created = await fetch(`${base}/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'api1', topic: '辩题', rounds, materials: [{ title: '自备资料', content: '一条事实' }], modelConfig: { apiKey: 'secret' } }),
  }).then(r => r.json());
  assert.equal(created.success, true);
  assert.ok(!JSON.stringify(created).includes('secret'), '接口不能返回 API Key');

  installFakeModel([
    () => toolCallChunks([{ name: 'search_library', args: { query: '事实' } }]),
    () => textChunks('根据资料[S1]。'),
  ]);
  const body = await fetch(`${base}/api1/next-round`, { method: 'POST' }).then(r => r.text());
  const types = [...body.matchAll(/^event: (\w+)/gm)].map(m => m[1]);
  assert.ok(types.includes('tool_call') && types.includes('round_end') && types.at(-1) === 'done', types.join(','));
  assert.match(body, /"citations":\[\{"id":"S1","title":"自备资料"/);
});
