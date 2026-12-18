/**
 * 竞技场实时房间中心（纯内存态，见 docs/dev-contract.md 第 1 节）
 *
 * 职责：
 * - 房间元数据（code / hostToken / topic / totalRounds / createdAt）与惰性建房间
 * - 观众登记（viewerId / name）、SSE 连接与心跳、在线人数与 presence 广播
 * - 事件 seq 与带 id 的 SSE 广播（snapshot 走当前 seq，不递增）
 * - live 实时发言状态、poll 投票状态、reactions、chat（最近 100 条 + 节流）
 * - 主持控制鉴权、后台执行与错误恢复
 * - 旧 next-round / run-all 接口复用的执行器（同一引擎事件同时写旧 SSE 与房间广播）
 *
 * 解耦红线：本模块不 require prep/**；只依赖 debateEngine 与原生模块。
 */
const crypto = require('crypto');
const debateEngine = require('../services/debateEngine');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉 I/O/0/1 等易混字符
const CODE_LENGTH = 6;
const NAME_MAX_LEN = 20;
const CHAT_MAX_LEN = 200;
const CHAT_LIMIT = 100;
const CHAT_THROTTLE_MS = 600;
const REACTION_TYPES = ['affirmative', 'negative', 'applause'];
const REACTION_THROTTLE_MS = 300;
const VOTE_CHOICES = ['affirmative', 'negative'];
const HEARTBEAT_MS = 15000;
const SSE_RETRY_MS = 3000;
const DEFAULT_NAME = '观众';

/** 所有房间：roomId(=debateId) -> room */
const rooms = new Map();
/** 房间码 -> roomId（全局唯一） */
const codeIndex = new Map();

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function nowIso() {
  return new Date().toISOString();
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

function newViewerId() {
  return `v_${randomHex(8)}`;
}

function newChatId() {
  return `c_${Date.now().toString(36)}_${randomHex(4)}`;
}

function newConnId() {
  return `conn_${randomHex(6)}`;
}

/** 昵称：trim 后最多 20 字（按字符而不是 UTF-16 单元截断），空则用 fallback */
function normalizeName(raw, fallback = DEFAULT_NAME) {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return Array.from(trimmed).slice(0, NAME_MAX_LEN).join('');
}

function normalizeViewerId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 64);
}

// ---------------------------------------------------------------------------
// 房间码
// ---------------------------------------------------------------------------

function isCodeTaken(code, exceptRoomId) {
  const owner = codeIndex.get(code);
  if (!owner) return false;
  if (owner === exceptRoomId) return false;
  if (!rooms.has(owner)) {
    codeIndex.delete(code); // 清理残留索引
    return false;
  }
  return true;
}

function generateCode() {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const bytes = crypto.randomBytes(CODE_LENGTH);
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!isCodeTaken(code)) return code;
  }
  throw new Error('无法生成唯一房间码');
}

/** 显式 code 合法（6 位大写字母数字）且未被占用则采用，否则自动生成 */
function resolveCode(explicit, exceptRoomId) {
  if (typeof explicit === 'string') {
    const code = explicit.trim().toUpperCase();
    if (/^[A-Z0-9]{6}$/.test(code) && !isCodeTaken(code, exceptRoomId)) return code;
  }
  return generateCode();
}

// ---------------------------------------------------------------------------
// 房间创建 / 查找 / 删除
// ---------------------------------------------------------------------------

