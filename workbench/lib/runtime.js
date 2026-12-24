/**
 * 终端备赛工作台 · 运行时（组合层）
 *
 * 复用现有模块，不修改备赛域与竞技场域的解耦关系：
 * - 备赛：backend/src/prep（房间 / 提纲 / 检索建议 / 共享资料 / 验证 / 导出）
 * - 实战：backend/src/services/debateEngine（模拟开赛：模型辩手逐轮发言、检索资料、引用校验）
 *
 * 本模块只做编排与本地持久化（工作台状态、模拟辩论记录、复盘笔记），不把任何 Key 写入文件。
 */
const fs = require('fs');
const path = require('path');

const {
  PREP_DATA_FILE,
  WORKBENCH_STATE_FILE,
  WORKBENCH_DEBATES_DIR,
  OUT_DIR,
  REPO_ROOT,
  BACKEND_DIR,
  MATERIAL_TYPES,
  ensureDir,
  nowStamp,
  formatTime,
  isUsableKey,
} = require('./common');
const { resolveRuntime, publicRuntimeInfo } = require('./config');
const { createPrepService } = require(path.join(BACKEND_DIR, 'src', 'prep'));
const { DebateEngine } = require(path.join(BACKEND_DIR, 'src', 'services', 'debateEngine'));

class WorkbenchError extends Error {
  constructor(message, extra) {
    super(message);
    this.name = 'WorkbenchError';
    this.extra = extra;
  }
}

/* ---------------- 模拟开赛预设 ---------------- */

