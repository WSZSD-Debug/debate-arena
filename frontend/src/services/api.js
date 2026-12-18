const API_BASE = '/api';

async function getJSON(path, options) {
  const res = await fetch(`${API_BASE}${path}`, options);
  return res.json();
}

export const getHealth = () => getJSON('/health');
export const getStyles = () => getJSON('/debate/styles');
export const getPositions = () => getJSON('/debate/positions');
export const getDebate = id => getJSON(`/debate/${id}`);
export const listDebates = () => getJSON('/debate/list');
export const deleteDebate = id => getJSON(`/debate/${id}`, { method: 'DELETE' });

export const createDebate = data => getJSON('/debate/create', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

/**
 * POST 一个 SSE 接口，按 "event: x / data: {...}" 块解析并回调 onEvent(type, data)。
 * 事件块以空行分隔；网络分包可能把一个块拆开，所以先缓存到出现空行再解析。
 */
function streamPost(path, body, onEvent) {
  fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async res => {
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      onEvent('error', err);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sep;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        let type = 'message';
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) type = line.slice(7).trim();
          else if (line.startsWith('data: ')) data += line.slice(6);
        }
        if (!data) continue;
        try {
          onEvent(type, JSON.parse(data));
        } catch {
          // 忽略无法解析的块
        }
      }
    }
  }).catch(err => onEvent('error', { error: err.message }));
}

export const analyzeTopic = (topic, modelConfig, onEvent) => streamPost('/analysis/topic', { topic, modelConfig }, onEvent);
export const searchMaterials = (topic, modelConfig, onEvent) => streamPost('/analysis/materials', { topic, modelConfig }, onEvent);
export const runNextRound = (debateId, onEvent) => streamPost(`/debate/${debateId}/next-round`, null, onEvent);
export const runAllRounds = (debateId, onEvent) => streamPost(`/debate/${debateId}/run-all`, null, onEvent);

/* =====================================================================
 * 竞技场实时房间 API（契约 docs/dev-contract.md 第 1 节）
 * 以下函数统一走 requestJSON：非 2xx 或 { error } 时抛出 Error(message)，
 * 并带上 err.status / err.data，方便界面展示服务端返回的中文错误。
 * ===================================================================== */

async function requestJSON(path, options) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, options);
  } catch {
    const err = new Error('网络异常，请确认后端服务已启动后重试');
    err.status = 0;
    throw err;
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message = (data && (data.error || data.message)) || `请求失败（HTTP ${res.status}）`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  if (data && typeof data === 'object' && data.error && data.ok !== true && !data.session) {
    // 兼容后端以 200 返回 { error } 的情况
    const err = new Error(data.error);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data || {};
}

function jsonPost(body) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  };
}

function roomPath(roomId, suffix = '') {
  return `/rooms/${encodeURIComponent(String(roomId == null ? '' : roomId))}${suffix}`;
}

/** 观战大厅房间列表：GET /api/rooms → { rooms: [...] } */
export const getRooms = () => requestJSON('/rooms');

/** 房间快照：GET /api/rooms/:roomId → { snapshot } */
export const getRoomSnapshot = roomId => requestJSON(roomPath(roomId));

/** 按房间码（或 roomId）加入观战：POST /api/rooms/join → { session, snapshot } */
export const joinRoom = ({ code, name }) => requestJSON('/rooms/join', jsonPost({ code, name }));

/** 发送聊天：POST /api/rooms/:roomId/chat body { viewerId, name, text } → { ok, chat } */
export const sendChat = (roomId, { viewerId, name, text }) =>
  requestJSON(roomPath(roomId, '/chat'), jsonPost({ viewerId, name, text }));

/** 应援：POST /api/rooms/:roomId/reaction body { viewerId, type } → { ok, reactions } */
export const sendReaction = (roomId, { viewerId, type }) =>
  requestJSON(roomPath(roomId, '/reaction'), jsonPost({ viewerId, type }));

/** 投票：POST /api/rooms/:roomId/vote body { viewerId, choice } → { ok, poll } */
export const sendVote = (roomId, { viewerId, choice }) =>
  requestJSON(roomPath(roomId, '/vote'), jsonPost({ viewerId, choice }));

/** 主持控制：POST /api/rooms/:roomId/control body { action: 'next' | 'run-all', hostToken } → 202 { ok, started, action } */
export const controlRoom = (roomId, { action, hostToken }) =>
  requestJSON(roomPath(roomId, '/control'), jsonPost({ action, hostToken }));

/** 房间 SSE 地址：/api/rooms/:roomId/stream?viewerId=&name= */
export function roomStreamUrl(roomId, { viewerId, name } = {}) {
  const params = new URLSearchParams();
  if (viewerId) params.set('viewerId', viewerId);
  if (name) params.set('name', name);
  const qs = params.toString();
  return `${API_BASE}${roomPath(roomId, '/stream')}${qs ? `?${qs}` : ''}`;
}

/** 房间 SSE 事件名（契约 1.5） */
export const ROOM_EVENT_TYPES = [
  'snapshot',
  'round_start',
  'step_start',
  'tool_call',
  'tool_result',
  'chunk',
  'round_end',
  'state',
  'done',
  'error',
  'chat',
  'reaction',
  'poll',
  'presence',
];

/**
 * 订阅房间 SSE 的轻量封装（ArenaRoom 内部直接用 EventSource + roomStreamUrl，
 * 这里导出给其它模块/测试复用）。返回 { close }；组件卸载时务必调用 close()。
 * onEvent(type, data, event)；onError(event, readyState) 仅针对网络/连接错误
 * （服务端 `event: error` 会走 onEvent('error', data)，不会走 onError）。
 */
export function streamRoomEvents(roomId, { viewerId, name, onEvent, onOpen, onError } = {}) {
  if (typeof EventSource === 'undefined') {
    if (onError) onError(null, 2);
    return { close: () => {} };
  }
  const source = new EventSource(roomStreamUrl(roomId, { viewerId, name }));
  const handlers = {};
  ROOM_EVENT_TYPES.forEach(type => {
    const handler = event => {
      let data = null;
      if (event && typeof event.data === 'string' && event.data) {
        try {
          data = JSON.parse(event.data);
        } catch {
          data = null;
        }
      }
      // EventSource 的连接层错误也会触发名为 error 的事件（无 data）；交给 onError 处理
      if (type === 'error' && !data) return;
      if (onEvent) onEvent(type, data, event);
    };
    handlers[type] = handler;
    source.addEventListener(type, handler);
  });
  source.onopen = () => {
    if (onOpen) onOpen();
  };
  source.onerror = event => {
    // 服务端 `event: error` 会带 data，由上面的命名监听处理；这里只处理连接层错误
    if (event && typeof event.data === 'string' && event.data) return;
    if (onError) onError(event, source.readyState);
  };
  return {
    close() {
      ROOM_EVENT_TYPES.forEach(type => source.removeEventListener(type, handlers[type]));
      source.onopen = null;
      source.onerror = null;
      source.close();
    },
  };
}