function createRoomState(debate, { code } = {}) {
  // 惰性建房间时，投票轮次尽量贴合引擎当前进度（新创建辩论 currentRound=0 → 1）
  const pollRound = debate.status === 'running' ? debate.currentRound + 1 : Math.max(1, debate.currentRound);
  return {
    id: debate.id,
    code: resolveCode(code, debate.id),
    hostToken: randomHex(16),
    topic: debate.topic,
    totalRounds: debate.rounds.length,
    createdAt: nowIso(),
    seq: 0,
    connections: new Map(), // connId -> { id, res, viewerId, name, timer, closed }
    viewers: new Map(), // viewerId -> { viewerId, name, joinedAt }（登记表，含离线；在线列表由连接推导）
    chat: [],
    reactions: { affirmative: 0, negative: 0, applause: 0 },
    votes: new Map(), // viewerId -> 'affirmative' | 'negative'
    poll: { round: pollRound, affirmative: 0, negative: 0, total: 0 },
    live: null,
    lastChatAt: new Map(), // viewerId -> 上次发言时间戳
    lastReactionAt: new Map(), // `${viewerId}|${type}` -> 上次计数时间戳
    lastStateKey: null, // 去重 state 广播（`${status}|${currentRound}`）
    runInFlight: false,
    deleted: false,
  };
}

/**
 * 确保辩论有房间；没有则惰性创建（用引擎 state 的 topic/rounds）。
 * @param {string} debateId
 * @param {{ code?: string, reset?: boolean }} [opts] reset=true 用于 POST /create 覆盖同 id 的旧房间
 * @returns {object|null} 房间；辩论不存在时返回 null
 */
function ensureRoom(debateId, { code, reset = false } = {}) {
  const debate = debateEngine.getDebate(debateId);
  if (!debate) {
    if (rooms.has(debateId)) deleteRoom(debateId);
    return null;
  }
  let room = rooms.get(debateId) || null;
  if (room && reset) {
    deleteRoom(debateId);
    room = null;
  }
  if (!room) {
    // 显式 code 合法且未被占用才采用，非法/冲突自动生成（见 resolveCode）
    room = createRoomState(debate, { code });
    rooms.set(debateId, room);
    codeIndex.set(room.code, debateId);
  }
  return room;
}

/**
 * 按房间码或 roomId 找房间。create=true 时：
 * - 若传入的是已存在的 debateId 但还没房间，惰性建房间（兼容旧辩论 / "code 也允许传 roomId"）
 * - 房间对应的辩论已不存在则清掉房间并返回 null
 */
function resolveRoom(codeOrId, { create = false } = {}) {
  if (typeof codeOrId !== 'string') return null;
  const raw = codeOrId.trim();
  if (!raw) return null;
  let room = rooms.get(raw) || null;
  if (!room) {
    const id = codeIndex.get(raw.toUpperCase());
    if (id) room = rooms.get(id) || null;
  }
  if (room && !debateEngine.getDebate(room.id)) {
    deleteRoom(room.id);
    room = null;
  }
  if (!room && create && debateEngine.getDebate(raw)) {
    room = ensureRoom(raw);
  }
  return room;
}

/** POST /api/debate/create 用：创建或重置房间，返回仅含公开元数据 + hostToken 的创建结果 */
function createRoomForDebate(debateId, { code } = {}) {
  const room = ensureRoom(debateId, { code, reset: true });
  if (!room) return null;
  return { id: room.id, code: room.code, hostToken: room.hostToken };
}

function deleteRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return false;
  room.deleted = true;
  // 通知在线订阅者房间已关闭，然后结束连接（清理定时器、避免连接泄漏）
  const hasConnections = room.connections.size > 0;
  if (hasConnections) room.seq += 1;
  const frame = hasConnections ? sseFrame('error', { error: '房间已删除', recoverable: false }, room.seq) : null;
  for (const conn of room.connections.values()) {
    clearInterval(conn.timer);
    conn.closed = true;
    if (!frame) continue;
    safeWrite(conn.res, frame);
    try {
      conn.res.end();
    } catch {
      /* 连接可能已被对端关闭 */
    }
  }
  room.connections.clear();
  rooms.delete(roomId);
  if (codeIndex.get(room.code) === roomId) codeIndex.delete(room.code);
  return true;
}

/** GET /api/rooms：按 createdAt 倒序；跳过（并清理）辩论已不存在的房间 */
function listRooms() {
  const out = [];
  for (const room of [...rooms.values()]) {
    const debate = debateEngine.getDebate(room.id);
    if (!debate) {
      deleteRoom(room.id);
      continue;
    }
    out.push({
      id: room.id,
      code: room.code,
      topic: debate.topic,
      status: debate.status,
      currentRound: debate.currentRound,
      totalRounds: debate.rounds.length,
      viewerCount: onlineViewers(room).length,
      createdAt: room.createdAt,
    });
  }
  out.sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1));
  return out;
}

