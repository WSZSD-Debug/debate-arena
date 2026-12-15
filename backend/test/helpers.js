const { setClientFactory } = require('../src/services/aiService');

/** 把字符串切成几段，模拟流式返回 */
function textChunks(text, parts = 3) {
  const size = Math.ceil(text.length / parts) || 1;
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push({ choices: [{ delta: { content: text.slice(i, i + size) } }] });
  return out;
}

/** 模拟一次工具调用：name 和 arguments 故意拆成多个片段 */
function toolCallChunks(calls, { reasoning } = {}) {
  const chunks = [];
  if (reasoning) chunks.push({ choices: [{ delta: { reasoning_content: reasoning } }] });
  calls.forEach((c, index) => {
    const args = JSON.stringify(c.args);
    const half = Math.floor(args.length / 2);
    chunks.push({ choices: [{ delta: { tool_calls: [{ index, id: c.id || `call_${index}`, function: { name: c.name, arguments: args.slice(0, half) } }] } }] });
    chunks.push({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: args.slice(half) } }] } }] });
  });
  return chunks;
}

/**
 * 安装一个按脚本应答的假模型。script 里每一项是 (params) => chunks 数组。
 * 返回 requests，记录每次发给模型的参数。
 */
function installFakeModel(script) {
  const requests = [];
  setClientFactory(() => ({
    chat: {
      completions: {
        create: async params => {
          requests.push(JSON.parse(JSON.stringify(params)));
          const next = script.shift();
          if (!next) throw new Error('假模型脚本已用完');
          const chunks = next(params);
          return (async function* () { for (const c of chunks) yield c; })();
        },
      },
    },
  }));
  return requests;
}

function fakeSearchProvider(resultsByQuery = {}) {
  const queries = [];
  return {
    name: 'fake',
    queries,
    async search(query) {
      queries.push(query);
      return resultsByQuery[query] || resultsByQuery['*'] || [];
    },
  };
}

module.exports = { textChunks, toolCallChunks, installFakeModel, fakeSearchProvider };
