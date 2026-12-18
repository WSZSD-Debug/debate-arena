// 竞技场前端公共工具：状态 / 持方 / 时间 / 列表合并 / 剪贴板 / 昵称存储等纯函数。
// 只被 arena 模块内部引用，不依赖任何其它业务模块。

export const STATUS_META = {
  ready: { label: '准备中', tone: 'ready' },
  running: { label: '进行中', tone: 'running' },
  finished: { label: '已结束', tone: 'finished' },
};

export const TOOL_LABELS = {
  web_search: '联网搜索',
  search_library: '检索资料库',
};

export const REACTION_META = [
  { type: 'affirmative', label: '正方加油', short: '正方', icon: 'flame', floater: '🔥', tone: 'affirmative' },
  { type: 'negative', label: '反方加油', short: '反方', icon: 'bolt', floater: '⚡', tone: 'negative' },
  { type: 'applause', label: '精彩', short: '精彩', icon: 'sparkles', floater: '👏', tone: 'applause' },
];

export const REACTION_TYPES = REACTION_META.map(r => r.type);

export function isKnownReaction(type) {
  return REACTION_TYPES.includes(type);
}

export function normalizeStatus(status) {
  return status === 'running' || status === 'finished' ? status : 'ready';
}

export function statusMeta(status) {
  return STATUS_META[normalizeStatus(status)] || STATUS_META.ready;
}

const CN_NUMS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

/** 从 live / record / round_start 数据推断持方（兼容 positionId、中文辩位、record.position）。 */
export function resolveSide(source = {}) {
  const text = `${source?.positionId || ''} ${source?.position || ''} ${source?.speaker || ''}`.toLowerCase();
  if (/affirmative|正方|正[一二三四五六七八九十]/.test(text)) return 'affirmative';
  if (/negative|反方|反[一二三四五六七八九十]/.test(text)) return 'negative';
  return null;
}

/** 由赛制 position id（如 affirmative_1）推导中文辩位（正方一辩）。 */
export function positionLabelFromId(positionId) {
  const m = /^(affirmative|negative)_(\d+)$/i.exec(String(positionId || '').trim());
  if (!m) return '';
  const side = m[1].toLowerCase() === 'affirmative' ? '正方' : '反方';
  const n = Number(m[2]);
  return `${side}${CN_NUMS[n - 1] || n}辩`;
}

export function sideLabel(side) {
  if (side === 'affirmative') return '正方';
  if (side === 'negative') return '反方';
  return '发言';
}

export function formatClock(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function formatRoomTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hh}:${mm}`;
}

export function formatUpdatedAt(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function normalizeReactions(raw) {
  return {
    affirmative: toCount(raw?.affirmative),
    negative: toCount(raw?.negative),
    applause: toCount(raw?.applause),
  };
}

export function normalizePoll(raw) {
  const affirmative = toCount(raw?.affirmative);
  const negative = toCount(raw?.negative);
  const roundNum = Number(raw?.round);
  const round = Number.isFinite(roundNum) && roundNum > 0 ? Math.floor(roundNum) : 1;
  const total = Math.max(toCount(raw?.total), affirmative + negative);
  return { round, affirmative, negative, total };
}

export function votePercent(part, total) {
  const p = toCount(part);
  const t = toCount(total);
  if (!t) return 0;
  return Math.round((p / t) * 100);
}

function roundValue(item) {
  const n = Number(item?.round);
  return Number.isFinite(n) ? n : null;
}

/** 按 round 升序整理发言记录（无 round 的保持原顺序排在后面）。 */
export function sortHistory(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((record, index) => ({ record, index }))
    .sort((a, b) => {
      const ra = roundValue(a.record);
      const rb = roundValue(b.record);
      if (ra != null && rb != null && ra !== rb) return ra - rb;
      if (ra != null && rb == null) return -1;
      if (ra == null && rb != null) return 1;
      return a.index - b.index;
    })
    .map(({ record }) => record);
}

/** 追加/替换一条发言记录（按 round 去重），保证 round_end 与 snapshot 不会重复。 */
export function mergeSpeechRecord(list, record) {
  if (!record || typeof record !== 'object') return list;
  const round = roundValue(record);
  if (round != null) {
    const idx = list.findIndex(item => roundValue(item) === round);
    if (idx !== -1) {
      const next = list.slice();
      next[idx] = { ...list[idx], ...record };
      return sortHistory(next);
    }
  }
  return sortHistory([...list, record]);
}

/** 追加/替换一条聊天（按 id 去重；保留最近 100 条）。 */
export function mergeChatMessage(list, message) {
  if (!message || typeof message !== 'object') return list;
  const base = Array.isArray(list) ? list : [];
  const id = message.id;
  let next;
  if (id != null) {
    next = base.some(m => m.id === id)
      ? base.map(m => (m.id === id ? { ...m, ...message } : m))
      : [...base, message];
  } else {
    const key = `${message.viewerId || ''}|${message.at || ''}|${message.text || ''}`;
    const keyOf = m => `${m.viewerId || ''}|${m.at || ''}|${m.text || ''}`;
    next = base.some(m => keyOf(m) === key)
      ? base.map(m => (keyOf(m) === key ? { ...m, ...message } : m))
      : [...base, message];
  }
  return next.slice(-100);
}

/* ===== 本地存储：昵称与兜底 viewerId ===== */

export const VIEWER_NAME_KEY = 'debate_viewer_name';

export function readStoredViewerName() {
  try {
    return String(localStorage.getItem(VIEWER_NAME_KEY) || '').trim().slice(0, 20);
  } catch {
    return '';
  }
}

export function writeStoredViewerName(name) {
  try {
    const value = String(name || '').trim().slice(0, 20);
    if (value) localStorage.setItem(VIEWER_NAME_KEY, value);
  } catch {
    // 隐私模式等场景下忽略存储失败
  }
}

export function randomViewerId() {
  return `v_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

/** 昵称规范化：trim + 截断 20 字；空值回落默认「观众」。 */
export function normalizeName(name, fallback = '观众') {
  const value = String(name || '').trim().slice(0, 20);
  return value || fallback;
}

/** 复制文本：优先 Clipboard API，失败回退到临时 textarea + execCommand。 */
export async function copyText(text) {
  const value = String(text || '');
  if (!value) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // 继续走兜底方案
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, value.length);
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