// ---------------------------------------------------------------------------
// SSE 写入 / 广播 / 快照
// ---------------------------------------------------------------------------

function safeWrite(res, chunk) {
  if (!res || res.writableEnded || res.destroyed) return false;
  try {
    res.write(chunk);
    return true;
  } catch {
    return false;
  }
}

/** data 先 JSON.stringify，换行会被转义成 \n，天然满足 SSE 单行 data 要求 */
function sseFrame(type, data, id) {
  const idLine = id === undefined || id === null ? '' : `id: ${id}\n`;
  return `${idLine}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** 向房间所有订阅者广播；房间内 seq 单调递增（即使当前没有订阅者也推进） */
function broadcast(room, type, data) {
  if (!room || room.deleted) return room ? room.seq : 0;
  room.seq += 1;
  const frame = sseFrame(type, data, room.seq);
  for (const conn of room.connections.values()) safeWrite(conn.res, frame);
  return room.seq;
}

/** 在线观众：按连接去重后推导（同一 viewer 多标签页只算一次） */
function onlineViewers(room) {
  const seen = new Map();
  for (const conn of room.connections.values()) {
    if (!seen.has(conn.viewerId)) seen.set(conn.viewerId, { viewerId: conn.viewerId, name: conn.name });
  }
  return [...seen.values()];
}

function broadcastPresence(room) {
  if (!room || room.deleted) return;
  const viewers = onlineViewers(room);
  broadcast(room, 'presence', { viewers, viewerCount: viewers.length });
}

function cloneLive(live) {
  if (!live) return null;
  return {
    ...live,
    tools: [...live.tools],
    toolSteps: live.toolSteps.map(s => ({ ...s, args: s.args ? { ...s.args } : s.args })),
  };
}

/** snapshot 结构见契约 1.4；GET /api/rooms/:id、join、SSE snapshot 共用 */
function buildSnapshot(room) {
  const debate = debateEngine.getDebate(room.id);
  const viewers = onlineViewers(room);
  return {
    room: {
      id: room.id,
      code: room.code,
      topic: debate ? debate.topic : room.topic,
      status: debate ? debate.status : 'finished',
      currentRound: debate ? debate.currentRound : 0,
      totalRounds: debate ? debate.rounds.length : room.totalRounds,
      createdAt: room.createdAt,
    },
    debate: debate ? debateEngine.serialize(debate) : null,
    live: cloneLive(room.live),
    viewers,
    viewerCount: viewers.length,
    chat: room.chat.map(c => ({ ...c })),
    reactions: { ...room.reactions },
    poll: { ...room.poll },
    seq: room.seq,
    serverTime: nowIso(),
  };
}

/** 建立 SSE 连接：先写 retry + snapshot，再广播 presence；心跳 15s（unref 不阻止进程退出） */
function subscribe(room, req, res, { viewerId: rawViewerId, name: rawName } = {}) {
  if (!room || room.deleted) return null;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: ${SSE_RETRY_MS}\n\n`);

  // 解析 / 登记观众：query 无 viewerId 时生成临时 viewerId（计入在线人数）
  let viewerId = normalizeViewerId(rawViewerId);
  let viewer = viewerId ? room.viewers.get(viewerId) : null;
  if (!viewer) {
    if (!viewerId) viewerId = newViewerId();
    viewer = {
      viewerId,
      name: normalizeName(rawName, DEFAULT_NAME),
      joinedAt: nowIso(),
    };
    room.viewers.set(viewerId, viewer);
  } else if (typeof rawName === 'string' && rawName.trim()) {
    // 同一观众带着新昵称重连（前端改昵称后会重连 EventSource）：更新登记昵称，
    // 使在线列表 / 后续聊天都使用新名字（否则已登记名字会一直是旧名）。
    const nextName = normalizeName(rawName);
    if (nextName !== viewer.name) {
      viewer.name = nextName;
      for (const existing of room.connections.values()) {
        if (existing.viewerId === viewerId) existing.name = nextName;
      }
    }
  }

  const conn = {
    id: newConnId(),
    res,
    viewerId: viewer.viewerId,
    name: viewer.name,
    timer: null,
    closed: false,
  };
  conn.timer = setInterval(() => {
    safeWrite(res, ': ping\n\n');
  }, HEARTBEAT_MS);
  if (typeof conn.timer.unref === 'function') conn.timer.unref();
  room.connections.set(conn.id, conn);

  // 连接后立即发 snapshot（id 为当前 seq；快照已包含本连接，故在线人数含自己）
  safeWrite(res, sseFrame('snapshot', buildSnapshot(room), room.seq));
  // 在线集合变化 → 向所有订阅者（含新连接）广播 presence
  broadcastPresence(room);

  const cleanup = () => {
    if (conn.closed) return;
    conn.closed = true;
    clearInterval(conn.timer);
    if (room.connections.get(conn.id) !== conn) return;
    room.connections.delete(conn.id);
    // 同一 viewer 还有其他连接（多标签页）时不算离线
    if (!room.deleted) broadcastPresence(room);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
  return conn;
}

