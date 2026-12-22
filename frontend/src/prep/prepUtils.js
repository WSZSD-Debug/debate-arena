/**
 * 备赛工作台通用工具：常量、本地持久化、格式化、开赛资料映射。
 * 只依赖浏览器标准能力；不引入任何第三方库。
 */

/* ============================ 枚举与文案 ============================ */

export const SIDE_OPTIONS = [
  { value: 'affirmative', label: '正方', short: '正' },
  { value: 'negative', label: '反方', short: '反' },
  { value: 'both', label: '双持方', short: '双' },
];

export const FORMAT_OPTIONS = ['华辩', '新国辩', '奥瑞冈', '其他'];

export const DEBATE_TYPE_OPTIONS = [
  { value: 'auto', label: '自动判断' },
  { value: 'value', label: '价值辩' },
  { value: 'policy', label: '政策辩' },
];

export const DEBATE_TYPE_LABELS = { auto: '自动判断', value: '价值辩', policy: '政策辩' };

export const MATERIAL_TYPE_OPTIONS = ['统计数据', '学术研究', '新闻事件', '政策法规', '典型案例', '网页检索', '其他'];

export const PRIORITY_LABELS = { core: '核心论点', support: '支撑论点', reserve: '备用论点' };

export const OPPOSING_PRIORITY_LABELS = { must: '必须回应', should: '应该回应', 'can-concede': '可以让步' };

export const ARENA_STATUS_LABELS = { ready: '准备中', running: '进行中', finished: '已结束' };

export const TAB_META = [
  { id: 'guide', label: '智能引导', icon: 'compass' },
  { id: 'outline', label: '论点提纲', icon: 'layers' },
  { id: 'evidence', label: '证据检索', icon: 'search' },
  { id: 'materials', label: '共享资料', icon: 'folder' },
  { id: 'validation', label: '培训验证', icon: 'chart' },
];

export const TAB_LABELS = TAB_META.reduce((acc, item) => {
  acc[item.id] = item.label;
  return acc;
}, {});

export const LEVEL_TONE = {
  起步: 'amber',
  成形: 'blue',
  扎实: 'teal',
  可上场: 'green',
};

/** 五维评分（setup / framework / research / clash / drill）：tone 按维度 key 映射，drill 用青色。 */
export const DIMENSION_TONE = {
  setup: 'blue',
  framework: 'violet',
  research: 'teal',
  clash: 'amber',
  drill: 'cyan',
};

/** 维度文案兜底：guide.dimensions 缺失/旧数据时用于权重说明等展示 */
export const DIMENSION_LABEL_FALLBACK = {
  setup: '辩题设定',
  framework: '拆题立论',
  research: '资料证据',
  clash: '攻防质询',
  drill: '辩位演练',
};

/** 五维默认权重（仅当 guide.meta.weights 缺失时的兜底；正常从 guide.meta.weights 读取） */
export const DEFAULT_DIMENSION_WEIGHTS = {
  setup: 0.1,
  framework: 0.3,
  research: 0.2,
  clash: 0.25,
  drill: 0.15,
};

/**
 * 从 guide 中读取五维权重（guide.meta.weights 优先，缺失时用 guide.dimensions[].weight 或默认值）。
 * 返回 [{ key, label, weight }]，weight 为 0–1 小数；无任何权重时返回 []。
 */
