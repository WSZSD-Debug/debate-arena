/**
 * 轻量 BM25 检索，不依赖分词库和向量模型。
 * 中文按字二元组（bigram）切分，英文和数字按单词切分。
 */

const CJK = /[㐀-鿿豈-﫿]/;

function tokenize(text) {
  const tokens = [];
  const lower = String(text || '').toLowerCase();
  // 先按非字母数字、非汉字切成片段
  const pieces = lower.match(/[㐀-鿿豈-﫿]+|[a-z0-9]+/g) || [];
  for (const piece of pieces) {
    if (CJK.test(piece[0])) {
      if (piece.length === 1) {
        tokens.push(piece);
      } else {
        for (let i = 0; i < piece.length - 1; i++) tokens.push(piece.slice(i, i + 2));
      }
    } else {
      tokens.push(piece);
    }
  }
  return tokens;
}

class BM25Index {
  constructor({ k1 = 1.5, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.docs = [];      // { id, tf: Map, len }
    this.df = new Map();
    this.totalLen = 0;
  }

  add(id, text) {
    const tokens = tokenize(text);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.docs.push({ id, tf, len: tokens.length });
    this.totalLen += tokens.length;
  }

  get size() {
    return this.docs.length;
  }

  search(query, k = 5) {
    const qTokens = [...new Set(tokenize(query))];
    if (qTokens.length === 0 || this.docs.length === 0) return [];
    const N = this.docs.length;
    const avgLen = this.totalLen / N || 1;
    const scored = [];
    for (const doc of this.docs) {
      let score = 0;
      for (const t of qTokens) {
        const f = doc.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t);
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += idf * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * doc.len / avgLen));
      }
      if (score > 0) scored.push({ id: doc.id, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k);
  }
}

module.exports = { tokenize, BM25Index };