// ---------------------------------------------------------------------------
// 观众互动：chat / reaction / vote
// ---------------------------------------------------------------------------

/** 聊天：文本 1–200 字；同一 viewer 600ms 内最多 1 条；仅保留最近 100 条 */
function postChat(room, body = {}) {
  const viewerId = normalizeViewerId(body.viewerId);
  if (!viewerId) return { status: 400, body: { error: '缺少 viewerId' } };

  const rawText = body.text;
  if (typeof rawText !== 'string') return { status: 400, body: { error: '聊天内容需为 1–200 字' } };
  const text = rawText.trim();
  if (text.length < 1 || text.length > CHAT_MAX_LEN) {
    return { status: 400, body: { error: '聊天内容需为 1–200 字' } };
  }

  const now = Date.now();
  const last = room.lastChatAt.get(viewerId) || 0;
  if (now - last < CHAT_THROTTLE_MS) {
    return { status: 429, body: { error: '发言太快了，请稍后再试' } };
  }

  // 昵称优先用该 viewer 已登记名字；未登记则用 body.name 并登记
  let viewer = room.viewers.get(viewerId);
  if (!viewer) {
    viewer = { viewerId, name: normalizeName(body.name, DEFAULT_NAME), joinedAt: nowIso() };
    room.viewers.set(viewerId, viewer);
  }

  room.lastChatAt.set(viewerId, now);
  const chat = {
    id: newChatId(),
    viewerId,
    name: viewer.name,
    text,
    at: nowIso(),
  };
  room.chat.push(chat);
  while (room.chat.length > CHAT_LIMIT) room.chat.shift();
  broadcast(room, 'chat', chat);
  return { status: 200, body: { ok: true, chat } };
}

/** 应援：每人每次 +1；同一 viewer 300ms 内同 type 只计一次（不报错，返回当前计数） */
function postReaction(room, body = {}) {
  const viewerId = normalizeViewerId(body.viewerId);
  if (!viewerId) return { status: 400, body: { error: '缺少 viewerId' } };
  const type = body.type;
  if (!REACTION_TYPES.includes(type)) {
    return { status: 400, body: { error: '不支持的应援类型' } };
  }

  const now = Date.now();
  const key = `${viewerId}|${type}`;
  const last = room.lastReactionAt.get(key) || 0;
  if (now - last >= REACTION_THROTTLE_MS) {
    room.lastReactionAt.set(key, now);
    room.reactions[type] += 1;
    broadcast(room, 'reaction', { reactions: { ...room.reactions }, type });
  }
  return { status: 200, body: { ok: true, reactions: { ...room.reactions } } };
}

