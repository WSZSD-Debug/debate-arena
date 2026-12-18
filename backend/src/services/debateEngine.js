const { getDebaterStyle, getPositionRole } = require('../data/debaterStyles');
const { runAgent } = require('../agent/runAgent');
const { createTools } = require('../agent/tools');
const { checkCitations } = require('../agent/citations');
const { MaterialLibrary } = require('../rag/library');
const { getSearchProvider } = require('../search/webSearch');

const RECENT_FULL = 6;      // 最近几条发言保留全文
const OLDER_PREVIEW = 80;   // 更早的发言只保留开头这么多字

/**
 * 辩论引擎：按赛制轮次调度各辩位的 Agent 发言。
 * 每个辩手发言前可以检索资料库、联网搜索，发言中的事实要用 [S编号] 标注来源。
 */
class DebateEngine {
  constructor({ searchProvider = getSearchProvider(), maxWebSearchesPerRound = 2, maxSteps = 4 } = {}) {
    this.searchProvider = searchProvider;
    this.maxWebSearchesPerRound = maxWebSearchesPerRound;
    this.maxSteps = maxSteps;
    this.debates = new Map();
  }

  createDebate(debateId, config) {
    const library = new MaterialLibrary();
    for (const m of config.materials || []) {
      library.add({ title: m.title, content: m.content, url: m.url, origin: m.origin || 'user' });
    }
    const state = {
      id: debateId,
      topic: config.topic,
      rounds: config.rounds,
      modelConfig: config.modelConfig || {},
      allowWebSearch: config.allowWebSearch !== false,
      library,
      history: [],
      currentRound: 0,
      status: 'ready', // ready | running | finished
      createdAt: new Date().toISOString(),
    };
    this.debates.set(debateId, state);
    return state;
  }

  getDebate(debateId) {
    return this.debates.get(debateId);
  }

  /** 可以直接 JSON 返回给前端的状态（去掉资料库对象和模型 Key） */
  serialize(state) {
    const { library, modelConfig, ...rest } = state;
    return { ...rest, model: modelConfig.model || null, library: library.list() };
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

  buildTopicContext(state) {
    let ctx = `【辩题】：${state.topic}\n\n【赛制】：共 ${state.rounds.length} 轮发言，按顺序进行。\n`;
    state.rounds.forEach((r, i) => {
      const pos = getPositionRole(r.position);
      ctx += `第${i + 1}轮 - ${pos.label}: ${pos.role}\n`;
    });
    return ctx;
  }

  /**
   * 发言记录：最近 RECENT_FULL 条保留全文，更早的只保留开头，控制上下文长度。
   */
  buildHistorySummary(history) {
    if (history.length === 0) return '（无历史发言）';
    const cut = Math.max(0, history.length - RECENT_FULL);
    return history.map((h, i) => {
      const text = i < cut && h.content.length > OLDER_PREVIEW
        ? `${h.content.slice(0, OLDER_PREVIEW)}…（较早发言，已省略）`
        : h.content;
      return `【${h.speaker}】: ${text}`;
    }).join('\n\n');
  }

  buildToolRules(toolNames) {
    if (toolNames.length === 0) {
      return '本场没有资料库和联网搜索。不要编造具体数据、文献或来源编号。';
    }
    const lines = ['【资料使用规则】：'];
    if (toolNames.includes('search_library')) lines.push('- 发言前先用 search_library 检索资料库里与你论点相关的内容。');
    if (toolNames.includes('web_search')) lines.push(`- 需要最新事实或数据时用 web_search，每轮最多 ${this.maxWebSearchesPerRound} 次。`);
    lines.push('- 引用资料里的事实、数据或案例时，在句末标注来源编号，例如 [S2]。只能使用工具返回过的编号。');
    lines.push('- 资料里没有的数据不要编造；可以做价值论证，但不要伪造来源。');
    lines.push('- 检索完成后直接给出正式发言，不要描述你的检索过程。');
    return lines.join('\n');
  }
  /**
   * 执行一轮发言。
   * @param {Function} onChunk 事件回调 ({type, data})：round_start / step_start / chunk / tool_call / tool_result / round_end
   */
  async runRound(debateId, onChunk) {
    const state = this.debates.get(debateId);
    if (!state) throw new Error('辩论不存在');
    if (state.status === 'running') throw new Error('本场辩论正在进行中');
    if (state.currentRound >= state.rounds.length) {
      state.status = 'finished';
      throw new Error('所有轮次已完成');
    }

    state.status = 'running';
    const roundConfig = state.rounds[state.currentRound];
    const position = getPositionRole(roundConfig.position);
    const style = getDebaterStyle(roundConfig.styleId || 'generic_pro');
    const roundNo = state.currentRound + 1;

    const toolset = createTools({
      library: state.library,
      searchProvider: state.allowWebSearch ? this.searchProvider : null,
      maxWebSearches: this.maxWebSearchesPerRound,
    });

    const systemPrompt = `你正在参加一场正式辩论赛。

${style.systemAddon}

你的辩位：${position.label}
你的任务：${position.role}

${this.buildTopicContext(state)}
${this.buildToolRules(toolset.names)}

【发言规则】：
1. 严格按你的辩位要求发言，不要越位
2. 发言控制在 ${roundConfig.timeLimit || 300} 字以内
3. 保持辩论礼仪，不使用人身攻击
4. 前后观点保持一致，不能自相矛盾
5. 如果是质询环节，以提问形式推进`;

    const userMessage = state.history.length === 0
      ? `辩题是："${state.topic}"。请作为${position.label}进行首轮立论发言。`
      : `以下是之前的辩论记录：\n\n${this.buildHistorySummary(state.history)}\n\n现在轮到${position.label}发言。请根据辩位要求，针对对方观点进行发言。`;

    const emit = (type, data) => onChunk?.({ type, data });
    // positionId 供实时房间区分正反方 / 辩位（position 仍是中文标签，如「正方一辩」）
    emit('round_start', {
      round: roundNo,
      total: state.rounds.length,
      position: position.label,
      positionId: roundConfig.position,
      style: style.name,
      tools: toolset.names,
    });

    let result;
    try {
      result = await runAgent({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
        toolset,
        config: state.modelConfig,
        maxSteps: this.maxSteps,
        onEvent: ({ type, data }) => emit(type, data),
      });
    } catch (e) {
      state.status = 'ready'; // 失败后允许重试本轮
      throw e;
    }

    const { sources, invalid } = checkCitations(result.content, state.library);
    const record = {
      round: roundNo,
      position: roundConfig.position,
      speaker: position.label,
      style: style.name,
      content: result.content,
      citations: sources,
      invalidCitations: invalid,
      toolCalls: result.toolCalls,
      timestamp: new Date().toISOString(),
      timeLimit: roundConfig.timeLimit,
    };

    state.history.push(record);
    state.currentRound++;
    state.status = state.currentRound >= state.rounds.length ? 'finished' : 'ready';

    emit('round_end', record);
    return record;
  }

  async runAllRounds(debateId, onChunk) {
    const state = this.debates.get(debateId);
    if (!state) throw new Error('辩论不存在');
    const results = [];
    while (state.currentRound < state.rounds.length) {
      results.push(await this.runRound(debateId, onChunk));
    }
    return results;
  }
}

module.exports = new DebateEngine();
module.exports.DebateEngine = DebateEngine;
