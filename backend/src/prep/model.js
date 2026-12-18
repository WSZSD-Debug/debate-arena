/**
 * 备赛模块的模型调用封装：复用 services/aiService.chatStream（非流式消费），
 * 只取 content 并解析 JSON；任何上游错误统一转成 502 中文错误（路由层返回 { error }）。
 * 注意：modelConfig（可能含 apiKey）只透传给 aiService，不落盘、不写日志、不进错误信息。
 */
const { chatStream } = require('../services/aiService');
const { parseModelJson } = require('../utils/json');
const { isPlainObject } = require('./constants');
const { PrepError } = require('./errors');

/**
 * @param {{system:string, user:string, modelConfig?:object, maxTokens?:number, temperature?:number, label?:string}} opts
 * @returns {Promise<object>} 解析后的 JSON 对象
 */
async function callJsonModel({
  system,
  user,
  modelConfig,
  maxTokens = 3200,
  temperature = 0.4,
  label = '生成',
}) {
  let content = '';
  try {
    const result = await chatStream({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      config: isPlainObject(modelConfig) ? modelConfig : {},
      maxTokens,
      temperature,
    });
    content = result && typeof result.content === 'string' ? result.content : '';
  } catch (e) {
    const reason = e && e.message ? String(e.message).slice(0, 200) : '未知错误';
    throw new PrepError(502, `${label}失败：模型调用出错（${reason}），请检查模型配置后重试`);
  }
  if (!content.trim()) {
    throw new PrepError(502, `${label}失败：模型没有返回内容，请稍后重试`);
  }
  const parsed = parseModelJson(content);
  if (parsed && parsed.parseError) {
    throw new PrepError(502, `${label}失败：模型返回的内容不是合法 JSON，请重试`);
  }
  return parsed;
}

module.exports = { callJsonModel };