const ROUND_PRESETS = {
  quick: {
    label: '快速对练（2 轮）',
    desc: '正方一辩立论 → 反方一辩立论：先检验定义、判准与首轮交锋',
    rounds: [
      { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
      { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
    ],
  },
  standard: {
    label: '标准对练（4 轮）',
    desc: '一辩立论 + 二辩质询/驳论：检验判准防御、数据对冲与攻防预判',
    rounds: [
      { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
      { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
      { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
      { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
    ],
  },
  full: {
    label: '全真对练（8 轮）',
    desc: '正反双方一至四辩完整流程：立论、质询、辩驳、总结',
    rounds: [
      { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
      { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
      { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
      { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
      { position: 'affirmative_3', styleId: 'generic_aggressive', timeLimit: 300 },
      { position: 'negative_3', styleId: 'generic_aggressive', timeLimit: 300 },
      { position: 'affirmative_4', styleId: 'generic_defensive', timeLimit: 300 },
      { position: 'negative_4', styleId: 'generic_defensive', timeLimit: 300 },
    ],
  },
};

function resolveRounds({ preset, rounds, timeLimit } = {}) {
  let key = String(preset || 'standard').toLowerCase();
  if (!ROUND_PRESETS[key]) {
    throw new WorkbenchError(`未知的模拟预设「${preset}」；可选：quick / standard / full`);
  }
  let list = ROUND_PRESETS[key].rounds.map(r => ({ ...r }));
  const n = Number(rounds);
  if (Number.isFinite(n) && n > 0) {
    const all = ROUND_PRESETS.full.rounds;
    list = all.slice(0, Math.min(Math.max(Math.floor(n), 1), all.length)).map(r => ({ ...r }));
    key = `custom-${list.length}`;
  }
  if (Number.isFinite(Number(timeLimit)) && Number(timeLimit) > 0) {
    list = list.map(r => ({ ...r, timeLimit: Math.floor(Number(timeLimit)) }));
  }
  return { key, list, label: ROUND_PRESETS[key]?.label || `自定义对练（${list.length} 轮）` };
}

/* ---------------- 工作台状态 ---------------- */

function emptyState() {
  return {
    version: 1,
    currentRoomId: null,
    identityByRoom: {},
    lastDebateByRoom: {},
    notesByRoom: {},
  };
}

function loadState(file) {
  try {
    if (!fs.existsSync(file)) return emptyState();
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return emptyState();
    const parsed = JSON.parse(raw);
    return { ...emptyState(), ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch (e) {
    return emptyState();
  }
}

function saveState(file, state) {
  try {
    ensureDir(path.dirname(file));
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    throw new WorkbenchError(`无法保存工作台状态（${file}）：${e.message}`);
  }
}

/* ---------------- 引用解析（序号或 ID/前缀） ---------------- */

function refMatches(id, ref) {
  const s = String(ref || '').trim();
  if (!s) return false;
  return id === s || id.startsWith(s);
}

function resolveArgument(room, ref) {
  const args = room.dossier?.arguments || [];
  if (ref === undefined || ref === null || String(ref).trim() === '') return null;
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {
    const i = Number(s) - 1;
    if (i >= 0 && i < args.length) return args[i];
    throw new WorkbenchError(`论点序号 ${s} 超出范围（共 ${args.length} 个论点）`);
  }
  const hit = args.find(a => a && refMatches(a.id, s));
  if (!hit) throw new WorkbenchError(`找不到论点「${ref}」，可先用 outline 查看论点与序号`);
  return hit;
}

function flatNeeds(room) {
  const out = [];
  for (const a of room.dossier?.arguments || []) {
    for (const n of a.evidenceNeeds || []) out.push({ ...n, argumentId: a.id, argumentTitle: a.title });
  }
  return out;
}

function resolveNeed(room, ref) {
  if (ref === undefined || ref === null || String(ref).trim() === '') return null;
  const needs = flatNeeds(room);
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {
    const i = Number(s) - 1;
    if (i >= 0 && i < needs.length) return needs[i];
    throw new WorkbenchError(`证据需求序号 ${s} 超出范围（共 ${needs.length} 项）`);
  }
  const hit = needs.find(n => refMatches(n.id, s));
  if (!hit) throw new WorkbenchError(`找不到证据需求「${ref}」，可先用 outline 查看`);
  return hit;
}

function resolveSuggestion(room, ref) {
  const list = room.dossier?.evidenceSuggestions || [];
  if (ref === undefined || ref === null || String(ref).trim() === '') return null;
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {
    const i = Number(s) - 1;
    if (i >= 0 && i < list.length) return list[i];
    throw new WorkbenchError(`检索建议序号 ${s} 超出范围（共 ${list.length} 条）`);
  }
  const hit = list.find(x => x && refMatches(x.id, s));
  if (!hit) throw new WorkbenchError(`找不到检索建议「${ref}」，可先用 suggestions 查看`);
  return hit;
}

function findMaterial(room, ref) {
  const mats = room.materials || [];
  if (ref === undefined || ref === null || String(ref).trim() === '') {
    throw new WorkbenchError('缺少资料序号或 ID（先用 materials 查看列表）');
  }
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) {
    const i = Number(s) - 1;
    if (i >= 0 && i < mats.length) return mats[i];
    throw new WorkbenchError(`资料序号 ${s} 超出范围（共 ${mats.length} 条）`);
  }
  const hit = mats.find(m => m && refMatches(m.id, s));
  if (!hit) throw new WorkbenchError(`找不到资料「${ref}」，可先用 materials 查看列表`);
  return hit;
}

function splitTags(value) {
  if (Array.isArray(value)) return value.map(t => String(t).trim()).filter(Boolean);
  return String(value || '')
    .split(/[,，、;；]/)
    .map(t => t.trim())
    .filter(Boolean);
}

/** 资料类型别名归一（方便终端输入；最终仍落库为合法类型）。 */
const MATERIAL_TYPE_ALIASES = {
  报告: '其他', 权威报告: '其他', 年度报告: '其他', 行业报告: '其他', 调研报告: '其他',
  论文: '学术研究', 研究: '学术研究', 期刊: '学术研究', 学术论文: '学术研究',
  新闻: '新闻事件', 媒体报道: '新闻事件', 报道: '新闻事件',
  政策: '政策法规', 法规: '政策法规', 政策文件: '政策法规', 政府文件: '政策法规',
  案例: '典型案例', 事例: '典型案例',
  网页: '网页检索', 检索: '网页检索', 网络: '网页检索',
  统计: '统计数据', 数据: '统计数据', 统计公报: '统计数据', 官方统计: '统计数据',
};

function normalizeMaterialType(raw) {
  const s = String(raw || '').trim();
  if (!s) return { type: '其他', adjustedFrom: null };
  if (MATERIAL_TYPES.includes(s)) return { type: s, adjustedFrom: null };
  const alias = MATERIAL_TYPE_ALIASES[s];
  if (alias) return { type: alias, adjustedFrom: s };
  throw new WorkbenchError(`资料类型「${s}」不合法；可用：${MATERIAL_TYPES.join(' / ')}`);
}

function normalizeQueryKind(kind) {
  const k = String(kind || 'support').toLowerCase();
  if (['counter', '反查', 'reverse'].includes(k)) return 'counter';
  if (['verify', '核实', '口径'].includes(k)) return 'verify';
  return 'support';
}

/* ---------------- 工作台实例 ---------------- */

/**
 * @param {object} [opts]
 * @param {boolean} [opts.mock] 离线演示（假模型 + 假搜索）
 * @param {string}  [opts.dataFile] 备赛数据文件（默认 backend/data/prep-state.json；':memory:' 纯内存）
 * @param {string}  [opts.stateFile]
 * @param {string}  [opts.debatesDir]
 * @param {string}  [opts.outDir]
 * @param {string}  [opts.keyFile]
 * @param {string}  [opts.model]
 * @param {string}  [opts.baseURL]
 */
function createWorkbench(opts = {}) {
  const rt = resolveRuntime({ mock: opts.mock, keyFile: opts.keyFile, model: opts.model, baseURL: opts.baseURL });
  const dataFile = opts.dataFile !== undefined ? opts.dataFile : PREP_DATA_FILE;
  const stateFile = opts.stateFile || WORKBENCH_STATE_FILE;
  const debatesDir = opts.debatesDir || WORKBENCH_DEBATES_DIR;
  const outDir = opts.outDir || OUT_DIR;

  const prep = createPrepService({
    dataFile,
    // mock 模式注入假搜索；真实模式由 resolveRuntime 解析（未配置为 null → service 明示未配置）
    searchProvider: rt.searchProvider,
  });
  let state = loadState(stateFile);
  let roomOverride = null; // --room 临时指定，不写入状态文件

  function persist() {
    saveState(stateFile, state);
  }

  /** 临时覆盖当前房间（不持久化）；传 null 清除。 */
  function setRoomOverride(ref) {
    if (ref === undefined || ref === null || ref === '') { roomOverride = null; return null; }
    const s = String(ref).trim();
    let id = null;
    try {
      id = prep.getRoom(s).id;
    } catch {
      const hit = prep.listAllRooms().find(x => x.code && x.code.toUpperCase() === s.toUpperCase());
      if (hit) id = hit.id;
    }
    if (!id) throw new WorkbenchError(`找不到房间「${s}」：用 room list 查看可用房间`);
    roomOverride = id;
    return id;
  }

  /* ---------- 房间 / 身份 ---------- */

  function currentRoomOrNull() {
    const id = roomOverride || state.currentRoomId;
    if (!id) return null;
    try {
      return prep.getRoom(id);
    } catch {
      if (roomOverride) { roomOverride = null; return null; }
      state.currentRoomId = null;
      return null;
    }
  }

  function requireRoom() {
    const room = currentRoomOrNull();
    if (!room) {
      throw new WorkbenchError('还没有选择备赛房间：先运行 room list 查看，或 room create <辩题> 新建，room use <房间ID或邀请码> 选中');
    }
    return room;
  }

  function actingMember(room) {
    if (!room) return null;
    const members = room.members || [];
    const candidates = [state.identityByRoom?.[room.id], process.env.WORKBENCH_MEMBER_ID, members[0]?.id];
    for (const id of candidates) {
      const m = id && members.find(x => x && x.id === id);
      if (m) {
        if (state.identityByRoom?.[room.id] !== m.id) {
          state.identityByRoom = { ...(state.identityByRoom || {}), [room.id]: m.id };
        }
        return m;
      }
    }
    return members[0] || null;
  }

  function requireMember(room) {
    const m = actingMember(room);
    if (!m) throw new WorkbenchError('当前房间没有可用成员身份，请重新创建房间或加入');
    return m;
  }

  function listRooms() {
    return prep.listAllRooms().map(r => ({ ...r, current: r.id === state.currentRoomId }));
  }

  function createRoom({ topic, name, side, format, debateType, memberName }) {
    const t = String(topic || '').trim();
    if (!t) throw new WorkbenchError('缺少辩题：room create <辩题>');
    const memberId = process.env.WORKBENCH_MEMBER_ID || 'm_workbench';
    const mName = String(memberName || process.env.WORKBENCH_MEMBER_NAME || '姜霖钢').trim() || '辩手';
    const room = prep.createRoom({
      name: name || undefined,
      topic: t,
      side: side || 'affirmative',
      format: format || '华辩',
      debateType: debateType || 'auto',
      memberId,
      memberName: mName,
    });
    state.currentRoomId = room.id;
    state.identityByRoom = { ...(state.identityByRoom || {}), [room.id]: memberId };
    persist();
    return room;
  }

  function switchRoom(ref) {
    const s = String(ref || '').trim();
    if (!s) throw new WorkbenchError('缺少房间 ID 或邀请码');
    let room = null;
    try {
      room = prep.getRoom(s);
    } catch {
      const summary = prep.listAllRooms().find(r => r.code && r.code.toUpperCase() === s.toUpperCase());
      if (summary) {
        try { room = prep.getRoom(summary.id); } catch { room = null; }
      }
    }
    if (!room) throw new WorkbenchError(`找不到房间「${s}」：用 room list 查看可用房间`);
    state.currentRoomId = room.id;
    state.identityByRoom = { ...(state.identityByRoom || {}), [room.id]: actingMember(room)?.id || room.members?.[0]?.id };
    persist();
    return room;
  }

  function joinRoom({ code, memberName }) {
    const memberId = process.env.WORKBENCH_MEMBER_ID || 'm_workbench';
    const room = prep.joinRoom({
      code,
      memberId,
      memberName: memberName || process.env.WORKBENCH_MEMBER_NAME || '姜霖钢',
    });
    state.currentRoomId = room.id;
    state.identityByRoom = { ...(state.identityByRoom || {}), [room.id]: memberId };
    persist();
    return room;
  }

  function patchRoom({ name, topic, side, format, debateType }) {
    const room = requireRoom();
    const member = requireMember(room);
    const patch = {};
    for (const [k, v] of Object.entries({ name, topic, side, format, debateType })) {
      if (v !== undefined && v !== null && v !== '') patch[k] = v;
    }
    if (Object.keys(patch).length === 0) throw new WorkbenchError('没有要修改的房间设置');
    return prep.patchRoom(room.id, { memberId: member.id, patch });
  }

  /* ---------- 引导 / 提纲 / 检索 ---------- */

  function guide() {
    const room = requireRoom();
    return { room, guide: prep.getGuide(room.id), member: actingMember(room) };
  }

  async function generateOutline({ onProgress } = {}) {
    const room = requireRoom();
    const member = requireMember(room);
    onProgress?.('正在调用模型生成论点提纲（完整培训口径，约 30–120 秒）…');
    const started = Date.now();
    const next = await prep.generateOutline(room.id, { memberId: member.id, modelConfig: rt.modelConfig });
    return { room: next, guide: prep.getGuide(room.id), elapsedMs: Date.now() - started };
  }

  async function generateSuggestions({ onProgress } = {}) {
    const room = requireRoom();
    const member = requireMember(room);
    onProgress?.('正在调用模型生成证据检索建议（正查/反查/口径核实，约 10–60 秒）…');
    const started = Date.now();
    const next = await prep.generateEvidenceSuggestions(room.id, { memberId: member.id, modelConfig: rt.modelConfig });
    return { room: next, guide: prep.getGuide(room.id), elapsedMs: Date.now() - started };
  }

  async function research({ suggestionRef, query, argumentRef, needRef, title } = {}) {
    const room = requireRoom();
    const member = requireMember(room);
    const suggestion = suggestionRef !== undefined ? resolveSuggestion(room, suggestionRef) : null;
    let q = String(query || '').trim();
    if (!q && suggestion) {
      const pick = (suggestion.queries || []).find(x => x.kind === 'support') || (suggestion.queries || [])[0];
      q = pick?.query || '';
    }
    if (!q) {
      throw new WorkbenchError('缺少检索词：research <检索词> 或 research --suggestion <序号> [--query 覆盖检索词]');
    }
    let argumentId = resolveArgument(room, argumentRef)?.id || null;
    let needId = resolveNeed(room, needRef)?.id || null;
    if (suggestion) {
      if (!argumentId) argumentId = suggestion.argumentId || null;
      if (!needId) needId = suggestion.needId || null;
    }
    const result = await prep.research(room.id, {
      query: q,
      argumentId,
      needId,
      suggestionId: suggestion?.id || undefined,
      title: title || undefined,
      memberId: member.id,
    });
    return { ...result, room: prep.getRoom(room.id), guide: prep.getGuide(room.id), query: q };
  }

  /* ---------- 共享资料 ---------- */

  function listMaterials() {
    const room = requireRoom();
    return { room, materials: room.materials || [], guide: prep.getGuide(room.id) };
  }

  function addMaterial(input = {}) {
    const room = requireRoom();
    const member = requireMember(room);
    const title = String(input.title || '').trim();
    const content = String(input.content || '').trim();
    const url = String(input.url || '').trim();
    if (!title) throw new WorkbenchError('资料标题不能为空（--title）');
    if (!content && !url) throw new WorkbenchError('资料内容与来源链接不能同时为空（--content 或 --url）');
    let argumentId = null;
    let needId = null;
    if (input.argumentRef !== undefined && input.argumentRef !== null && input.argumentRef !== '') {
      argumentId = resolveArgument(room, input.argumentRef)?.id || null;
    }
    if (input.needRef !== undefined && input.needRef !== null && input.needRef !== '') {
      const need = resolveNeed(room, input.needRef);
      needId = need?.id || null;
      if (!argumentId && need?.argumentId) argumentId = need.argumentId;
    }
    let suggestionId = null;
    if (input.suggestionRef !== undefined && input.suggestionRef !== null && input.suggestionRef !== '') {
      const sug = resolveSuggestion(room, input.suggestionRef);
      suggestionId = sug?.id || null;
      if (!argumentId && sug?.argumentId) argumentId = sug.argumentId;
      if (!needId && sug?.needId) needId = sug.needId;
    }
    const { type, adjustedFrom } = normalizeMaterialType(input.type);
    const material = {
      title,
      content,
      url: url || undefined,
      type,
      tags: splitTags(input.tags),
      verified: input.verified === true,
      credibility: input.credibility || undefined,
      argumentId: argumentId || undefined,
      needId: needId || undefined,
      suggestionId: suggestionId || undefined,
    };
    const res = prep.addMaterial(room.id, { memberId: member.id, material });
    return {
      ...res,
      typeAdjustedFrom: adjustedFrom,
      room: prep.getRoom(room.id),
      guide: prep.getGuide(room.id),
      material: res.material,
    };
  }

  function patchMaterialByRef(ref, patch) {
    const room = requireRoom();
    const member = requireMember(room);
    const mat = findMaterial(room, ref);
    const res = prep.patchMaterial(room.id, mat.id, { memberId: member.id, patch });
    return { ...res, room: prep.getRoom(room.id), guide: prep.getGuide(room.id) };
  }

  function verifyMaterial(ref, { verified = true, credibility } = {}) {
    const patch = { verified: verified === true };
    if (credibility) patch.credibility = credibility;
    return patchMaterialByRef(ref, patch);
  }

  function linkMaterial(ref, { argumentRef, needRef, suggestionRef } = {}) {
    const room = requireRoom();
    const member = requireMember(room);
    const mat = findMaterial(room, ref);
    const patch = {};
    if (argumentRef !== undefined && argumentRef !== null && argumentRef !== '') {
      patch.argumentId = resolveArgument(room, argumentRef)?.id || null;
    }
    if (needRef !== undefined && needRef !== null && needRef !== '') {
      const need = resolveNeed(room, needRef);
      patch.needId = need?.id || null;
      if (patch.argumentId === undefined && need?.argumentId) patch.argumentId = need.argumentId;
    }
    let res;
    if (Object.keys(patch).length > 0) {
      res = prep.patchMaterial(room.id, mat.id, { memberId: member.id, patch });
    } else {
      res = { room: prep.getRoom(room.id), material: mat };
    }
    if (suggestionRef !== undefined && suggestionRef !== null && suggestionRef !== '') {
      const sug = resolveSuggestion(room, suggestionRef);
      const linked = prep.linkMaterialSuggestion(room.id, mat.id, { memberId: member.id, suggestionId: sug.id });
      res = {
        room: prep.getRoom(room.id),
        material: linked.material,
        suggestion: linked.suggestion,
      };
    }
    return {
      ...res,
      room: prep.getRoom(room.id),
      guide: prep.getGuide(room.id),
    };
  }

  function likeMaterial(ref) {
    const room = requireRoom();
    const member = requireMember(room);
    const mat = findMaterial(room, ref);
    return prep.toggleLike(room.id, mat.id, { memberId: member.id });
  }

  function commentMaterial(ref, text) {
    const room = requireRoom();
    const member = requireMember(room);
    const mat = findMaterial(room, ref);
    const t = String(text || '').trim();
    if (!t) throw new WorkbenchError('评论内容不能为空');
    return prep.addComment(room.id, mat.id, { memberId: member.id, text: t });
  }

  function deleteMaterial(ref) {
    const room = requireRoom();
    const member = requireMember(room);
    const mat = findMaterial(room, ref);
    return prep.deleteMaterial(room.id, mat.id, member.id);
  }

  /* ---------- 模拟开赛 ---------- */

  function debateFile(id) {
    return path.join(debatesDir, `${id}.json`);
  }

  function saveDebate(stateObj) {
    ensureDir(debatesDir);
    const file = debateFile(stateObj.id);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(stateObj, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return file;
  }

  function listDebates() {
    if (!fs.existsSync(debatesDir)) return [];
    const out = [];
    for (const f of fs.readdirSync(debatesDir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const d = JSON.parse(fs.readFileSync(path.join(debatesDir, f), 'utf8'));
        if (!d || !d.id) continue;
        out.push({
          id: d.id,
          topic: d.topic,
          status: d.status,
          rounds: Array.isArray(d.rounds) ? d.rounds.length : 0,
          historyCount: Array.isArray(d.history) ? d.history.length : 0,
          createdAt: d.createdAt,
          roomId: d.roomId || null,
        });
      } catch { /* 跳过损坏文件 */ }
    }
    return out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  function loadDebate(id) {
    const s = String(id || '').trim();
    if (!s) throw new WorkbenchError('缺少辩论 ID（先用 debate list 查看）');
    let found = null;
    for (const cand of [s, ...listDebates().map(d => d.id).filter(x => refMatches(x, s))]) {
      const f = debateFile(cand);
      if (fs.existsSync(f)) { found = cand; break; }
    }
    if (!found) throw new WorkbenchError(`找不到模拟辩论「${s}」：先用 debate list 查看`);
    try {
      return JSON.parse(fs.readFileSync(debateFile(found), 'utf8'));
    } catch (e) {
      throw new WorkbenchError(`模拟辩论记录损坏（${found}）：${e.message}`);
    }
  }

  function debateMaterials(room) {
    return (room.materials || []).slice(0, 20).map(m => ({
      title: m.title,
      content: `${m.content || ''}${m.url ? `\n来源：${m.url}` : ''}`,
      url: m.url || undefined,
      origin: 'prep',
    }));
  }

  /**
   * 模拟开赛：用备赛共享资料作为资料库，让模型按赛制逐轮发言（真实工具调用 + 引用校验）。
   * @param {{preset?:string, rounds?:number, timeLimit?:number, id?:string, onChunk?:Function}} [params]
   */
  async function runDebate(params = {}) {
    const room = requireRoom();
    const { key, list, label } = resolveRounds(params);
    const materials = debateMaterials(room);
    const id = params.id || `wd_${nowStamp()}`;
    const engine = new DebateEngine({ searchProvider: rt.searchProvider });
    // 无共享资料时仍可开赛（模型可联网或纯论证）；但提示更建议先补资料
    const stateObj = engine.createDebate(id, {
      topic: room.topic,
      rounds: list,
      materials,
      modelConfig: rt.modelConfig,
      allowWebSearch: rt.searchConfigured,
    });
    const started = Date.now();
    const saved = {
      id,
      roomId: room.id,
      roomCode: room.code,
      topic: room.topic,
      side: room.side,
      format: room.format,
      rounds: list,
      preset: key,
      label,
      materialsCount: materials.length,
      modelLabel: rt.modelLabel,
      mock: rt.mock,
      createdAt: stateObj.createdAt,
      history: [],
    };
    try {
      const history = await engine.runAllRounds(id, (ev) => {
        params.onChunk?.(ev);
        if (ev && ev.type === 'round_end' && ev.data) {
          saved.history.push(ev.data);
          saved.status = ev.data.round >= list.length ? 'finished' : 'running';
          saved.currentRound = ev.data.round;
          saved.updatedAt = new Date().toISOString();
          saveDebate(saved);
        }
      });
      saved.history = history;
      saved.status = 'finished';
      saved.currentRound = history.length;
      saved.updatedAt = new Date().toISOString();
      const file = saveDebate(saved);
      state.lastDebateByRoom = { ...(state.lastDebateByRoom || {}), [room.id]: id };
      persist();
      return { debate: saved, file, elapsedMs: Date.now() - started, room, guide: prep.getGuide(room.id) };
    } catch (e) {
      // 保留已完成的轮次，便于重试/查看
      saved.status = saved.history.length ? 'partial' : 'failed';
      saved.error = String(e.message || e).slice(0, 300);
      saved.updatedAt = new Date().toISOString();
      try { saveDebate(saved); } catch { /* ignore */ }
      throw new WorkbenchError(`模拟开赛失败：${e.message || e}${saved.history.length ? `（已完成 ${saved.history.length}/${list.length} 轮，记录已保存：${id}）` : ''}`);
    }
  }

  function latestDebateId(room) {
    if (!room) return null;
    const byRoom = state.lastDebateByRoom?.[room.id];
    if (byRoom && fs.existsSync(debateFile(byRoom))) return byRoom;
    const candidates = listDebates().filter(d => d.roomId === room.id);
    return candidates[0]?.id || null;
  }

  function useDebate(id) {
    const room = requireRoom();
    const d = loadDebate(id);
    state.lastDebateByRoom = { ...(state.lastDebateByRoom || {}), [room.id]: d.id };
    persist();
    return d;
  }

  /* ---------- 培训验证 ---------- */

  function validate({ debateId } = {}) {
    const room = requireRoom();
    const member = actingMember(room);
    const id = debateId || latestDebateId(room);
    if (!id) {
      throw new WorkbenchError('还没有可验证的模拟辩论：先运行 debate run 完成一场模拟开赛');
    }
    const debate = loadDebate(id);
    if (!Array.isArray(debate.history) || debate.history.length === 0) {
      throw new WorkbenchError(`辩论「${debate.id}」还没有发言记录，无法验证`);
    }
    const res = prep.validate(room.id, { memberId: member?.id, debate });
    state.lastDebateByRoom = { ...(state.lastDebateByRoom || {}), [room.id]: debate.id };
    persist();
    return {
      report: res.report,
      room: prep.getRoom(room.id),
      guide: prep.getGuide(room.id),
      debate,
    };
  }

  /* ---------- 复盘 / 导出 ---------- */

  function latestReports(room) {
    const reports = Array.isArray(room?.validationReports) ? room.validationReports : [];
    return { latest: reports[reports.length - 1] || null, previous: reports[reports.length - 2] || null, all: reports };
  }

  function notes(room) {
    return (state.notesByRoom?.[room?.id] || []).slice();
  }

  function addNote(text) {
    const room = requireRoom();
    const t = String(text || '').trim();
    if (!t) throw new WorkbenchError('复盘笔记不能为空');
    const list = state.notesByRoom?.[room.id] || [];
    list.push({ at: new Date().toISOString(), text: t, by: actingMember(room)?.name || '' });
    state.notesByRoom = { ...(state.notesByRoom || {}), [room.id]: list };
    persist();
    return list;
  }

  const METRIC_META = [
    { key: 'readiness', label: '备赛就绪度', kind: 'score0-100', target: 80, action: '按智能引导补齐低分维度（framework / research / clash / drill）' },
    { key: 'evidenceCoverage', label: '证据覆盖率', kind: 'ratio', target: 0.6, action: '为未覆盖的证据需求补共享资料，并把资料关联到对应 needId' },
    { key: 'searchedSuggestionRate', label: '检索执行率', kind: 'ratio', target: 0.6, action: '按检索建议执行检索（research --suggestion N），或手动补资料后关联建议' },
    { key: 'prepCitationShare', label: '备赛资料引用占比', kind: 'ratio', target: 0.4, action: '开赛时使用备赛共享资料，并让发言引用这些来源（资料需真实、可追溯）' },
    { key: 'citationValidity', label: '引用有效率', kind: 'ratio', target: 0.9, action: '出现编造/越界引用：核对引用来源与资料库，禁止编造编号与数据' },
    { key: 'argumentCoverage', label: '论点覆盖', kind: 'ratio', target: 0.8, action: '有论点没被有效表达/引用：回看提纲论点是否成为发言主线，补材料关联' },
    { key: 'mechanismCoverage', label: '机制举证覆盖', kind: 'ratio', target: 0.6, action: '机制没讲出来：每个论点按「为什么 A 导致 B」讲清因果链并给证据落点' },
    { key: 'opponentHitRate', label: '攻防预判命中率', kind: 'ratio', target: 0.5, action: '对方未触及的预判点可作为我方主动进攻点，或调整准备优先级' },
  ];

  function reviewData() {
    const room = requireRoom();
    const { latest, previous, all } = latestReports(room);
    const guide = prep.getGuide(room.id);
    const debateId = latest?.debateId || latestDebateId(room);
    let debate = null;
    try { if (debateId) debate = loadDebate(debateId); } catch { debate = null; }
    const delta = {};
    if (latest && previous) {
      for (const m of METRIC_META) {
        const cur = Number(latest.metrics?.[m.key]);
        const old = Number(previous.metrics?.[m.key]);
        if (Number.isFinite(cur) && Number.isFinite(old)) delta[m.key] = Number((cur - old).toFixed(m.kind === 'score0-100' ? 1 : 3));
      }
    }
    const actions = [];
    if (latest) {
      for (const m of METRIC_META) {
        const v = Number(latest.metrics?.[m.key]);
        if (!Number.isFinite(v)) continue;
        const isScore = m.kind === 'score0-100';
        const cur = isScore ? v : v * 100;
        const targetPct = isScore ? m.target : m.target * 100;
        if (cur < targetPct) {
          actions.push({
            key: m.key,
            label: m.label,
            value: isScore ? `${v}` : `${Math.round(v * 100)}%`,
            target: isScore ? `${m.target}` : `${Math.round(m.target * 100)}%`,
            action: m.action,
          });
        }
      }
    }
    const suggestions = [...(latest?.suggestions || [])];
    const nextActions = (guide.nextActions || []).map(a => ({ id: a.id, title: a.title, detail: a.detail || '', command: actionCommand(a) }));
    return { room, guide, latest, previous, all, debate, delta, actions, suggestions, nextActions, notes: notes(room) };
  }

  /** 把 guide.nextActions 映射成工作台命令提示 */
  function actionCommand(a) {
    const id = a?.id || '';
    if (id === 'generate-outline') return 'outline generate';
    if (id === 'set-criterion' || id === 'logic-criterion' || id === 'clash' || id === 'counter-data' || id === 'cross' || id === 'cross-stage' || id === 'red-lines' || id === 'drill-plan') return 'outline  # 手工打磨后 outline patch --file <json>';
    if (id === 'define-needs') return 'outline generate  # 重新生成提纲以补齐证据需求';
    if (id === 'generate-suggestions') return 'suggestions generate';
    if (id === 'run-suggestions') return 'suggestions  # 再执行 research --suggestion N';
    if (id === 'cover-needs') return 'materials add --title ... --content ... --need <序号>';
    if (id === 'verify-materials') return 'materials verify <序号>';
    if (id === 'invite') return 'room show  # 把邀请码发给队友，room join <邀请码>';
    if (id === 'validate') return 'debate run  →  validate';
    if (id === 'polish') return 'review';
    return 'guide';
  }

  function reviewNotesSummary(review) {
    const out = [];
    if (!review.latest) return out;
    out.push(`综合落地分 ${review.latest.metrics.composite}/100（${richLevel(review.latest.metrics.composite)}）。`);
    if (review.actions.length) out.push(`低分项 ${review.actions.length} 个：${review.actions.map(a => `${a.label} ${a.value}`).join('、')}。`);
    return out;
  }

  function richLevel(composite) {
    const v = Number(composite) || 0;
    if (v >= 85) return '优秀';
    if (v >= 70) return '良好';
    if (v >= 55) return '待加强';
    return '需重点回补';
  }

  function exportMarkdown() {
    const room = requireRoom();
    const res = prep.exportRoom(room.id);
    ensureDir(outDir);
    const file = path.join(outDir, `${nowStamp()}-${res.filename || '备赛文档.md'}`);
    fs.writeFileSync(file, res.markdown, 'utf8');
    return { ...res, file };
  }

  function exportReviewMarkdown() {
    const room = requireRoom();
    const rev = reviewData();
    if (!rev.latest) throw new WorkbenchError('还没有验证报告，先运行 debate run 和 validate');
    const lines = [];
    lines.push(`# 备赛复盘 · ${room.topic}`, '');
    lines.push(`- 房间：${room.name}（${room.code}）｜持方：${room.side}｜赛制：${room.format}`);
    lines.push(`- 复盘时间：${new Date().toISOString()}｜报告：${rev.latest.id}（${formatTime(rev.latest.createdAt)}）`);
    lines.push(`- 综合落地分：**${rev.latest.metrics.composite}/100**（${richLevel(rev.latest.metrics.composite)}）`, '');
    lines.push('## 指标');
    lines.push('| 指标 | 得分 | 权重 | 达标线 | 环比 |', '|---|---|---|---|---|');
    for (const m of METRIC_META) {
      const v = rev.latest.metrics?.[m.key];
      const shown = m.kind === 'score0-100' ? `${v}` : `${Math.round(Number(v || 0) * 100)}%`;
      const target = m.kind === 'score0-100' ? `${m.target}` : `${Math.round(m.target * 100)}%`;
      const d = rev.delta[m.key];
      const dt = d === undefined ? '—' : `${d > 0 ? '+' : ''}${m.kind === 'score0-100' ? d : `${Math.round(d * 100)}pt`}`;
      lines.push(`| ${m.label} | ${shown} | ${Math.round((rev.latest.weights?.[m.key] || 0) * 100)}% | ${target} | ${dt} |`);
    }
    lines.push('', '## 需要回补', '');
    if (!rev.actions.length) lines.push('- 各项指标达到建议达标线；可继续打磨表达与质询细节。');
    for (const a of rev.actions) lines.push(`- **${a.label} ${a.value}**（达标线 ${a.target}）：${a.action}`);
    if (rev.suggestions.length) {
      lines.push('', '## 系统建议', '');
      for (const s of rev.suggestions) lines.push(`- ${s}`);
    }
    if (rev.notes.length) {
      lines.push('', '## 复盘笔记', '');
      for (const n of rev.notes) lines.push(`- [${formatTime(n.at)}${n.by ? ` · ${n.by}` : ''}] ${n.text}`);
    }
    lines.push('', '> 说明：验证报告是「备赛 → 实战」的自动体检，不是裁判评分；建议结合教练/评委 rubric 人工复盘（见 docs/training-validation.md）。', '');
    ensureDir(outDir);
    const file = path.join(outDir, `${nowStamp()}-复盘-${room.topic.slice(0, 16).replace(/[\\/:*?"<>|\s]/g, '')}.md`);
    fs.writeFileSync(file, lines.join('\n'), 'utf8');
    return { file, markdown: lines.join('\n') };
  }

  /* ---------- 环境自检 ---------- */

  function doctor() {
    return {
      mock: rt.mock,
      model: rt.modelLabel,
      keySource: rt.keySource,
      keyConfigured: rt.mock || isUsableKey(process.env.OPENAI_API_KEY),
      searchConfigured: rt.searchConfigured,
      search: rt.searchLabel,
      dataFile: prep.dataFile || ':memory:',
      stateFile,
      debatesDir,
      outDir,
      rooms: prep.listAllRooms().length,
      currentRoom: currentRoomOrNull()?.id || null,
      repoRoot: REPO_ROOT,
      backendDir: BACKEND_DIR,
    };
  }

  return {
    runtime: rt,
    runtimeInfo: publicRuntimeInfo(rt),
    prep,
    stateFile,
    outDir,
    debatesDir,
    dataFile: prep.dataFile,
    // room
    currentRoom: currentRoomOrNull,
    setRoomOverride,
    requireRoom,
    actingMember,
    listRooms,
    createRoom,
    switchRoom,
    joinRoom,
    patchRoom,
    // prep
    guide,
    generateOutline,
    generateSuggestions,
    research,
    listMaterials,
    addMaterial,
    verifyMaterial,
    linkMaterial,
    likeMaterial,
    commentMaterial,
    deleteMaterial,
    findMaterial,
    resolveArgument,
    resolveNeed,
    resolveSuggestion,
    // debate
    runDebate,
    listDebates,
    loadDebate,
    useDebate,
    latestDebateId,
    // validate / review / export
    validate,
    latestReports,
    reviewData,
    addNote,
    notes,
    richLevel,
    exportMarkdown,
    exportReviewMarkdown,
    doctor,
    METRIC_META,
    ROUND_PRESETS,
  };
}

module.exports = {
  createWorkbench,
  WorkbenchError,
  ROUND_PRESETS,
  resolveRounds,
  splitTags,
  normalizeQueryKind,
};
