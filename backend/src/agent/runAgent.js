const { chatStream } = require('../services/aiService');

const MAX_TOOL_RESULT_CHARS = 3000;

/**
 * 工具调用循环（ReAct 式）：
 * 模型决定调用哪些工具 → 执行工具 → 把结果作为 tool 消息塞回去 → 再让模型决定，
 * 直到模型直接给出回答，或达到 maxSteps。最后一步强制 tool_choice='none'，保证一定有回答。
 *
 * @param {Object}   opts
 * @param {Array}    opts.messages  初始消息（system + user）
 * @param {Object}   opts.toolset   { schemas: [...], run(name, args) => {text, summary} }
 * @param {Object}   opts.config    模型配置
 * @param {number}   opts.maxSteps  最多几次模型调用（含最后回答）
 * @param {Function} opts.onEvent   ({type, data}) 事件回调：step_start / chunk / tool_call / tool_result
 * @returns {Promise<{content:string, toolCalls:Array, steps:number}>}
 */
async function runAgent({ messages: initial, toolset, config, maxSteps = 4, onEvent, maxTokens, temperature }) {
  const messages = [...initial];
  const toolCalls = [];
  const emit = (type, data) => onEvent?.({ type, data });
  const hasTools = toolset && toolset.schemas.length > 0;

  for (let step = 1; step <= maxSteps; step++) {
    const isLast = step === maxSteps;
    emit('step_start', { step });

    const res = await chatStream({
      messages,
      tools: hasTools ? toolset.schemas : undefined,
      // 最后一步不允许再调工具，必须给出回答
      toolChoice: hasTools ? (isLast ? 'none' : 'auto') : undefined,
      config,
      maxTokens,
      temperature,
      onDelta: d => emit('chunk', { ...d, step }),
    });

    if (!hasTools || res.tool_calls.length === 0 || isLast) {
      return { content: res.content.trim(), toolCalls, steps: step };
    }

    // 记录模型这一步的调用请求。DeepSeek 思考模式带工具时要求回传 reasoning_content。
    const calls = res.tool_calls.map((c, i) => ({ ...c, id: c.id || `call_${step}_${i}` }));
    const assistantMsg = { role: 'assistant', content: res.content || null, tool_calls: calls };
    if (res.reasoning_content) assistantMsg.reasoning_content = res.reasoning_content;
    messages.push(assistantMsg);

    for (const call of calls) {
      const name = call.function.name;
      let args = {};
      let text;
      let summary;
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        text = `参数不是合法 JSON：${call.function.arguments}`;
        summary = '参数解析失败';
      }

      emit('tool_call', { step, name, args });

      if (text === undefined) {
        try {
          ({ text, summary } = await toolset.run(name, args));
        } catch (e) {
          text = `工具执行出错：${e.message}`;
          summary = `出错：${e.message}`;
        }
      }

      if (text.length > MAX_TOOL_RESULT_CHARS) text = text.slice(0, MAX_TOOL_RESULT_CHARS) + '\n…（结果过长已截断）';
      messages.push({ role: 'tool', tool_call_id: call.id, content: text });
      toolCalls.push({ step, name, args, summary });
      emit('tool_result', { step, name, summary });
    }
  }

  // 理论上走不到这里：最后一步一定会返回
  throw new Error('Agent 达到最大步数仍未给出回答');
}

module.exports = { runAgent, MAX_TOOL_RESULT_CHARS };
