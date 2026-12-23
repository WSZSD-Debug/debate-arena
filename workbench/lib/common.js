/**
 * 终端备赛工作台：公共常量、环境加载、终端输出辅助。
 * 不依赖第三方包（Node 22+ 内置能力 + 仓库已有 backend 依赖）。
 */
const fs = require('fs');
const path = require('path');

const WORKBENCH_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WORKBENCH_DIR, '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');
const DATA_DIR = path.join(BACKEND_DIR, 'data');
const WORKBENCH_HOME = process.env.WORKBENCH_HOME || path.join(DATA_DIR, 'workbench');
const OUT_DIR = process.env.WORKBENCH_OUT_DIR || path.join(WORKBENCH_DIR, 'out');
const PREP_DATA_FILE = process.env.PREP_DATA_FILE || path.join(DATA_DIR, 'prep-state.json');
const WORKBENCH_STATE_FILE = process.env.WORKBENCH_STATE_FILE || path.join(WORKBENCH_HOME, 'state.json');
const WORKBENCH_DEBATES_DIR = process.env.WORKBENCH_DEBATES_DIR || path.join(WORKBENCH_HOME, 'debates');

const SIDE_LABEL = { affirmative: '正方', negative: '反方', both: '双持方' };
const FORMATS = ['华辩', '新国辩', '奥瑞冈', '其他'];
const MATERIAL_TYPES = ['统计数据', '学术研究', '新闻事件', '政策法规', '典型案例', '网页检索', '其他'];
const CRED_LABEL = { high: '高', medium: '中', low: '低', unverified: '待核实' };
const CRED_ORDER = ['high', 'medium', 'low', 'unverified'];
const ADVANTAGE_LABEL = { ours: '我方优势', theirs: '对方优势', neutral: '均势' };
const DEBATE_TYPES = { auto: '自动判断', value: '价值辩', policy: '政策辩' };
const LEVELS = { 起步: '起步', 成形: '成形', 扎实: '扎实', 可上场: '可上场' };
const PRIORITY_LABEL = { core: '核心', support: '支撑', reserve: '储备' };
const OPP_PRIORITY_LABEL = { must: '必须回应', should: '应当回应', 'can-concede': '可以让步' };
const STAGE_LABEL = { 摸: '摸', 打: '打', 结: '结', 堵: '堵' };
const KIND_LABEL = { support: '正查', counter: '反查', verify: '口径核实' };
const STAGE_DESC = {
  摸: '用简单是非问题试探对方论点/前提/底线',
  打: '追占比/数据/举证、拉进我方例子',
  结: '当场一句话小结锚定，质询小结再 Q 一遍',
  堵: '对方跑题/回避时用打断权拉回',
};
const STAGE_ORDER = ['摸', '打', '结', '堵'];

/** 读取 backend/.env 补进 process.env（不覆盖已存在的环境变量，不写文件）。 */
function loadEnv() {
  const envFile = path.join(BACKEND_DIR, '.env');
  if (!fs.existsSync(envFile)) return;
  const raw = fs.readFileSync(envFile, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = t.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
  // 兼容直接提供 DEEPSEEK_API_KEY 的环境（无需再写 OPENAI_API_KEY）
  if (!isUsableKey(process.env.OPENAI_API_KEY) && isUsableKey(process.env.DEEPSEEK_API_KEY)) {
    process.env.OPENAI_API_KEY = process.env.DEEPSEEK_API_KEY;
    if (!process.env.OPENAI_BASE_URL) process.env.OPENAI_BASE_URL = 'https://api.deepseek.com/v1';
    if (!process.env.DEFAULT_MODEL) process.env.DEFAULT_MODEL = 'deepseek-chat';
  }
}

/** 判断 Key 是否是可用的真实 Key（排除模板占位符）。 */
function isUsableKey(key) {
  const s = String(key || '').trim();
  if (!s) return false;
  if (/^(your[-_]?api[-_]?key|your_api_key_here|sk-xxx|changeme|placeholder)/i.test(s)) return false;
  return s.length >= 8;
}

function isRealModelConfigured(env = process.env) {
  return isUsableKey(env.OPENAI_API_KEY) || isUsableKey(env.DEEPSEEK_API_KEY);
}

function searchProviderName(env = process.env) {
  const name = (env.SEARCH_PROVIDER || 'bocha').toLowerCase();
  if (name === 'tavily') return isUsableKey(env.TAVILY_API_KEY) ? 'tavily' : null;
  if (name === 'bocha') return isUsableKey(env.BOCHA_API_KEY) ? 'bocha' : null;
  return null;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function nowStamp() {
  const d = new Date();
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/* ---------------- 终端显示辅助 ---------------- */

function makeStyle(enabled) {
  const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    blue: wrap('34'),
    magenta: wrap('35'),
    cyan: wrap('36'),
    gray: wrap('90'),
  };
}

function charWidth(ch) {
  const code = ch.codePointAt(0);
  if (code === undefined) return 0;
  if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0;
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff)
  ) return 2;
  return 1;
}

function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/\x1b\[[0-9;]*m/g, '');
}

