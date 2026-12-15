/**
 * Agent 可调用的工具。
 * - search_library：在本场辩论的资料库里做 BM25 检索
 * - web_search：联网搜索，结果自动存进资料库并分配来源编号，之后可以 [S编号] 引用
 */

function formatHits(hits) {
  return hits.map(h => `[${h.sourceId}] ${h.title}${h.url ? `（${h.url}）` : ''}\n${h.text}`).join('\n\n');
}

function createTools({ library, searchProvider, maxWebSearches = 2, searchCount = 5 }) {
  let webSearchesUsed = 0;
  const schemas = [];
  const handlers = {};

  const canSearchWeb = Boolean(searchProvider) && maxWebSearches > 0;

  if (library.size > 0 || canSearchWeb) {
    schemas.push({
      type: 'function',
      function: {
        name: 'search_library',
        description: '在本场辩论的资料库中检索与查询相关的资料片段。返回的每段资料带有来源编号（如 S3），引用时写成 [S3]。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '检索关键词或问题，中文即可' },
            top_k: { type: 'integer', description: '返回几段，默认 4，最多 8' },
          },
          required: ['query'],
        },
      },
    });
    handlers.search_library = ({ query, top_k }) => {
      if (!query || typeof query !== 'string') return { text: '缺少 query 参数', summary: '缺少 query' };
      const k = Math.min(Math.max(Number(top_k) || 4, 1), 8);
      const hits = library.search(query, k);
      if (hits.length === 0) return { text: '资料库中没有找到相关内容。', summary: `“${query}”：0 条` };
      return {
        text: formatHits(hits),
        summary: `“${query}”：${hits.length} 条（${[...new Set(hits.map(h => h.sourceId))].join('、')}）`,
      };
    };
  }

  if (canSearchWeb) {
    schemas.push({
      type: 'function',
      function: {
        name: 'web_search',
        description: `联网搜索最新的事实、数据和案例。每轮发言最多调用 ${maxWebSearches} 次。结果会存入资料库并分配来源编号，引用时写成 [S编号]。`,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '搜索词，尽量具体，例如“2025 年 中国 人工智能 就业 影响 报告”' },
          },
          required: ['query'],
        },
      },
    });
    handlers.web_search = async ({ query }) => {
      if (!query || typeof query !== 'string') return { text: '缺少 query 参数', summary: '缺少 query' };
      if (webSearchesUsed >= maxWebSearches) {
        return { text: '本轮联网搜索次数已用完，请使用已有资料或 search_library。', summary: '搜索次数已用完' };
      }
      webSearchesUsed++;
      const results = await searchProvider.search(query, { count: searchCount });
      if (results.length === 0) return { text: '没有搜索到结果。', summary: `“${query}”：0 条` };
      const lines = results.map(r => {
        const id = library.add({ title: r.title, content: r.snippet || r.title, url: r.url, origin: 'web' });
        const meta = [r.site, r.date && String(r.date).slice(0, 10)].filter(Boolean).join('，');
        return `[${id}] ${r.title}${meta ? `（${meta}）` : ''}\n${r.snippet}\n${r.url}`;
      });
      return { text: lines.join('\n\n'), summary: `“${query}”：${results.length} 条网页` };
    };
  }

  return {
    schemas,
    names: schemas.map(s => s.function.name),
    async run(name, args) {
      const handler = handlers[name];
      if (!handler) return { text: `没有名为 ${name} 的工具`, summary: `未知工具 ${name}` };
      return handler(args || {});
    },
    get webSearchesUsed() {
      return webSearchesUsed;
    },
  };
}

module.exports = { createTools };
