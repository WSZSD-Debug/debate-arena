const { generateSpeech } = require('./aiService');

/**
 * 辩题分析服务
 * 分析辩题、整理正反方论点、检索相关资料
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
  "suggestedMaterials": [
    {"title": "建议查阅的资料标题", "type": "学术论文/新闻报道/数据统计/经典案例", "description": "为什么这个资料有用"}
  ],
  "debateTips": "针对这个辩题的策略建议"
}`;

  const response = await generateSpeech({
    systemPrompt: '你是辩论策略分析专家，输出必须是合法的JSON格式。',
    history: [],
    userMessage: prompt,
    config: { ...config, temperature: 0.7 },
  });

  // 尝试解析JSON
  try {
    // 可能被包裹在markdown代码块中
    let jsonStr = response;
    const match = response.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match) jsonStr = match[1];
    return JSON.parse(jsonStr.trim());
  } catch {
    // 如果解析失败，返回原文
    return { raw: response, parseError: true };
  }
}

/**
 * 搜索辩题相关材料（基于AI的知识检索）
 */
async function searchMaterials(topic, config) {
  const prompt = `请为辩题"${topic}"检索并提供相关的论证材料。

请按以下格式输出（JSON格式）：

{
  "materials": [
    {
      "title": "材料标题",
      "type": "类型（学术研究/统计数据/历史案例/名人名言/社会现象/法律条文/哲学理论）",
      "content": "材料的具体内容（200字以内）",
      "usage": "这个材料适合用于正方还是反方，以及如何运用"
    }
  ],
  "searchKeywords": ["建议的搜索关键词，方便用户在搜索引擎中进一步查找"]
}

请提供8-10条高质量材料，覆盖正反双方需求，包含多种类型的材料。`;

  const response = await generateSpeech({
    systemPrompt: '你是一个专业的辩论材料研究员，输出必须是合法的JSON格式。',
    history: [],
    userMessage: prompt,
    config: { ...config, temperature: 0.8 },
  });

  try {
    let jsonStr = response;
    const match = response.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match) jsonStr = match[1];
    return JSON.parse(jsonStr.trim());
  } catch {
    return { raw: response, parseError: true };
  }
}

module.exports = { analyzeTopic, searchMaterials };