/** 投票：同一 viewer 可改票（原选项减 1、新选项加 1）；total = 投票人数 */
function postVote(room, body = {}) {
  const viewerId = normalizeViewerId(body.viewerId);
  if (!viewerId) return { status: 400, body: { error: '缺少 viewerId' } };
  const choice = body.choice;
  if (!VOTE_CHOICES.includes(choice)) {
    return { status: 400, body: { error: '不支持的投票选项' } };
  }

  const prev = room.votes.get(viewerId);
  if (prev === choice) {
    // 重复投同一选项：票数不变，不广播
    return { status: 200, body: { ok: true, poll: { ...room.poll } } };
  }
  if (prev) room.poll[prev] -= 1;
  room.votes.set(viewerId, choice);
  room.poll[choice] += 1;
  room.poll.total = room.poll.affirmative + room.poll.negative;
  broadcast(room, 'poll', { ...room.poll });
  return { status: 200, body: { ok: true, poll: { ...room.poll } } };
}

function resetPoll(room, round) {
  room.votes.clear();
  room.poll = { round, affirmative: 0, negative: 0, total: 0 };
}

// ---------------------------------------------------------------------------
// 引擎事件 → live / poll 维护 + 广播
// ---------------------------------------------------------------------------

/**
 * 把引擎事件应用到房间状态并广播。
 * 注意：runRound 的 onChunk 事件集合保持不变（测试断言依赖），state / done 只在这里补发。
 */
function applyEngineEvent(room, { type, data }) {
  if (!room || room.deleted) return;
  switch (type) {
    case 'round_start': {
      room.live = {
        round: data.round,
        total: data.total,
        position: data.position,
        positionId: data.positionId || null,
        style: data.style,
        tools: Array.isArray(data.tools) ? [...data.tools] : [],
        step: 1,
        content: '',
        toolSteps: [],
      };
      resetPoll(room, data.round);
      broadcast(room, 'round_start', data);
      // 新一轮开始：清空票并广播重置后的 poll
      broadcast(room, 'poll', { ...room.poll });
      break;
    }
    case 'step_start': {
      if (room.live) room.live.step = data.step;
      broadcast(room, 'step_start', data);
      break;
    }
    case 'tool_call': {
      if (room.live) {
        room.live.toolSteps.push({
          step: data.step,
          name: data.name,
          args: data.args && typeof data.args === 'object' ? { ...data.args } : {},
          summary: null,
        });
      }
      broadcast(room, 'tool_call', data);
      break;
    }
    case 'tool_result': {
      if (room.live) {
        // 更新最后一个匹配 step+name 的 toolStep 的 summary
        for (let i = room.live.toolSteps.length - 1; i >= 0; i -= 1) {
          const item = room.live.toolSteps[i];
          if (item.step === data.step && item.name === data.name) {
            item.summary = data.summary;
            break;
          }
        }
      }
      broadcast(room, 'tool_result', data);
      break;
    }
    case 'chunk': {
      const prev = room.live ? room.live.content : '';
      const full = typeof data.full === 'string' ? data.full : `${prev}${data.content || ''}`;
      if (room.live) room.live.content = full;
      broadcast(room, 'chunk', { content: data.content, full, step: data.step });
      break;
    }
    case 'round_end': {
      // 发言记录已由引擎 push 进 state.history；这里只清 live 并广播记录 + state
      room.live = null;
      broadcast(room, 'round_end', data);
      emitState(room, { force: true });
      break;
    }
    default:
      broadcast(room, type, data);
  }
}

/**
 * 广播 state。
 * - force=true：每轮结束、出错恢复时总是发（出错后必须让前端能恢复 running 状态）
 * - force=false：run-all 收尾时若与上次已广播的 {status,currentRound} 相同则跳过，
 *   避免最后一轮 round_end 后重复发一次 state
 */
