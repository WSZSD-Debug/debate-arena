/** 参数解析、护栏与文本截断（无副作用纯函数）。 */
import { MAX_ARG_BYTES, MAX_ARG_COUNT, MAX_OUTPUT_CHARS } from './constants.js';

/** 工作台 parseArgs 中非布尔值、且需要接值的常见 --flag（用于 --flag=--value 防吞值转换）。 */
const VALUE_FLAGS = new Set([
  '--title', '--content', '--url', '--type', '--tags', '--need', '--suggestion',
  '--argument', '--cred', '--room', '--preset', '--side', '--format', '--name',
  '--file', '--debate', '--id', '--rounds', '--time-limit', '--time', '--topic',
  '--data-file', '--key-file', '--model', '--base-url', '--credibility',
]);

/** 按 shell 习惯拆分带引号的参数串。 */
export function splitArgs(input) {
  const text = String(input ?? '');
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === quote) { quote = null; continue; }
      if (quote === '"' && ch === '\\' && i + 1 < text.length && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        cur += text[i + 1];
        i += 1;
        continue;
      }
      cur += ch;
      has = true;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) {
      if (has) { out.push(cur); cur = ''; has = false; }
      continue;
    }
    cur += ch;
    has = true;
  }
  if (has) out.push(cur);
  return out;
}

/**
 * 严格规范化参数（供工具 execute / runWorkbench 调用）：
 * 非法类型（数字、对象、嵌套数组、布尔值）返回错误对象而不是静默回退 ['status']。
 */
export function validateAndNormalizeArgs(input, { allowString = false } = {}) {
  let list;
  if (input === undefined || input === null || (Array.isArray(input) && input.length === 0)) {
    return { ok: true, args: ['status'] };
  }
  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i += 1) {
      if (typeof input[i] !== 'string') {
        return { ok: false, error: `参数错误：args[${i}] 必须是字符串（收到 ${Array.isArray(input[i]) ? 'array' : typeof input[i]}）` };
      }
    }
    list = input.slice();
  } else if (typeof input === 'string' && allowString) {
    list = splitArgs(input);
    if (list.length === 0) list = ['status'];
  } else {
    return { ok: false, error: '参数错误：args 必须是字符串数组（省略或空数组等价 ["status"]）' };
  }
  if (list.length && /^(?:node|node\.exe)$/i.test(list[0])) list = list.slice(1);
  if (list.length && /(?:^|[\\/])workbench[\\/]cli\.js$/i.test(list[0])) list = list.slice(1);
  if (list.length === 0) list = ['status'];
  for (const item of list) {
    if (item.includes('\0')) return { ok: false, error: '参数错误：参数中不能包含 NUL（\\0）字符' };
  }
  if (list.length > MAX_ARG_COUNT || Buffer.byteLength(list.join('\0'), 'utf8') > MAX_ARG_BYTES) {
    return {
      ok: false,
      error: `参数过长（上限 ${MAX_ARG_BYTES} 字节 / ${MAX_ARG_COUNT} 项）；长摘录请在面板资料页添加，或拆成更短的命令`,
    };
  }
  // 工作台 parseArgs 遇到 --flag --value 会把 --value 当开关不消费；转成 --flag=--value
  const normalized = [];
  for (let i = 0; i < list.length; i += 1) {
    const cur = list[i];
    const next = list[i + 1];
    if (VALUE_FLAGS.has(cur) && typeof next === 'string' && next.startsWith('--')) {
      normalized.push(`${cur}=${next}`);
      i += 1;
    } else {
      normalized.push(cur);
    }
  }
  return { ok: true, args: normalized };
}

/** 兼容旧调用方：宽松规范化（仅内部已校验场景使用）。 */
export function normalizeArgs(args) {
  const r = validateAndNormalizeArgs(args, { allowString: true });
  return r.ok ? r.args : ['status'];
}

/** 截断超长文本：保留头部与尾部，中间标注省略字符数。 */
export function clip(text, max = MAX_OUTPUT_CHARS) {
  const s = String(text ?? '');
  const limit = Math.max(120, Number.isFinite(max) ? Math.floor(max) : MAX_OUTPUT_CHARS);
  if (s.length <= limit) return { text: s, truncated: false };
  const tail = Math.min(1500, Math.floor(limit * 0.12));
  const head = Math.max(0, limit - tail - 120);
  const omitted = s.length - head - tail;
  return {
    text: `${s.slice(0, head)}\n…（输出过长，中间省略 ${omitted} 字符；可换更具体的子命令分次查看）…\n${s.slice(-tail)}`,
    truncated: true,
  };
}
