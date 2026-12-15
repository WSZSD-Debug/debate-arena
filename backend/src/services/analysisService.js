const { generateSpeech } = require('./aiService');
const { runAgent } = require('../agent/runAgent');
const { createTools } = require('../agent/tools');
const { MaterialLibrary } = require('../rag/library');
const { getSearchProvider } = require('../search/webSearch');
const { parseModelJson } = require('../utils/json');

/**
 * 辩题分析：整理正反方论点、交锋点（模型直接生成，不联网）
 */
async function analyzeTopic(topic, config) {
  const prompt = `你是一位资深的辩论策略分析师。请对以下辩题进行全面分析：

辩题：${topic}

请按以下结构输出分析结果（用JSON格式）：

{
  "topicSummary": "辩题的一句话概括",
  "keyConcepts": ["需要界定的关键概念1", "概念2"],
  "affirmativeArguments": [
    {"point": "正方核心论点1", "evidence": "可用的论据或案例"},
    {"point": "正方核心论点2", "evidence": "可用的论据或案例"},
    {"point": "正方核心论点3", "evidence": "可用的论据或案例"}
  ],
  "negativeArguments": [
    {"point": "反方核心论点1", "evidence": "可用的论据或案例"},
    {"point": "反方核心论点2", "evidence": "可用的论据或案例"},
    {"point": "反方核心论点3", "evidence": "可用的论据或案例"}
  ],
  "clashPoints": ["可能的交锋点1", "交锋点2"],
  "relatedFields": ["涉及的知识领域1", "领域2"],
  "debateTips": "针对这个辩题的策略建议"
}`;

  const response = await generateSpeech({
    systemPrompt: '你是辩论策略分析专家，输出必须是合法的JSON格式。',
    history: [],
    userMessage: prompt,
    config: { ...config, temperature: 0.7 },
  });
  return parseModelJson(response);
}

const RESEARCH_SYSTEM = `你是辩论资料研究员。你的任务是通过联网搜索，为辩题收集真实、有出处的论证材料。

工作步骤：
1. 先想清楚正反双方各需要哪些事实、数据、案例，规划 3–4 个具体的搜索词，覆盖正反双方。
2. 逐个调用 web_search 搜索。
3. 搜索完成后，只根据搜索结果整理材料，输出 JSON（不要输出其他内容）：
{
  "materials": [
    {
      "title": "材料标题",
      "type": "统计数据/学术研究/新闻事件/政策法规/典型案例",
      "content": "材料要点，150字以内，只能写搜索结果里出现的内容",
      "usage": "适合正方还是反方，怎么用",
      "sourceIds": ["S1"]
    }
  ]
}

要求：每条材料必须在 sourceIds 中写明来自哪个搜索结果（搜索结果前的编号，如 S3）；搜索结果里没有的数据不要写。输出 6–8 条。`;

/**
 * 资料研究 Agent：规划搜索词 → 多次联网搜索 → 只根据搜索结果整理材料。
 * 输出后逐条校验 sourceIds，没有真实来源的材料直接丢弃。
 * 没配置搜索 Key 时退回模型直接生成，并标记为"未经检索验证"。
 */
async function searchMaterials(topic, config, { onEvent, searchProvider = getSearchProvider() } = {}) {
  if (!searchProvider) return modelOnlyMaterials(topic, config);

  const library = new MaterialLibrary();
  const toolset = createTools({ library, searchProvider, maxWebSearches: 4, searchCount: 6 });
  // 研究阶段只需要联网搜索
  toolset.schemas = toolset.schemas.filter(s => s.function.name === 'web_search');

  const result = await runAgent({
    messages: [
      { role: 'system', content: RESEARCH_SYSTEM },
      { role: 'user', content: `辩题："${topic}"。请开始搜索并整理材料。` },
    ],
    toolset,
    config,
    maxSteps: 6,
    temperature: 0.3,
    maxTokens: 3000,
    onEvent,
  });

  const parsed = parseModelJson(result.content);
  if (parsed.parseError) return { mode: 'web', ...parsed, sources: library.list() };

  const materials = [];
  let dropped = 0;
  for (const m of parsed.materials || []) {
    const ids = (Array.isArray(m.sourceIds) ? m.sourceIds : []).filter(id => library.has(id));
    if (ids.length === 0) {
      dropped++;
      continue;
    }
    const sources = ids.map(id => {
      const s = library.get(id);
      return { id, title: s.title, url: s.url, excerpt: s.content.slice(0, 300) };
    });
    materials.push({ ...m, sourceIds: ids, sources, verified: true });
  }

  return {
    mode: 'web',
    materials,
    droppedCount: dropped,
    searchKeywords: result.toolCalls.filter(c => c.name === 'web_search').map(c => c.args.query),
    sources: library.list(),
  };
}

async function modelOnlyMaterials(topic, config) {
  const prompt = `请为辩题"${topic}"提供论证材料，输出 JSON：
{
  "materials": [
    { "title": "材料标题", "type": "类型", "content": "材料内容（200字以内）", "usage": "适合正方还是反方，怎么用" }
  ],
  "searchKeywords": ["建议用户自行搜索核实的关键词"]
}
请提供 6–8 条材料。`;
  const response = await generateSpeech({
    systemPrompt: '你是辩论材料研究员，输出必须是合法的 JSON。',
    history: [],
    userMessage: prompt,
    config: { ...config, temperature: 0.8 },
  });
  const parsed = parseModelJson(response);
  if (parsed.parseError) return { mode: 'model_only', ...parsed };
  return {
    mode: 'model_only',
    materials: (parsed.materials || []).map(m => ({ ...m, verified: false })),
    searchKeywords: parsed.searchKeywords || [],
    droppedCount: 0,
  };
}

module.exports = { analyzeTopic, searchMaterials };