function emitState(room, { force = true } = {}) {
  if (!room || room.deleted) return;
  const debate = debateEngine.getDebate(room.id);
  if (!debate) return;
  const key = `${debate.status}|${debate.currentRound}`;
  if (!force && room.lastStateKey === key) return;
  room.lastStateKey = key;
  broadcast(room, 'state', { status: debate.status, currentRound: debate.currentRound });
}

// ---------------------------------------------------------------------------
// 执行器（旧 SSE 接口与主持控制复用）
// ---------------------------------------------------------------------------

/**
 * 执行一轮 / 剩余全部轮次。
 * - 每个引擎事件同时交给 onLegacyEvent（旧 SSE 响应）并应用到房间广播
 * - 成功：next 不发 done；run-all 末尾广播 state（若与上一轮重复则跳过）+ done {status:'finished'}
 * - 出错：live=null，广播 error {error, recoverable} + state，并把引擎状态恢复为 ready（可重试）
 * - 并发保护：引擎 running 或房间 runInFlight 时直接抛错（不触碰房间当前 live）
 */
async function executeRun(room, action, { onLegacyEvent } = {}) {
  const forward = ({ type, data }) => {
    if (typeof onLegacyEvent === 'function') {
      try {
        onLegacyEvent(type, data);
      } catch {
        /* 旧 SSE 连接可能已断开，不影响房间广播 */
      }
    }
    applyEngineEvent(room, { type, data });
  };

  let debate = debateEngine.getDebate(room.id);
  if (!debate) throw new Error('辩论不存在');
  // 与引擎语义保持一致：运行中 / 已结束在开始任何事件前就拒绝
  if (debate.status === 'running' || room.runInFlight) throw new Error('本场辩论正在进行中');
  if (debate.currentRound >= debate.rounds.length) {
    debate.status = 'finished';
    if (action === 'next') throw new Error('所有轮次已完成');
    // run-all 已在结束状态：旧接口照常 done（不报错）；房间补发收尾事件
    emitState(room, { force: false });
    broadcast(room, 'done', { status: 'finished' });
    return { message: '全部轮次已完成' };
  }

  room.runInFlight = true;
  try {
    if (action === 'next') {
      await debateEngine.runRound(room.id, forward);
      return undefined;
    }
    await debateEngine.runAllRounds(room.id, forward);
    // run-all 结束：最后一轮的 state 已在 round_end 时发过，这里去重；再发 done
    emitState(room, { force: false });
    broadcast(room, 'done', { status: 'finished' });
    return { message: '全部轮次已完成' };
  } catch (e) {
    const state = debateEngine.getDebate(room.id);
    // 引擎只对模型调用失败做了 ready 恢复；其它异常在这里兜底，保证可重试
    if (state && state.status === 'running' && state.currentRound < state.rounds.length) {
      state.status = 'ready';
    }
    room.live = null;
    const recoverable = state ? state.status !== 'finished' : false;
    broadcast(room, 'error', { error: e && e.message ? e.message : '执行失败', recoverable });
    // 出错后总是补发 state，确保前端（可能在 round_start 时本地置为 running）能恢复为 ready
    emitState(room, { force: true });
    throw e;
  } finally {
    room.runInFlight = false;
  }
}

/** 旧 /next-round 与主持控制 next 共用：执行单轮 */
async function runNext(roomId, opts = {}) {
  const room = ensureRoom(roomId);
  if (!room) throw new Error('辩论不存在');
  return executeRun(room, 'next', opts);
}

/** 旧 /run-all 与主持控制 run-all 共用：执行剩余全部轮次 */
async function runAll(roomId, opts = {}) {
  const room = ensureRoom(roomId);
  if (!room) throw new Error('辩论不存在');
  return executeRun(room, 'run-all', opts);
}

// ---------------------------------------------------------------------------
// 主持控制
// ---------------------------------------------------------------------------

