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

/** 质询阶段（三辩「摸—打—结—堵」，见 docs/calibration-spec.md §2） */
const CROSS_STAGES = ['摸', '打', '结', '堵'];
const CROSS_STAGE_LABEL = {
  摸: '摸（简单问题探前提/底线）',
  打: '打（追占比/数据/举证/机制）',
  结: '结（当场小结锚定结论）',
  堵: '堵（跑偏/回避时拉回）',
};

/** 辩位（一辩/二辩/三辩/四辩/自由辩）与别名归一 */
const POSITIONS = ['一辩', '二辩', '三辩', '四辩', '自由辩'];
const POSITION_ALIAS_MAP = {
  '一辩': '一辩', '正方一辩': '一辩', '反方一辩': '一辩', '一辩手': '一辩', '1辩': '一辩',
  'arg1': '一辩', 'arg_1': '一辩', 'first': '一辩', 'firstspeaker': '一辩',
  '二辩': '二辩', '正方二辩': '二辩', '反方二辩': '二辩', '二辩手': '二辩', '2辩': '二辩',
  'arg2': '二辩', 'arg_2': '二辩', 'second': '二辩', 'secondspeaker': '二辩',
  '三辩': '三辩', '正方三辩': '三辩', '反方三辩': '三辩', '三辩手': '三辩', '3辩': '三辩',
  'arg3': '三辩', 'arg_3': '三辩', 'third': '三辩', 'thirdspeaker': '三辩',
  '四辩': '四辩', '正方四辩': '四辩', '反方四辩': '四辩', '四辩手': '四辩', '4辩': '四辩',
  'arg4': '四辩', 'arg_4': '四辩', 'fourth': '四辩', 'fourthspeaker': '四辩',
  '自由辩': '自由辩', '自由辩论': '自由辩', '自由辩论手': '自由辩', '自由辩手': '自由辩',
  'free': '自由辩', 'freedebate': '自由辩', 'free_debate': '自由辩', 'freedebater': '自由辩',
};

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
  queriesPerSuggestion: 6,
  sourcePriority: 6,
  sourcePriorityItem: 30,
  definitions: 8,
  term: 80,
  definition: 500,
  note: 300,
  criterionMain: 300,
  criterionAlt: 6,
  criterionAltItem: 200,
  criterionDefense: 800,
  criterionOpponent: 400,
  battlefields: 10,
  battlefieldName: 80,
  battlefieldNote: 300,
  arguments: 12,
  argTitle: 120,
  argClaim: 600,
  argMechanism: 1000,
  logicChainItem: 600,
  needsPerArgument: 8,
  needDescription: 300,
  needType: 40,
  opposing: 12,
  opposingTitle: 120,
  opposingEvidence: 600,
  opposingResponse: 1000,
  counterData: 800,
  cross: 20,
  crossQuestion: 300,
  crossExpected: 500,
  crossFollowUp: 500,
  crossStage: 40,
  crossAnchor: 400,
  crossPullBack: 400,
  crossTarget: 120,
  redLines: 8,
  redLineStatement: 240,
  redLineWhy: 240,
  redLinePushBack: 240,
  concessions: 8,
  concessionItem: 160,
  concessionExchangeFor: 240,
  concessionScript: 240,
  positionPlan: 6,
  positionName: 20,
  positionFocus: 400,
  positionActions: 8,
  positionActionLen: 240,
  positionPitfalls: 6,
  positionPitfallLen: 240,
  mootRounds: 6,
  mootName: 80,
  mootGoal: 300,
  mootTasks: 8,
  mootTaskLen: 240,
  mootCheckpoints: 8,
  mootCheckpointLen: 240,
  mootRules: 10,
  mootRuleLen: 240,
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

/** 用于标题/关键词比较的文本归一化：小写、去空白与常见标点 */function normText(raw) {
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

/** 质询阶段规范化：合法枚举（摸/打/结/堵）返回原值；否则 '' */
function normalizeCrossStage(raw) {
  const s = asString(raw).trim();
  if (!s) return '';
  if (CROSS_STAGES.includes(s)) return s;
  // 兼容模型写「摸阶段」「第1步：摸」等带修饰的形式：仅当恰好出现一个阶段字时才接受
  const hits = CROSS_STAGES.filter(st => s.includes(st));
  return hits.length === 1 ? hits[0] : '';
}

/**
 * 辩位别名归一：正方一辩/反方一辩/一辩/自由辩论/arg1.. → 一辩/二辩/三辩/四辩/自由辩。
 * 认不出返回 ''。
 */
function normalizePosition(raw) {
  const s = asString(raw).trim();
  if (!s) return '';
  if (POSITIONS.includes(s)) return s;
  const compact = s.replace(/\s+/g, '').toLowerCase();
  if (POSITION_ALIAS_MAP[compact]) return POSITION_ALIAS_MAP[compact];
  if (compact.includes('自由辩')) return '自由辩';
  const hits = POSITIONS.filter(p => p !== '自由辩' && compact.includes(p));
  return hits.length === 1 ? hits[0] : '';
}

/** 枚举规范化：在允许列表中返回原值，否则返回 fallback */
function pickEnum(raw, allowed, fallback = '') {
  return allowed.includes(raw) ? raw : fallback;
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
  CROSS_STAGES,
  CROSS_STAGE_LABEL,
  POSITIONS,
  POSITION_ALIAS_MAP,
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
  normalizeCrossStage,
  normalizePosition,
  pickEnum,
};