export function dimensionWeightsOf(guide) {
  const dimensions = Array.isArray(guide?.dimensions) ? guide.dimensions : [];
  const metaWeights = guide?.meta && typeof guide.meta.weights === 'object' ? guide.meta.weights : null;
  const fromDims = new Map();
  for (const dim of dimensions) {
    if (!dim || !dim.key) continue;
    const w = Number(dim.weight);
    if (Number.isFinite(w)) fromDims.set(dim.key, w);
  }
  const keys = [];
  const pushKey = (key) => {
    if (key && !keys.includes(key)) keys.push(key);
  };
  if (metaWeights) Object.keys(metaWeights).forEach(pushKey);
  fromDims.forEach((_, key) => pushKey(key));
  if (keys.length === 0) return [];
  return keys.map((key) => {
    const dim = dimensions.find((d) => d && d.key === key);
    const rawMeta = metaWeights ? Number(metaWeights[key]) : Number.NaN;
    const rawDim = fromDims.has(key) ? fromDims.get(key) : Number.NaN;
    const weight = Number.isFinite(rawMeta) ? rawMeta : Number.isFinite(rawDim) ? rawDim : DEFAULT_DIMENSION_WEIGHTS[key] ?? 0;
    return {
      key,
      label: dim?.label || DIMENSION_LABEL_FALLBACK[key] || key,
      weight,
    };
  });
}

/** 权重说明文本，如「5 个维度加权：辩题设定 10% · 拆题立论 30% · …」；无数据返回 '' */
export function dimensionWeightsText(guide) {
  const list = dimensionWeightsOf(guide);
  if (list.length === 0) return '';
  const parts = list.map((item) => `${item.label} ${Math.round(item.weight * 100)}%`);
  return `${list.length} 个维度加权：${parts.join(' · ')}`;
}

/* ============================ 本地持久化（prep_*） ============================ */

export const LS_KEYS = {
  memberId: 'prep_member_id',
  memberName: 'prep_member_name',
  currentRoom: 'prep_current_room',
};

function readLS(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLS(key, value) {
  try {
    if (value === null || value === undefined || value === '') window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(value));
  } catch {
    // 隐私模式/配额不足时静默降级：仅本次会话内生效
  }
}

