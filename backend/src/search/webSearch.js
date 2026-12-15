/**
 * 联网搜索。统一返回 [{ title, url, snippet, site, date }]。
 * 支持博查（国内可直接访问）和 Tavily；没配 Key 时 getSearchProvider() 返回 null。
 */

const TIMEOUT_MS = 10000;

async function postJSON(url, body, headers) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`搜索接口返回 HTTP ${res.status}：${text.slice(0, 200)}`);
  }
  return res.json();
}

const providers = {
  bocha: {
    name: 'bocha',
    envKey: 'BOCHA_API_KEY',
    async search(query, { count = 5, apiKey }) {
      const json = await postJSON(
        `${process.env.BOCHA_BASE_URL || 'https://api.bochaai.com'}/v1/web-search`,
        { query, summary: true, freshness: 'noLimit', count },
        { Authorization: `Bearer ${apiKey}` },
      );
      const items = json?.data?.webPages?.value || [];
      return items.map(it => ({
        title: it.name,
        url: it.url,
        snippet: it.summary || it.snippet || '',
        site: it.siteName || '',
        date: it.datePublished || it.dateLastCrawled || '',
      }));
    },
  },
  tavily: {
    name: 'tavily',
    envKey: 'TAVILY_API_KEY',
    async search(query, { count = 5, apiKey }) {
      const json = await postJSON(
        'https://api.tavily.com/search',
        { query, max_results: count, search_depth: 'basic' },
        { Authorization: `Bearer ${apiKey}` },
      );
      return (json?.results || []).map(it => ({
        title: it.title,
        url: it.url,
        snippet: it.content || '',
        site: safeHost(it.url),
        date: it.published_date || '',
      }));
    },
  },
};

function safeHost(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

/**
 * 根据环境变量返回可用的搜索器；未配置时返回 null。
 * 结果按查询词缓存，同一场辩论里重复搜索不再花钱。
 */
function getSearchProvider(env = process.env) {
  const name = (env.SEARCH_PROVIDER || 'bocha').toLowerCase();
  const provider = providers[name];
  if (!provider) return null;
  const apiKey = env[provider.envKey];
  if (!apiKey) return null;

  const cache = new Map();
  return {
    name: provider.name,
    async search(query, opts = {}) {
      const count = Math.min(Math.max(Number(opts.count) || 5, 1), 10);
      const key = `${query}::${count}`;
      if (!cache.has(key)) {
        cache.set(key, provider.search(query, { count, apiKey }).catch(e => {
          cache.delete(key);
          throw e;
        }));
      }
      const results = await cache.get(key);
      return results.filter(r => r.url && r.title);
    },
  };
}

module.exports = { getSearchProvider, providers };
