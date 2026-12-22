const OpenAI = require('openai');

// 客户端工厂；测试时可用 setClientFactory 换成假的客户端
let clientFactory = (baseURL, apiKey) => new OpenAI({
  baseURL: baseURL || process.env.OPENAI_BASE_URL,
  apiKey: apiKey || process.env.OPENAI_API_KEY,
});

function setClientFactory(fn) {
  clientFactory = fn;
}

/**
 * 不同厂商的额外参数。DeepSeek 默认开启思考模式，辩论发言不需要，关掉以降低延迟。
 * 只对 DeepSeek 发送，其他厂商会拒绝不认识的参数。
 */
function providerExtras(baseURL) {
  const url = baseURL || process.env.OPENAI_BASE_URL || '';
  if (url.includes('deepseek.com')) return { thinking: { type: 'disabled' } };
  return {};
}

/**
 * 一次流式对话调用，支持工具调用。
 * 把流里分散的 tool_calls 片段按 index 拼回完整调用。
 *
 * @returns {Promise<{content:string, reasoning_content?:string, tool_calls:Array}>}
 */
async function chatStream({ messages, tools, toolChoice, config = {}, onDelta, maxTokens = 2048, temperature }) {
  const client = clientFactory(config.baseURL, config.apiKey);
  const model = config.model || process.env.DEFAULT_MODEL || 'deepseek-flash';

  const params = {
    model,
    messages,
    temperature: temperature ?? config.temperature ?? 0.8,
    max_tokens: maxTokens,
    stream: true,
    ...providerExtras(config.baseURL),
  };
  if (tools && tools.length > 0) {
    params.tools = tools;
    if (toolChoice) params.tool_choice = toolChoice;
  }

  const stream = await client.chat.completions.create(params);

  let content = '';
  let reasoning = '';
  let finishReason = null;
  const calls = [];

  for await (const chunk of stream) {
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;
    if (choice && choice.finish_reason) finishReason = choice.finish_reason;
    if (!delta) continue;

    if (delta.reasoning_content) reasoning += delta.reasoning_content;

    if (delta.content) {
      content += delta.content;
      onDelta?.({ content: delta.content, full: content });
    }

    for (const tc of delta.tool_calls || []) {
      const i = tc.index ?? calls.length;
      if (!calls[i]) calls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (tc.id) calls[i].id = tc.id;
      if (tc.function?.name) calls[i].function.name += tc.function.name;
      if (tc.function?.arguments) calls[i].function.arguments += tc.function.arguments;
    }
  }

  const result = { content, tool_calls: calls.filter(Boolean), finish_reason: finishReason };
  if (reasoning) result.reasoning_content = reasoning;
  return result;
}

/**
 * 不带工具的普通生成，保留给辩题分析等场景。
 */
async function generateSpeech({ systemPrompt, history, userMessage, config, onChunk }) {
  const messages = [
    { role: 'system', content: systemPrompt },
    ...(history || []),
    { role: 'user', content: userMessage },
  ];
  const { content } = await chatStream({ messages, config, onDelta: onChunk });
  return content;
}

module.exports = { chatStream, generateSpeech, setClientFactory, providerExtras };
