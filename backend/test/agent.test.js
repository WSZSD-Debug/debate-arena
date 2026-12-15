const test = require('node:test');
const assert = require('node:assert/strict');
const { runAgent } = require('../src/agent/runAgent');
const { createTools } = require('../src/agent/tools');
const { MaterialLibrary } = require('../src/rag/library');
const { textChunks, toolCallChunks, installFakeModel, fakeSearchProvider } = require('./helpers');

const baseMessages = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'go' }];

test('工具调用循环：拼接流式 tool_calls → 执行工具 → 回传结果 → 得到回答', async () => {
  const lib = new MaterialLibrary();
  lib.add({ title: '报告', content: '人工智能创造了新岗位。' });
  const toolset = createTools({ library: lib, searchProvider: null });

  const requests = installFakeModel([
    () => toolCallChunks([{ name: 'search_library', args: { query: '人工智能 岗位' } }], { reasoning: '想一想' }),
    () => textChunks('人工智能创造了新岗位[S1]。'),
  ]);

  const events = [];
  const out = await runAgent({ messages: baseMessages, toolset, config: {}, onEvent: e => events.push(e.type) });

  assert.equal(out.content, '人工智能创造了新岗位[S1]。');
  assert.equal(out.toolCalls.length, 1);
  assert.deepEqual(out.toolCalls[0].args, { query: '人工智能 岗位' });

  // 第二次请求里应有 assistant(tool_calls + reasoning_content) 和 tool 结果
  const msgs = requests[1].messages;
  const assistant = msgs.find(m => m.role === 'assistant');
  assert.equal(assistant.tool_calls[0].function.name, 'search_library');
  assert.equal(assistant.reasoning_content, '想一想');
  const toolMsg = msgs.find(m => m.role === 'tool');
  assert.equal(toolMsg.tool_call_id, assistant.tool_calls[0].id);
  assert.match(toolMsg.content, /\[S1\] 报告/);

  assert.ok(events.includes('tool_call') && events.includes('tool_result') && events.includes('chunk'));
});

test('最后一步强制 tool_choice=none，模型不能无限调用工具', async () => {
  const lib = new MaterialLibrary();
  lib.add({ title: 'x', content: '内容' });
  const toolset = createTools({ library: lib, searchProvider: null });
  const loop = () => toolCallChunks([{ name: 'search_library', args: { query: '内容' } }]);
  const requests = installFakeModel([loop, loop, () => textChunks('最终回答')]);

  const out = await runAgent({ messages: baseMessages, toolset, config: {}, maxSteps: 3 });
  assert.equal(out.content, '最终回答');
  assert.deepEqual(requests.map(r => r.tool_choice), ['auto', 'auto', 'none']);
});

test('参数不是合法 JSON 或工具不存在时，把错误告诉模型而不是崩溃', async () => {
  const lib = new MaterialLibrary();
  lib.add({ title: 'x', content: '内容' });
  const toolset = createTools({ library: lib, searchProvider: null });
  const requests = installFakeModel([
    () => [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'search_library', arguments: '{bad' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: 'b', function: { name: 'no_such_tool', arguments: '{}' } }] } }] },
    ],
    () => textChunks('好的'),
  ]);
  const out = await runAgent({ messages: baseMessages, toolset, config: {} });
  assert.equal(out.content, '好的');
  const toolMsgs = requests[1].messages.filter(m => m.role === 'tool');
  assert.match(toolMsgs[0].content, /不是合法 JSON/);
  assert.match(toolMsgs[1].content, /没有名为 no_such_tool/);
});

test('web_search 结果存进资料库，超过次数上限后拒绝', async () => {
  const lib = new MaterialLibrary();
  const search = fakeSearchProvider({ '*': [{ title: '网页A', url: 'https://a.com', snippet: '摘要A' }] });
  const tools = createTools({ library: lib, searchProvider: search, maxWebSearches: 1 });
  assert.deepEqual(tools.names, ['search_library', 'web_search']);

  const r1 = await tools.run('web_search', { query: 'q1' });
  assert.match(r1.text, /\[S1\] 网页A/);
  assert.equal(lib.get('S1').url, 'https://a.com');

  const r2 = await tools.run('web_search', { query: 'q2' });
  assert.match(r2.text, /次数已用完/);
  assert.deepEqual(search.queries, ['q1']);
});

test('资料库为空且没有搜索时不提供任何工具', () => {
  const tools = createTools({ library: new MaterialLibrary(), searchProvider: null });
  assert.equal(tools.schemas.length, 0);
});
