const OpenAI = require('openai');

// 多模型客户端工厂
function createClient(baseURL, apiKey) {
  return new OpenAI({
    baseURL: baseURL || process.env.OPENAI_BASE_URL,
    apiKey: apiKey || process.env.OPENAI_API_KEY,
  });
}

/**
 * 调用大模型生成辩论发言
 * @param {Object} options
 * @param {string} options.systemPrompt - 系统提示词（辩手角色设定）
 * @param {Array}  options.history - 历史对话记录 [{role, content}]
 * @param {string} options.userMessage - 本轮用户指令
 * @param {Object} options.config - 模型配置 {model, baseURL, apiKey, temperature}
 * @param {Function} options.onChunk - 流式回调函数
 * @returns {Promise<string>} 生成的发言内容
 */
async function generateSpeech({ systemPrompt, history, userMessage, config, onChunk }) {
  const client = createClient(config?.baseURL, config?.apiKey);
  const model = config?.model || process.env.DEFAULT_MODEL || 'deepseek-chat';

  const messages = [
    { role: 'system', content: systemPrompt },
    ...(history || []),
    { role: 'user', content: userMessage },
  ];

  if (onChunk) {
    const stream = await client.chat.completions.create({
      model,
      messages,
      temperature: config?.temperature ?? 0.8,
      max_tokens: 2048,
      stream: true,
    });

    let fullContent = '';
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content || '';
      if (delta) {
        fullContent += delta;
        onChunk({ content: delta, full: fullContent });
      }
    }
    return fullContent;
  } else {
    const response = await client.chat.completions.create({
      model,
      messages,
      temperature: config?.temperature ?? 0.8,
      max_tokens: 2048,
    });
    return response.choices[0].message.content;
  }
}

module.exports = { generateSpeech };