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

function mockChat(body) {
  const msgs = body.messages || [];
  const system = msgs[0]?.content || '';
  const toolNames = (body.tools || []).map(t => t.function.name);
  const toolResults = msgs.filter(m => m.role === 'tool');
  const topic = (msgs[1]?.content.match(/"(.+?)"/) || [])[1] || '这个辩题';

  // 需要调工具且还没调过：发起一次工具调用
  if (toolNames.length > 0 && body.tool_choice !== 'none' && toolResults.length === 0) {
    const name = toolNames.includes('web_search') ? 'web_search' : 'search_library';
    const args = JSON.stringify({ query: `${topic} 数据 研究` });
    return [
      delta({ tool_calls: [{ index: 0, id: 'call_mock', type: 'function', function: { name, arguments: args.slice(0, 8) } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(8) } }] }),
    ];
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