function displayWidth(s) {
  let w = 0;
  for (const ch of stripAnsi(String(s))) w += charWidth(ch);
  return w;
}

function padEnd(s, width) {
  const str = String(s);
  const diff = width - displayWidth(str);
  return diff > 0 ? str + ' '.repeat(diff) : str;
}

function padStart(s, width) {
  const str = String(s);
  const diff = width - displayWidth(str);
  return diff > 0 ? ' '.repeat(diff) + str : str;
}

/** 按显示宽度折行（保留显式换行）。 */
function wrapText(text, width = 88) {
  const out = [];
  for (const raw of String(text == null ? '' : text).split(/\r?\n/)) {
    if (raw === '') { out.push(''); continue; }
    let line = '';
    let w = 0;
    for (const ch of raw) {
      const cw = charWidth(ch);
      if (w + cw > width && line) {
        out.push(line);
        line = '';
        w = 0;
      }
      line += ch;
      w += cw;
    }
    out.push(line);
  }
  return out;
}

function bar(score, width = 18) {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  const filled = Math.round((s / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

/** 生成两列对齐列表：rows = [[label, value], ...] */
function kvLines(rows, { labelWidth = 12, width = 88 } = {}) {
  const lines = [];
  for (const [label, value] of rows) {
    const wrapped = wrapText(value, Math.max(20, width - labelWidth - 2));
    lines.push(`${padEnd(label, labelWidth)}  ${wrapped[0] || ''}`);
    for (const cont of wrapped.slice(1)) lines.push(`${' '.repeat(labelWidth)}  ${cont}`);
  }
  return lines;
}

function table(headers, rows, { width = 88 } = {}) {
  const cols = headers.length;
  const all = [headers, ...rows];
  const widths = new Array(cols).fill(0);
  for (const row of all) {
    for (let i = 0; i < cols; i++) widths[i] = Math.max(widths[i], Math.min(displayWidth(row[i] == null ? '' : row[i]), 40));
  }
  // 总宽超限时压缩最后一列
  const total = widths.reduce((a, b) => a + b, 0) + 3 * (cols - 1);
  if (total > width && cols > 1) {
    const excess = total - width;
    widths[cols - 1] = Math.max(8, widths[cols - 1] - excess);
  }
  const fmt = (row) => row.map((c, i) => {
    const s = String(c == null ? '' : c);
    const w = displayWidth(s);
    if (w <= widths[i]) return padEnd(s, widths[i]);
    // 截断
    let out = '';
    let acc = 0;
    for (const ch of s) {
      const cw = charWidth(ch);
      if (acc + cw > widths[i] - 1) break;
      out += ch;
      acc += cw;
    }
    return out + '…' + ' '.repeat(Math.max(0, widths[i] - acc - 1));
  }).join(' | ');
  return [fmt(headers), widths.map(w => '─'.repeat(w)).join('─┼─'), ...rows.map(fmt)];
}

function jsonOut(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function shortId(id, n = 8) {
  const s = String(id || '');
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function shortTitle(s, n = 34) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return displayWidth(t) > n ? `${t.slice(0, Math.max(4, n - 1))}…` : t;
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 布尔开关（不吞下一个参数）：其余 --key 一律按「--key value」解析。 */
const BOOLEAN_FLAGS = new Set([
  'mock', 'json', 'no-color', 'help', 'compact', 'verbose', 'verified', 'full',
  'short', 'export', 'review', 'unverify', 'color', 'quiet', 'plain',
]);

/** 解析 --key value / --flag 形式；位置参数放 positional。 */
function parseArgs(argv) {
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        opts[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (BOOLEAN_FLAGS.has(key) || next === undefined || next.startsWith('--')) {
          opts[key] = true;
        } else {
          opts[key] = next;
          i++;
        }
      }
    } else if (a.startsWith('-') && a.length === 2) {
      opts[a.slice(1)] = true;
    } else {
      positional.push(a);
    }
  }
  return { opts, positional };
}

module.exports = {
  WORKBENCH_DIR,
  REPO_ROOT,
  BACKEND_DIR,
  DATA_DIR,
  WORKBENCH_HOME,
  OUT_DIR,
  PREP_DATA_FILE,
  WORKBENCH_STATE_FILE,
  WORKBENCH_DEBATES_DIR,
  SIDE_LABEL,
  FORMATS,
  MATERIAL_TYPES,
  CRED_LABEL,
  CRED_ORDER,
  ADVANTAGE_LABEL,
  DEBATE_TYPES,
  LEVELS,
  PRIORITY_LABEL,
  OPP_PRIORITY_LABEL,
  STAGE_LABEL,
  STAGE_DESC,
  STAGE_ORDER,
  KIND_LABEL,
  loadEnv,
  isUsableKey,
  isRealModelConfigured,
  searchProviderName,
  ensureDir,
  nowStamp,
  makeStyle,
  charWidth,
  displayWidth,
  stripAnsi,
  padEnd,
  padStart,
  wrapText,
  bar,
  kvLines,
  table,
  jsonOut,
  shortId,
  shortTitle,
  formatTime,
  parseArgs,
};
