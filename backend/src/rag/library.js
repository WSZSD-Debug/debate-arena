const { BM25Index } = require('./bm25');

/**
 * 一场辩论共享的资料库。
 * 每份来源有一个编号（S1、S2…），发言里用 [S1] 引用；
 * 正文切成小段建 BM25 索引，检索时按段返回，再对应回来源编号。
 */
class MaterialLibrary {
  constructor({ chunkSize = 300, overlap = 60 } = {}) {
    this.chunkSize = chunkSize;
    this.overlap = overlap;
    this.sources = new Map(); // id -> { id, title, url, content, origin }
    this.urlIndex = new Map(); // url -> id，避免同一网页重复入库
    this.chunks = [];          // { chunkId, sourceId, text }
    this.index = new BM25Index();
  }

  /**
   * 加入一份资料，返回它的来源编号。相同 url 只入库一次。
   * @param {{title:string, content:string, url?:string, origin?:string}} doc
   */
  add({ title, content, url, origin = 'user' }) {
    const text = String(content || '').trim();
    if (!text) return null;
    if (url && this.urlIndex.has(url)) return this.urlIndex.get(url);

    const id = `S${this.sources.size + 1}`;
    this.sources.set(id, { id, title: String(title || '未命名资料'), url: url || null, content: text, origin });
    if (url) this.urlIndex.set(url, id);

    for (const piece of this.split(text)) {
      const chunkId = this.chunks.length;
      this.chunks.push({ chunkId, sourceId: id, text: piece });
      // 标题也参与检索，命中率更高
      this.index.add(chunkId, `${title || ''} ${piece}`);
    }
    return id;
  }

  split(text) {
    if (text.length <= this.chunkSize) return [text];
    const out = [];
    const step = this.chunkSize - this.overlap;
    for (let start = 0; start < text.length; start += step) {
      out.push(text.slice(start, start + this.chunkSize));
      if (start + this.chunkSize >= text.length) break;
    }
    return out;
  }

  /**
   * 检索最相关的段落，同一来源最多返回 maxPerSource 段。
   */
  search(query, k = 4, maxPerSource = 2) {
    const hits = this.index.search(query, k * 3);
    const perSource = new Map();
    const results = [];
    for (const { id, score } of hits) {
      const chunk = this.chunks[id];
      const used = perSource.get(chunk.sourceId) || 0;
      if (used >= maxPerSource) continue;
      perSource.set(chunk.sourceId, used + 1);
      const src = this.sources.get(chunk.sourceId);
      results.push({ sourceId: src.id, title: src.title, url: src.url, text: chunk.text, score: Number(score.toFixed(3)) });
      if (results.length >= k) break;
    }
    return results;
  }

  get(id) {
    return this.sources.get(id) || null;
  }

  has(id) {
    return this.sources.has(id);
  }

  list() {
    return [...this.sources.values()].map(({ id, title, url, origin, content }) => ({
      id, title, url, origin, preview: content.slice(0, 120),
    }));
  }

  get size() {
    return this.sources.size;
  }
}

module.exports = { MaterialLibrary };
