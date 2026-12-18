/**
 * 备赛模块的常量、枚举与通用小工具。
 * 与 docs/dev-contract.md 第 2 节保持一致；枚举/长度限制集中在这里，便于路由与测试统一引用。
 */
const crypto = require('crypto');
const { PrepError } = require('./errors');

const SIDES = ['affirmative', 'negative', 'both'];
const SIDE_LABEL = { affirmative: '正方', negative: '反方', both: '双持方' };
const SIDE_DESC = {
  affirmative: '正方（支持辩题主张）',
  negative: '反方（反对辩题主张）',
  both: '双持方（正反两方都要准备）',
};

const FORMATS = ['华辩', '新国辩', '奥瑞冈', '其他'];

const DEBATE_TYPES = ['value', 'policy', 'auto'];
const DEBATE_TYPE_LABEL = {
  value: '价值辩',
  policy: '政策辩',
  auto: '自动判定（由模型判断价值辩或政策辩）',
};

/** 资料类型：与契约 2.1 的取值一致 */
const MATERIAL_TYPES = ['统计数据', '学术研究', '新闻事件', '政策法规', '典型案例', '网页检索', '其他'];
const CREDIBILITY = ['high', 'medium', 'low', 'unverified'];
const CREDIBILITY_LABEL = { high: '高', medium: '中', low: '低', unverified: '待核实' };

const ARG_PRIORITIES = ['core', 'support', 'reserve'];
const ARG_PRIORITY_LABEL = { core: '核心', support: '支撑', reserve: '储备' };
const OPP_PRIORITIES = ['must', 'should', 'can-concede'];
const OPP_PRIORITY_LABEL = { must: '必须回应', should: '应当回应', 'can-concede': '可以让步' };
const ADVANTAGES = ['ours', 'theirs', 'neutral'];
const ADVANTAGE_LABEL = { ours: '我方优势', theirs: '对方优势', neutral: '均势' };

/** 字符串/数组上限（契约 2.2 通用校验）。超限策略：房间字段 400；资料/提纲字段截断。 */
const LIMITS = {
  topic: 200,
  roomName: 40,
  memberName: 40,
  memberId: 80,
  materialTitle: 200,
  materialContent: 8000,
  materialUrl: 500,
  materialTags: 8,
  materialTagLen: 20,
  materialTypeLen: 40,
  materials: 200,
  comments: 100,
  commentText: 300,
  query: 120,
  suggestionQuery: 120,
  suggestionPurpose: 120,
  suggestionCounter: 300,
  suggestionTips: 300,
  suggestions: 24,
  queriesPerSuggestion: 5,
  sourcePriority: 6,
  sourcePriorityItem: 30,
  definitions: 8,
  term: 80,
  definition: 500,
  note: 300,
  criterionMain: 300,
  criterionAlt: 6,
  criterionAltItem: 200,
  battlefields: 10,
  battlefieldName: 80,
  battlefieldNote: 300,
  arguments: 12,
  argTitle: 120,
  argClaim: 600,
  argMechanism: 1000,
  needsPerArgument: 8,
  needDescription: 300,
  needType: 40,
  opposing: 12,
  opposingTitle: 120,
  opposingEvidence: 600,
  opposingResponse: 1000,
  cross: 20,
  crossQuestion: 300,
  crossExpected: 500,
  crossFollowUp: 500,
  validationReports: 20,
  idLen: 64,
  name: 100,
  eventText: 200,
};

/** 提示词上下文长度上限（控制 token） */
const PROMPT_LIMITS = {
  materialsChars: 4000,
  materialsItems: 12,
  materialSnippet: 220,
  existingChars: 2200,
};

function randomHex(bytes = 4) {
  return crypto.randomBytes(bytes).toString('hex');
}

/** 生成带前缀的业务 ID，如 prep_ab12cd34、mat_...、arg_... */
function makeId(prefix, bytes = 5) {
  return `${prefix}_${randomHex(bytes)}`;
}

function asString(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function truncate(value, max) {
  const s = asString(value);
  return s.length > max ? s.slice(0, max) : s;
}

/** trim 后截断，用于模型输出/用户输入长度保护 */
function cleanText(value, max) {
  const s = asString(value).replace(/\r\n/g, '\n').trim();
  return max ? truncate(s, max) : s;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function round1(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10) / 10;
}

function round3(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function nowIso() {
  return new Date().toISOString();
}

/** 深拷贝（数据均为纯 JSON 结构） */
function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

/**
 * URL 规范化 key：用于「按 url 去重」与「引用可追溯」比较。
 * - http/https：协议 + 小写 host + 去尾斜杠 path + 查询串（忽略 hash）
 * - 其它字符串：去尾斜杠后小写（仅作兜底比较，不用于展示）
 */
function canonicalUrl(raw) {
  const s = asString(raw).trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return s.replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * 校验并规范化 http(s) URL。
 * @returns {string} 空字符串表示未填写；合法返回 trim 后的原串；非法返回 null。
 */
function parseHttpUrl(raw) {
  const s = asString(raw).trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return s;
  } catch {
    // fallthrough
  }
  return null;
}

/** 用于标题/关键词比较的文本归一化：小写、去空白与常见标点 */
function normText(raw) {
  return asString(raw)
    .toLowerCase()
    .replace(/[\s\u3000·,，。.、:：;；!！?？'"“”‘’()（）\[\]【】《》<>〈〉\-—_/\\|]+/g, '');
}

/**
 * 标签规范化：接受数组或逗号/顿号分隔的字符串；去空、去重、每个 ≤20 字、最多 8 个。
 * 超限截断（不报错）；类型明显非法时 400。
 */
function normalizeTags(input) {
  if (input == null) return [];
  let list;
  if (Array.isArray(input)) list = input;
  else if (typeof input === 'string') list = input.split(/[,，、;；\n]+/);
  else throw new PrepError(400, '标签格式不合法，应为字符串数组');
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const tag = truncate(asString(item).trim(), LIMITS.materialTagLen);
    if (!tag) continue;
    if (out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= LIMITS.materialTags) break;
  }
  return out;
}

/** 生成 6 位邀请码（大写字母 + 数字，去掉易混的 0/O/1/I） */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode() {
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  return code;
}

module.exports = {
  SIDES,
  SIDE_LABEL,
  SIDE_DESC,
  FORMATS,
  DEBATE_TYPES,
  DEBATE_TYPE_LABEL,
  MATERIAL_TYPES,
  CREDIBILITY,
  CREDIBILITY_LABEL,
  ARG_PRIORITIES,
  ARG_PRIORITY_LABEL,
  OPP_PRIORITIES,
  OPP_PRIORITY_LABEL,
  ADVANTAGES,
  ADVANTAGE_LABEL,
  LIMITS,
  PROMPT_LIMITS,
  randomHex,
  makeId,
  makeCode,
  asString,
  truncate,
  cleanText,
  isPlainObject,
  round1,
  round3,
  clamp,
  nowIso,
  clone,
  canonicalUrl,
  parseHttpUrl,
  normText,
  normalizeTags,
};
