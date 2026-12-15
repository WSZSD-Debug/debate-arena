const { generateSpeech } = require('./aiService');
const { getDebaterStyle, getPositionRole } = require('../data/debaterStyles');

/**
 * 辩论引擎
 * 管理多轮辩论流程：根据赛制规则，按轮次调用 AI 生成各方发言
 */

class DebateEngine {
  constructor() {
    this.debates = new Map(); // debateId -> debateState
  }

  /**
   * 创建一场新辩论
   * @param {Object} config - 辩论配置
   * @param {string} config.topic - 辩题
   * @param {Array}  config.rounds - 赛制轮次 [{position, styleId, timeLimit}]
   * @param {Array}  config.materials - 相关资料 [{title, content}]
   * @param {Object} config.modelConfig - AI模型配置 {model, baseURL, apiKey}
   */
  createDebate(debateId, config) {
    const state = {
      id: debateId,
      topic: config.topic,
      rounds: config.rounds,
      materials: config.materials || [],
      modelConfig: config.modelConfig || {},
      history: [],        // 完整发言记录
      context: [],        // AI对话上下文
      currentRound: 0,
      status: 'ready',    // ready | running | paused | finished
      createdAt: new Date().toISOString(),
    };
    this.debates.set(debateId, state);
    return state;
  }

  getDebate(debateId) {
    return this.debates.get(debateId);
  }

  listDebates() {
    return Array.from(this.debates.values()).map(d => ({
      id: d.id,
      topic: d.topic,
      status: d.status,
      currentRound: d.currentRound,
      totalRounds: d.rounds.length,
      createdAt: d.createdAt,
    }));
  }

  deleteDebate(debateId) {
    this.debates.delete(debateId);
  }

  /**
   * 构建辩题的背景上下文
   */
  buildTopicContext(state) {
    let ctx = `【辩题】：${state.topic}\n\n`;
    if (state.materials.length > 0) {
      ctx += `【参考资料】：\n`;
      state.materials.forEach((m, i) => {
        ctx += `${i + 1}. ${m.title}: ${m.content}\n`;
      });
      ctx += '\n';
    }
    ctx += `【赛制规则】：共 ${state.rounds.length} 轮发言，按顺序进行。\n`;
    state.rounds.forEach((r, i) => {
      const pos = getPositionRole(r.position);
      ctx += `第${i + 1}轮 - ${pos.label}: ${pos.role}\n`;
    });
    return ctx;
  }

  /**
   * 构建发言记录摘要
   */
  buildHistorySummary(history, maxRecent = 6) {
    if (history.length === 0) return '（无历史发言）';
    const recent = history.slice(-maxRecent);
    return recent.map(h => `【${h.speaker}】: ${h.content}`).join('\n\n');
  }

  /**
   * 执行一轮辩论发言
   * @param {string} debateId
   * @param {Function} onChunk - 流式回调 ({type, data})
   * @returns {Promise<Object>} 本轮发言结果
   */
  async runRound(debateId, onChunk) {
    const state = this.debates.get(debateId);
    if (!state) throw new Error('辩论不存在');
    if (state.status === 'finished') throw new Error('辩论已结束');
    if (state.currentRound >= state.rounds.length) {
      state.status = 'finished';
      throw new Error('所有轮次已完成');
    }

    state.status = 'running';
    const roundConfig = state.rounds[state.currentRound];
    const position = getPositionRole(roundConfig.position);
    const style = getDebaterStyle(roundConfig.styleId || 'generic_pro');

    const systemPrompt = `你正在参加一场正式辩论赛。

${style.systemAddon}

你的辩位：${position.label}
你的任务：${position.role}

${this.buildTopicContext(state)}

【重要规则】：
1. 严格按你的辩位要求发言，不要越位
2. 发言控制在 ${roundConfig.timeLimit || 300} 字以内
3. 引用参考资料时标注来源
4. 保持辩论礼仪，不使用人身攻击
5. 前后观点保持一致，不能自相矛盾
6. 如果是质询环节，以提问形式推进`;

    let userMessage;
    const prevHistory = this.buildHistorySummary(state.history);
    if (state.history.length === 0) {
      userMessage = `辩题是："${state.topic}"。请作为${position.label}进行首轮立论发言。`;
    } else {
      userMessage = `以下是之前的辩论记录：\n\n${prevHistory}\n\n现在轮到${position.label}发言。请根据辩位要求和之前的内容进行发言。`;
    }

    // 准备AI上下文
    const aiHistory = [...state.context];

    if (onChunk) {
      onChunk({ type: 'round_start', data: { round: state.currentRound + 1, total: state.rounds.length, position: position.label, style: style.name } });
    }

    const content = await generateSpeech({
      systemPrompt,
      history: aiHistory,
      userMessage,
      config: state.modelConfig,
      onChunk: onChunk ? (chunk) => onChunk({ type: 'chunk', data: chunk }) : null,
    });

    // 记录发言
    const record = {
      round: state.currentRound + 1,
      position: roundConfig.position,
      speaker: position.label,
      style: style.name,
      content,
      timestamp: new Date().toISOString(),
      timeLimit: roundConfig.timeLimit,
    };

    state.history.push(record);
    state.context.push({ role: 'assistant', content: `${position.label}: ${content}` });
    state.currentRound++;

    if (state.currentRound >= state.rounds.length) {
      state.status = 'finished';
    } else {
      state.status = 'ready';
    }

    if (onChunk) {
      onChunk({ type: 'round_end', data: record });
    }

    return record;
  }

  /**
   * 自动运行全部轮次
   */
  async runAllRounds(debateId, onChunk) {
    const state = this.debates.get(debateId);
    if (!state) throw new Error('辩论不存在');

    const results = [];
    while (state.currentRound < state.rounds.length) {
      const result = await this.runRound(debateId, onChunk);
      results.push(result);
    }
    return results;
  }
}

// 单例
module.exports = new DebateEngine();