function verifyHostToken(room, token) {
  if (typeof token !== 'string' || typeof room.hostToken !== 'string') return false;
  const given = Buffer.from(token, 'utf8');
  const expected = Buffer.from(room.hostToken, 'utf8');
  // 长度不同直接拒绝；长度相同用常量时间比较
  if (given.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

/**
 * 校验控制请求；成功时返回 { status: 202, body, start }，由路由先回 202 再调用 start() 后台执行。
 * 后台执行的事件全部走房间 SSE；出错已由 executeRun 广播 error/state。
 */
function controlRoom(roomId, body = {}) {
  const room = resolveRoom(roomId, { create: true });
  if (!room) return { status: 404, body: { error: '房间不存在' } };
  if (!verifyHostToken(room, body.hostToken)) return { status: 403, body: { error: '无主持权限' } };

  const action = body.action;
  if (action !== 'next' && action !== 'run-all') {
    return { status: 400, body: { error: '不支持的控制操作' } };
  }

  const debate = debateEngine.getDebate(room.id);
  if (!debate) {
    deleteRoom(room.id);
    return { status: 404, body: { error: '房间不存在' } };
  }
  if (debate.status === 'running' || room.runInFlight) {
    return { status: 409, body: { error: '辩论正在进行中，请稍候' } };
  }
  if (debate.status === 'finished' || debate.currentRound >= debate.rounds.length) {
    return { status: 409, body: { error: '辩论已结束' } };
  }

  return {
    status: 202,
    body: { ok: true, started: true, action },
    start: () => {
      // 同步启动：executeRun 会在返回 Promise 前就把引擎置为 running 并置 runInFlight，
      // 因此后续并发控制请求会立即拿到 409。
      const task = action === 'next' ? runNext(room.id) : runAll(room.id);
      task.catch(() => {
        /* 错误已经通过房间 SSE 的 error 事件广播 */
      });
      return task;
    },
  };
}

// ---------------------------------------------------------------------------
// 观众加入
// ---------------------------------------------------------------------------

/** POST /api/rooms/join：按 code 或 roomId 加入；返回 { session, snapshot }；找不到返回 null */
function joinRoom(rawCode, rawName, rawViewerId) {
  const room = resolveRoom(rawCode, { create: true });
  if (!room) return null;

  const rawId = normalizeViewerId(rawViewerId);
  const reusable = /^v_[A-Za-z0-9_-]{4,64}$/.test(rawId);
  let viewer = reusable ? room.viewers.get(rawId) || null : null;
  const viewerId = viewer ? viewer.viewerId : reusable ? rawId : newViewerId();

  const providedName = typeof rawName === 'string' && rawName.trim().length > 0;
  const fallbackName = viewer ? viewer.name : DEFAULT_NAME;
  const name = providedName ? normalizeName(rawName) : fallbackName;

  let nameChanged = false;
  if (viewer) {
    if (viewer.name !== name) {
      viewer.name = name;
      nameChanged = true;
    }
  } else {
    viewer = { viewerId, name, joinedAt: nowIso() };
    room.viewers.set(viewerId, viewer);
    nameChanged = true;
  }

  // 若该观众此刻在线（多标签页/重连），同步连接上的昵称并广播 presence
  if (nameChanged) {
    let touched = false;
    for (const conn of room.connections.values()) {
      if (conn.viewerId === viewerId) {
        conn.name = name;
        touched = true;
      }
    }
    if (touched) broadcastPresence(room);
  }

  const debate = debateEngine.getDebate(room.id);
  const session = {
    roomId: room.id,
    code: room.code,
    viewerId,
    name: viewer.name,
    topic: debate ? debate.topic : room.topic,
  };
  return { room, session, snapshot: buildSnapshot(room) };
}

module.exports = {
  // 房间
  ensureRoom,
  resolveRoom,
  createRoomForDebate,
  deleteRoom,
  listRooms,
  buildSnapshot,
  // SSE
  subscribe,
  // 互动
  joinRoom,
  postChat,
  postReaction,
  postVote,
  // 控制 / 执行
  controlRoom,
  runNext,
  runAll,
  verifyHostToken,
  // 常量（测试 / 文档用）
  HEARTBEAT_MS,
  CHAT_LIMIT,
  CHAT_THROTTLE_MS,
  REACTION_THROTTLE_MS,
};
