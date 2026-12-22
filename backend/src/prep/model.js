/**
 * 备赛模块的模型调用封装：复用 services/aiService.chatStream（非流式消费），
 * 只取 content 并解析 JSON；任何上游错误统一转成 502 中文错误（路由层返回 { error }）。
 * 注意：modelConfig（可能含 apiKey）只透传给 aiService，不落盘、不写日志、不进错误信息。
 *
 * 真实模型适配（2026-12 真实辩题演练）：
 * - 完整培训口径提纲（判准防御/逻辑链/数据对冲/摸打结堵/底线让步/辩位分工/模考）约 6000–7000 tokens，
 *   默认 4000 会中途截断成非法 JSON —— 调用方将 maxTokens 提高到 8000/6000；
 * - chatStream 返回 finish_reason；若为 'length'（达到上限被截断），本模块自动重试一次（仍用同一预算），
 *   仍截断则给出明确的「输出被截断」错误，而不是含糊的「不是合法 JSON」。
 */
const { chatStream } = require('../services/aiService');
const { parseModelJson } = require('../utils/json');
const { isPlainObject } = require('./constants');
const { PrepError } = require('./errors');

async function callOnce({ system, user, modelConfig, maxTokens, temperature, label }) {
  const result = await chatStream({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    config: isPlainObject(modelConfig) ? modelConfig : {},
    maxTokens,
    temperature,
  }).catch((e) => {
    const reason = e && e.message ? String(e.message).slice(0, 200) : '未知错误';
    throw new PrepError(502, `${label}失败：模型调用出错（${reason}），请检查模型配置后重试`);
  });
  const content = result && typeof result.content === 'string' ? result.content : '';
  const truncated = result?.finish_reason === 'length';
  if (!content.trim()) {
    if (truncated) throw new PrepError(502, `${label}失败：模型输出在给出内容前被截断（达到 token 上限），请重试`);
    throw new PrepError(502, `${label}失败：模型没有返回内容，请稍后重试`);
  }
  const parsed = parseModelJson(content);
  return { parsed, truncated, content };
}

/**
 * @param {{system:string, user:string, modelConfig?:object, maxTokens?:number, temperature?:number, label?:string, retryOnTruncate?:boolean}} opts
 * @returns {Promise<object>} 解析后的 JSON 对象
 */
async function callJsonModel({
  system,
  user,
  modelConfig,
  maxTokens = 3200,
  temperature = 0.4,
  label = '生成',
  retryOnTruncate = true,
}) {
  let attempt = await callOnce({ system, user, modelConfig, maxTokens, temperature, label });
  // 真实模型在长输出（完整提纲/多需求检索建议）时可能刚好顶到 token 上限被截断：自动重试一次
  if (retryOnTruncate && attempt.truncated && attempt.parsed && attempt.parsed.parseError) {
    attempt = await callOnce({ system, user, modelConfig, maxTokens, temperature, label });
  }
  const { parsed, truncated, content } = attempt;
  if (parsed && parsed.parseError) {
    if (truncated) {
      throw new PrepError(
        502,
        `${label}失败：模型输出达到长度上限被截断（约 ${content.length} 字），JSON 不完整。已自动重试仍被截断，请稍后重试或减少共享资料/精简已有内容后重试（当前 max_tokens=${maxTokens}）`,
      );
    }
    throw new PrepError(502, `${label}失败：模型返回的内容不是合法 JSON，请重试`);
  }
  return parsed;
}

module.exports = { callJsonModel };
