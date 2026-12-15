const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenize } = require('../src/rag/bm25');
const { MaterialLibrary } = require('../src/rag/library');
const { extractCitationIds, checkCitations } = require('../src/agent/citations');
const { parseModelJson } = require('../src/utils/json');

test('中文按二元组切分，英文按单词切分', () => {
  assert.deepEqual(tokenize('人工智能AI 2025'), ['人工', '工智', '智能', 'ai', '2025']);
  assert.deepEqual(tokenize('人'), ['人']);
});

test('资料库检索把相关资料排在前面', () => {
  const lib = new MaterialLibrary();
  lib.add({ title: '天气', content: '今天北京晴，气温十度。' });
  const id = lib.add({ title: '就业报告', content: '报告显示人工智能将替代部分重复性岗位，同时创造新的就业机会。' });
  lib.add({ title: '美食', content: '北京烤鸭是著名菜肴。' });
  const hits = lib.search('人工智能 就业');
  assert.equal(hits[0].sourceId, id);
  assert.ok(hits.every(h => h.sourceId !== 'S1'), '无关资料不应命中');
});

test('长文切块，同一来源最多返回 2 段；相同 url 只入库一次', () => {
  const lib = new MaterialLibrary({ chunkSize: 50, overlap: 10 });
  const id = lib.add({ title: '长文', content: '人工智能'.repeat(60), url: 'https://a.com/1' });
  assert.equal(lib.add({ title: '重复', content: '别的内容', url: 'https://a.com/1' }), id);
  assert.equal(lib.size, 1);
  assert.ok(lib.chunks.length > 2);
  assert.equal(lib.search('人工智能', 8).length, 2);
});

test('引用提取支持多种写法，并识别编造的编号', () => {
  assert.deepEqual(extractCitationIds('数据显示[S1]，另有研究【S2】和 [S3, S1]、[S4，S5]'), ['S1', 'S2', 'S3', 'S4', 'S5']);
  const lib = new MaterialLibrary();
  lib.add({ title: 'a', content: '内容a', url: 'https://a.com' });
  const { sources, invalid } = checkCitations('据报道[S1]，而且[S9]', lib);
  assert.deepEqual(sources.map(s => s.id), ['S1']);
  assert.deepEqual(invalid, ['S9']);
});

test('模型 JSON 解析兼容代码块和多余文字', () => {
  assert.deepEqual(parseModelJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseModelJson('好的，结果如下：{"a":2} 希望有帮助'), { a: 2 });
  assert.equal(parseModelJson('不是 JSON').parseError, true);
});
