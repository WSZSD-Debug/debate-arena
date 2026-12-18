/**
 * 竞技场实时房间路由（挂载在 /api/rooms，见 docs/dev-contract.md 1.3）
 *
 *   GET    /                  房间列表
 *   POST   /join              按房间码 / roomId 加入（返回 session + snapshot）
 *   GET    /:roomId           房间快照
 *   GET    /:roomId/stream    SSE：snapshot → 增量事件；15s 心跳
 *   POST   /:roomId/chat      聊天（1–200 字，600ms 节流）
 *   POST   /:roomId/reaction  应援（300ms 同 type 节流）
 *   POST   /:roomId/vote      投票（可改票）
 *   POST   /:roomId/control   主持控制（next / run-all，hostToken 鉴权）
 *
 * 除房间列表外，其余接口对"引擎里存在但尚未建房间"的旧辩论会惰性建房间（roomHub.resolveRoom）。
 * 房间/辩论不存在统一 404 { error: '房间不存在' }。
 */
const express = require('express');
const roomHub = require('../realtime/roomHub');

const router = express.Router();

function sendResult(res, result) {
  if (result && typeof result.start === 'function') {
    // 先回 202，再同步启动后台执行（start 会立刻把引擎置为 running）
    res.status(result.status).json(result.body);
    result.start();
    return;
  }
  res.status(result.status).json(result.body);
}

// 房间列表（按 createdAt 倒序）
router.get('/', (_req, res) => {
  res.json({ rooms: roomHub.listRooms() });
});

// 按房间码加入（也允许直接传 roomId）
router.post('/join', (req, res) => {
  const { code, name, viewerId } = req.body || {};
  if (typeof code !== 'string' || !code.trim()) {
    return res.status(400).json({ error: '请输入房间码' });
  }
  const joined = roomHub.joinRoom(code, name, viewerId);
  if (!joined) return res.status(404).json({ error: '房间不存在' });
  return res.json({ session: joined.session, snapshot: joined.snapshot });
});

// 房间快照
router.get('/:roomId', (req, res) => {
  const room = roomHub.resolveRoom(req.params.roomId, { create: true });
  if (!room) return res.status(404).json({ error: '房间不存在' });
  return res.json({ snapshot: roomHub.buildSnapshot(room) });
});

// SSE 观战流
router.get('/:roomId/stream', (req, res) => {
  const room = roomHub.resolveRoom(req.params.roomId, { create: true });
  if (!room) return res.status(404).json({ error: '房间不存在' });
  roomHub.subscribe(room, req, res, { viewerId: req.query.viewerId, name: req.query.name });
  // 连接生命周期（心跳、清理、presence）由 roomHub.subscribe 管理
});

function withRoom(req, res) {
  const room = roomHub.resolveRoom(req.params.roomId, { create: true });
  if (!room) {
    res.status(404).json({ error: '房间不存在' });
    return null;
  }
  return room;
}

router.post('/:roomId/chat', (req, res) => {
  const room = withRoom(req, res);
  if (!room) return undefined;
  return sendResult(res, roomHub.postChat(room, req.body || {}));
});

router.post('/:roomId/reaction', (req, res) => {
  const room = withRoom(req, res);
  if (!room) return undefined;
  return sendResult(res, roomHub.postReaction(room, req.body || {}));
});

router.post('/:roomId/vote', (req, res) => {
  const room = withRoom(req, res);
  if (!room) return undefined;
  return sendResult(res, roomHub.postVote(room, req.body || {}));
});

router.post('/:roomId/control', (req, res) => {
  // controlRoom 自己处理房间不存在（404）与鉴权（403），避免先建房间再鉴权
  return sendResult(res, roomHub.controlRoom(req.params.roomId, req.body || {}));
});

module.exports = router;
