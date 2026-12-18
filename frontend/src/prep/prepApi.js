/**
 * 备赛工作台 API 封装：/api/prep/** 以及培训验证需要的 /api/debate/list、/api/debate/:id。
 * 所有错误统一抛出 PrepApiError（message 为可直接展示的中文文案，status 为 HTTP 状态码，0 表示网络/超时）。
 * 不依赖 services/api.js，方便备赛模块独立运行。
 */

const API_BASE = '/api';

export class PrepApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = 'PrepApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body, timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new PrepApiError('请求超时，请稍后重试（后端可能仍在处理）。', 0, null);
    }
    throw new PrepApiError('无法连接后端服务，请确认后端已启动（默认 http://localhost:3001）。', 0, null);
  } finally {
    clearTimeout(timer);
  }

  let text;
  try {
    text = await res.text();
  } catch {
    text = '';
  }
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const fallback = res.status === 404 ? '请求的内容不存在（404）' : `请求失败（HTTP ${res.status}）`;
    const raw = payload && (payload.error || payload.message);
    const message = raw ? String(raw) : fallback;
    throw new PrepApiError(message, res.status, payload);
  }
  if (payload === null) {
    throw new PrepApiError('后端返回了无法解析的数据，请稍后重试。', res.status, null);
  }
  return payload;
}

const enc = encodeURIComponent;

/* ============================ 房间 ============================ */

/** 创建备赛房间：返回 { room } */
export function createPrepRoom({ name, topic, side, format, debateType, memberId, memberName, role }) {
  return request('/prep/rooms', {
    method: 'POST',
    body: { name, topic, side, format, debateType, memberId, memberName, role },
  });
}

/**
 * 用邀请码加入房间：返回 { room }。
 * 契约约定“已是成员则更新名字”，因此房间内改昵称也复用该接口（传当前房间 code + 新 memberName）。
 */
export function joinPrepRoom({ code, memberId, memberName }) {
  return request('/prep/rooms/join', {
    method: 'POST',
    body: { code, memberId, memberName },
  });
}

/** 我加入过的备赛房间列表：返回 { rooms: [...] } */
export function listMyPrepRooms(memberId) {
  return request(`/prep/rooms?memberId=${enc(memberId)}`);
}

/** 房间详情（含 materials / dossier / validationReports / stats）：返回 { room } */
export function getPrepRoom(roomId) {
  return request(`/prep/rooms/${enc(roomId)}`);
}

/* ============================ 智能引导 ============================ */

/** 确定性引导（不调用模型）：返回 { guide } */
export function getPrepGuide(roomId) {
  return request(`/prep/rooms/${enc(roomId)}/guide`);
}

/* ============================ 提纲 / 检索建议 ============================ */

/** 生成论点提纲（调用模型，可能较慢）：返回 { room }；失败 502 且后端保留旧提纲 */
export function generateOutline(roomId, { modelConfig, memberId }) {
  return request(`/prep/rooms/${enc(roomId)}/outline`, {
    method: 'POST',
    body: { modelConfig: modelConfig || {}, memberId },
    timeoutMs: 240000,
  });
}

/** 生成证据检索建议（依赖已有提纲）：返回 { room } */
export function generateEvidenceSuggestions(roomId, { modelConfig, memberId }) {
  return request(`/prep/rooms/${enc(roomId)}/evidence-suggestions`, {
    method: 'POST',
    body: { modelConfig: modelConfig || {}, memberId },
    timeoutMs: 240000,
  });
}

/* ============================ 检索与共享资料 ============================ */

/**
 * 一键检索：调用后端联网搜索并把结果写入共享资料。
 * 成功：{ ok: true, searchConfigured: true, query, added, duplicates, room }
 * 未配置搜索：200 { ok: false, searchConfigured: false, query, added: [], room, message }
 */
export function researchPrep(roomId, { query, argumentId, needId, suggestionId, memberId, title }) {
  return request(`/prep/rooms/${enc(roomId)}/research`, {
    method: 'POST',
    body: { query, argumentId, needId, suggestionId, memberId, title },
    timeoutMs: 120000,
  });
}

/** 新增共享资料：返回 { room, material, duplicate }；url 重复时复用已有资料 */
export function addMaterial(roomId, memberId, material) {
  return request(`/prep/rooms/${enc(roomId)}/materials`, {
    method: 'POST',
    body: { memberId, material },
  });
}

/** 修改共享资料：返回 { room, material } */
export function updateMaterial(roomId, materialId, memberId, patch) {
  return request(`/prep/rooms/${enc(roomId)}/materials/${enc(materialId)}`, {
    method: 'PATCH',
    body: { memberId, patch },
  });
}

/** 删除共享资料（作者或 owner）：返回 { room } */
export function deleteMaterial(roomId, materialId, memberId) {
  return request(`/prep/rooms/${enc(roomId)}/materials/${enc(materialId)}?memberId=${enc(memberId)}`, {
    method: 'DELETE',
  });
}

/** 点赞切换：返回 { room, material } */
export function toggleMaterialLike(roomId, materialId, memberId) {
  return request(`/prep/rooms/${enc(roomId)}/materials/${enc(materialId)}/like`, {
    method: 'POST',
    body: { memberId },
  });
}

/** 发表评论：返回 { room, material } */
export function addMaterialComment(roomId, materialId, memberId, text) {
  return request(`/prep/rooms/${enc(roomId)}/materials/${enc(materialId)}/comments`, {
    method: 'POST',
    body: { memberId, text },
  });
}

/* ============================ 导出与培训验证 ============================ */

/** 导出备赛 Markdown：返回 { markdown, filename } */
export function exportPrepMarkdown(roomId) {
  return request(`/prep/rooms/${enc(roomId)}/export`);
}

/**
 * 生成培训验证报告：返回 { report, room }。
 * debate 为从 /api/debate/:id 取到的详情中的 { id, topic, rounds, history, library }。
 */
export function createValidationReport(roomId, memberId, debate) {
  return request(`/prep/rooms/${enc(roomId)}/validation`, {
    method: 'POST',
    body: { memberId, debate },
    timeoutMs: 90000,
  });
}

/* ============================ 竞技场辩论（只读，供培训验证选择） ============================ */

/** 竞技场辩论列表：返回 { debates: [{ id, topic, status, currentRound, totalRounds, createdAt }] } */
export function listArenaDebates() {
  return request('/debate/list');
}

/** 单场辩论详情：返回 { debate }（含 history / library / rounds） */
export function getArenaDebate(debateId) {
  return request(`/debate/${enc(debateId)}`);
}