export function randomHex(length = 10) {
  const chars = 'abcdef0123456789';
  let out = '';
  try {
    const buf = new Uint8Array(length);
    window.crypto.getRandomValues(buf);
    for (let i = 0; i < length; i += 1) out += chars[buf[i] % chars.length];
  } catch {
    for (let i = 0; i < length; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/** 首次使用生成 memberId 与默认昵称（辩手 + 随机两位），之后从 localStorage 恢复。 */
export function ensureMemberIdentity() {
  let memberId = readLS(LS_KEYS.memberId);
  if (!memberId || !/^m_[a-z0-9]+$/i.test(memberId)) {
    memberId = `m_${randomHex(10)}`;
    writeLS(LS_KEYS.memberId, memberId);
  }
  let memberName = readLS(LS_KEYS.memberName);
  if (!memberName || !memberName.trim()) {
    memberName = `辩手${10 + Math.floor(Math.random() * 90)}`;
    writeLS(LS_KEYS.memberName, memberName);
  }
  return { memberId, memberName: memberName.trim().slice(0, 20) };
}

export function saveMemberName(name) {
  writeLS(LS_KEYS.memberName, name);
}

export function readCurrentRoomId() {
  return readLS(LS_KEYS.currentRoom) || '';
}

export function saveCurrentRoomId(roomId) {
  writeLS(LS_KEYS.currentRoom, roomId || '');
}

/* ============================ 展示格式化 ============================ */

const pad2 = (n) => String(n).padStart(2, '0');

/** MM-DD HH:mm；无效时间返回空串 */
export function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** YYYY-MM-DD HH:mm */
export function formatFullTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** HH:mm，用于“已同步”提示 */
export function formatClock(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function clamp(value, min, max) {
  const n = Number(value);
  if (Number.isNaN(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** 0–1 的比例 → 百分比文本，如 0.6667 → 66.7% */
export function formatPercent(ratio) {
  const pct = clamp(ratio, 0, 1) * 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** 0–100 的分数 → 保留 1 位小数（整数不显示 .0） */
export function formatScore(value) {
  const n = Number(value);
  if (Number.isNaN(n)) return '0';
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** 与 guide 一致的分档：<30 起步，<60 成形，<80 扎实，≥80 可上场 */
export function levelOfScore(score) {
  const n = Number(score) || 0;
  if (n < 30) return '起步';
  if (n < 60) return '成形';
  if (n < 80) return '扎实';
  return '可上场';
}

export function levelTone(level) {
  return LEVEL_TONE[level] || 'blue';
}

export function sideLabel(side) {
  return SIDE_OPTIONS.find((s) => s.value === side)?.label || side || '未设置';
}

export function sideShort(side) {
  return SIDE_OPTIONS.find((s) => s.value === side)?.short || '?';
}

export function debateTypeLabel(type) {
  return DEBATE_TYPE_LABELS[type] || '自动判断';
}

export function debateStatusLabel(status) {
  return ARENA_STATUS_LABELS[status] || status || '未知状态';
}

export function priorityLabel(priority) {
  return PRIORITY_LABELS[priority] || priority || '论点';
}

export function opposingPriorityLabel(priority) {
  return OPPOSING_PRIORITY_LABELS[priority] || priority || '待评估';
}

export function truncate(text, max = 80) {
  const s = String(text || '');
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…`;
}

/** 取昵称首字作为头像文字（兼容中文与 emoji） */
export function initialOf(name) {
  const chars = Array.from(String(name || '').trim());
  return (chars[0] || '?').toUpperCase();
}

const AVATAR_TONES = ['teal', 'blue', 'violet', 'amber', 'rose'];
const AVATAR_TONE_CLASS = { teal: 'prep-avatar-teal', blue: 'prep-avatar-blue', violet: 'prep-avatar-violet', amber: 'prep-avatar-amber', rose: 'prep-avatar-rose' };

/** 根据 key 稳定分配头像配色 */
export function avatarTone(key) {
  const s = String(key || '');
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function avatarClass(key) {
  return AVATAR_TONE_CLASS[avatarTone(key)] || 'prep-avatar-teal';
}

/** 只允许 http(s) 链接，避免 javascript: 等危险协议 */
export function safeHttpUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

export function hostOf(url) {
  const safe = safeHttpUrl(url);
  if (!safe) return '';
  try {
    return new URL(safe).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/** 标签输入解析：中英文逗号、顿号、分号、空白均可分隔；去重保序 */
export function parseTags(input) {
  const seen = new Set();
  const out = [];
  for (const raw of String(input || '').split(/[,，、;；\s]+/)) {
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

/** 共享资料排序：置顶优先，其次按创建时间倒序（不修改原数组） */
export function sortMaterials(materials) {
  const list = Array.isArray(materials) ? materials : [];
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });
}

/* ============================ 培训校准：培训口径标签 ============================ */

/** 逻辑链三要求展示定义（顺序固定：充分性 → 必要性 → 清晰性） */
export const LOGIC_CHAIN_FIELDS = [
  { key: 'sufficiency', label: '充分性', hint: '正着说通：前提为什么足以推出主张？' },
  { key: 'necessity', label: '必要性', hint: '反着说通：没有它为什么就不成立／对方会怎么破？' },
  { key: 'clarity', label: '清晰性', hint: '评委能一句话复述这个论点在证明什么？' },
];

/**
 * 质询阶段（摸—打—结—堵）：徽标文案、简短解释与配色 tone。
 * 后端 crossExamination[].stage ∈ '摸'|'打'|'结'|'堵'；缺失/非法 → 未分阶段。
 */
export const CROSS_STAGE_META = {
  摸: { tone: 'blue', label: '摸', short: '摸', desc: '摸：用简单是非问题试探对方论点／前提／底线；不接就换点摸。' },
  打: { tone: 'amber', label: '打', short: '打', desc: '打：追占比／数据／举证，把「有些／很多」追到多少、谁举证。' },
  结: { tone: 'teal', label: '结', short: '结', desc: '结：当场一句话小结锚定对方承认了什么，质询小结再 Q 一遍。' },
  堵: { tone: 'violet', label: '堵', short: '堵', desc: '堵：对方跑题／回避时用打断权拉回（先客气后严肃）。' },
};

/** 质询阶段归一化：仅允许 摸/打/结/堵，其余返回 ''（展示为「未分阶段」） */
export function crossStageMeta(stage) {
  const key = String(stage || '').trim();
  if (Object.prototype.hasOwnProperty.call(CROSS_STAGE_META, key)) return { key, ...CROSS_STAGE_META[key] };
  return { key: '', tone: 'muted', label: '未分阶段', short: '', desc: '' };
}

/**
 * 检索词类型（kind）：support=正查、counter=反查/数据对冲、verify=口径核实。
 * 后端非法/缺省统一视为 'support'。
 */
export const QUERY_KIND_META = {
  support: { tone: 'teal', label: '正查', desc: '正面证据：证明我方论点／证据需求的直接来源。' },
  counter: { tone: 'amber', label: '反查', desc: '数据对冲：对方可能引用的反数据、反例与口径拆解。' },
  verify: { tone: 'blue', label: '口径核实', desc: '核实原始出处、发布时间、统计口径与一手来源。' },
};

/** 检索词 kind 归一化：未知/缺省 → support */
export function queryKindMeta(kind) {
  const key = String(kind || '').trim();
  if (Object.prototype.hasOwnProperty.call(QUERY_KIND_META, key)) return { key, ...QUERY_KIND_META[key] };
  return { key: 'support', ...QUERY_KIND_META.support };
}

/** 证据需求：该建议下三类检索词的数量（缺失容错） */
export function queryKindCounts(queries) {
  const list = Array.isArray(queries) ? queries : [];
  const counts = { support: 0, counter: 0, verify: 0 };
  for (const q of list) {
    const key = queryKindMeta(q?.kind).key;
    counts[key] += 1;
  }
  return counts;
}

/* ============================ 模型配置与引导问题跳转 ============================ */

/** 顶部模型配置是否齐备。注意：即使缺失也不阻止请求（后端可能运行在 mock/演示模式）。 */
export function hasModelConfig(modelConfig) {
  if (!modelConfig || typeof modelConfig !== 'object') return false;
  return Boolean(
    String(modelConfig.apiKey || '').trim() &&
      String(modelConfig.baseURL || '').trim() &&
      String(modelConfig.model || '').trim(),
  );
}

/**
 * 模型配置缺失提示文案（空串表示配置完整）。
 * 区分“API Key 为空”与“Base URL / Model 为空（离线演示模式常见）”，避免演示时误导。
 */
export function modelConfigHint(modelConfig) {
  const cfg = modelConfig && typeof modelConfig === 'object' ? modelConfig : {};
  const hasKey = Boolean(String(cfg.apiKey || '').trim());
  const hasModel = Boolean(String(cfg.model || '').trim());
  const hasBaseURL = Boolean(String(cfg.baseURL || '').trim());
  if (hasKey && hasModel && hasBaseURL) return '';
  if (!hasKey && !hasModel && !hasBaseURL) {
    return '未检测到模型配置（API Key、Base URL、Model 均为空）。请先在页面顶部填写 API Key 并选择模型；若后端启用了离线演示模式（mock），可忽略本提示直接生成。';
  }
  if (!hasKey) {
    return '未检测到 API Key。请先在页面顶部填写 API Key 并选择模型；若后端启用了离线演示模式（mock），可忽略本提示直接生成。';
  }
  if (!hasBaseURL || !hasModel) {
    return 'Base URL 或 Model 为空（离线演示模式常见：选择「自定义」并留空即可走本地 mock）。正式使用请先在页面顶部选择模型预设或填写 Base URL / Model ID；当前仍可直接尝试生成。';
  }
  return '';
}

/**
 * 引导问题 → 最相关的标签页（后端 questions 未带 tab 字段，按 id 与语义做启发式映射）。
 * 培训校准后新增的问题 id（q-definition / q-logic-chain / q-counter-data / q-redline / q-drill 等）
 * 默认优先落到 outline；资料/检索类落到 evidence；队友/协作类落到 materials；其余留在 guide。
 * 返回 guide 表示留在总览追问即可。
 */
export function questionTargetTab(question) {
  const id = String(question?.id || '').trim().toLowerCase();
  const text = `${id} ${question?.question || ''} ${question?.why || ''}`;
  // 先按 id 兜底：协作/资料类 → materials；证据需求/缺口类 → evidence；培训口径问题 → outline
  if (/^(q-)?(material|division|team|member|invite|share)/.test(id)) return 'materials';
  if (/^(q-)?(needs|gap|research|source)/.test(id)) return 'evidence';
  if (/^(q-)?(criterion|definition|logic|mechanism|opposing|counter|red-?line|cross|drill|clash)/.test(id)) return 'outline';
  // 语义兜底（含旧版问题与未知 id）
  if (/队友|成员|共享|协作|贡献|分工|邀请/.test(text) && !/质询|辩论|模考/.test(text)) return 'materials';
  if (/证据|检索|来源|数据|案例|文献|统计|资料|核实|口径|覆盖率/.test(text) && !/对冲|反数据/.test(text)) return 'evidence';
  if (/判准|定义|拆解|逻辑链|论点|机制|质询|预判|对方|攻防|反驳|回应|战场|框架|主张|论证|底线|让步|辩位|模考|数据对冲|反数据/.test(text)) return 'outline';
  return 'guide';
}

/* ============================ 开赛资料映射 ============================ */

/**
 * 把房间共享资料映射为竞技场创建辩论所需的 materials。
 * 契约：`[{ title, content, url, origin: 'prep' }]`，content 拼上来源/贡献者说明便于辩手引用时溯源。
 * 没有正文的资料会被跳过（竞技场后端也会过滤空 content）。
 */
export function buildLaunchMaterials(room) {
  const list = Array.isArray(room?.materials) ? room.materials : [];
  return list
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => {
      const notes = [];
      if (m.authorName) notes.push(`贡献者：${m.authorName}`);
      if (m.verified) notes.push('已完成核实');
      if (m.url) notes.push(`来源链接：${m.url}`);
      const base = m.content.trim();
      const content = notes.length ? `${base}\n\n（${notes.join('；')}）` : base;
      return {
        title: String(m.title || '未命名资料').slice(0, 200),
        content,
        url: safeHttpUrl(m.url) || undefined,
        origin: 'prep',
      };
    });
}

/* ============================ 其他小工具 ============================ */

/** 给模型调用类错误补充排查提示（API Key / 模型预设 / 演示模式） */
export function withModelHint(message) {
  const base = String(message || '生成失败，请稍后重试。');
  if (/401|api[\s_-]?key|认证|鉴权|unauthorized|余额|quota/i.test(base)) {
    return `${base}（请检查页面顶部的 API Key 与模型预设是否匹配；若后端启用了演示模式/mock，可忽略此提示直接重试。）`;
  }
  return base;
}

/** 复制文本：优先 Clipboard API，失败时回退到临时 textarea；返回是否成功 */
export async function copyText(text) {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // 继续走回退方案
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 触发浏览器下载文本文件（Markdown 导出用） */
export function downloadTextFile(filename, text, mime = 'text/markdown;charset=utf-8') {
  const name = String(filename || '备赛文档.md').replace(/[\\/:*?"<>|]/g, '-');
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** 把某条资料拼成可复制的纯文本 */
export function materialToPlainText(material) {
  if (!material) return '';
  const lines = [`【${material.title || '未命名资料'}】`];
  if (material.content) lines.push(material.content);
  if (material.url) lines.push(`来源：${material.url}`);
  const meta = [];
  if (material.type) meta.push(`类型：${material.type}`);
  if (material.authorName) meta.push(`贡献者：${material.authorName}`);
  meta.push(material.verified ? '已核实' : '待核实');
  lines.push(`（${meta.join(' · ')}）`);
  return lines.join('\n');
}
