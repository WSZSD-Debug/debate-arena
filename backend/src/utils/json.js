/**
 * 解析模型输出的 JSON。兼容 ```json 代码块包裹和前后多余文字；
 * 解析失败时返回 { raw, parseError: true }，不抛异常。
 */
function parseModelJson(text) {
  const raw = String(text || '');
  const candidates = [];
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) candidates.push(fenced[1]);
  candidates.push(raw);
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(raw.slice(first, last + 1));

  for (const c of candidates) {
    try {
      return JSON.parse(c.trim());
    } catch {
      // 试下一个
    }
  }
  return { raw, parseError: true };
}

module.exports = { parseModelJson };
