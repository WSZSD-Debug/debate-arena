/**
 * 从发言中提取 [S1]、[S1, S3]、【S2】 这类引用，并对照资料库校验。
 * 资料库里不存在的编号记为 invalid，说明模型编造了来源。
 */
const GROUP = /[[【]\s*(S\d+(?:\s*[,，、]\s*S\d+)*)\s*[\]】]/g;

function extractCitationIds(text) {
  const ids = [];
  for (const m of String(text || '').matchAll(GROUP)) {
    for (const id of m[1].split(/\s*[,，、]\s*/)) {
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

function checkCitations(text, library) {
  const ids = extractCitationIds(text);
  const sources = [];
  const invalid = [];
  for (const id of ids) {
    const src = library.get(id);
    if (src) sources.push({ id, title: src.title, url: src.url });
    else invalid.push(id);
  }
  return { sources, invalid };
}

module.exports = { extractCitationIds, checkCitations };
