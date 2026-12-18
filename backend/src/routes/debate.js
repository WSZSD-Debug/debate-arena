const express = require('express');
const router = express.Router();
const debateEngine = require('../services/debateEngine');
const { getAllStyles, getAllPositions } = require('../data/debaterStyles');
const { streamSSE } = require('../utils/sse');
const roomHub = require('../realtime/roomHub');

const MAX_ROUNDS = 20;
const MAX_MATERIALS = 50;
const MAX_MATERIAL_CHARS = 5000;

router.get('/styles', (_req, res) => res.json({ styles: getAllStyles() }));
router.get('/positions', (_req, res) => res.json({ positions: getAllPositions() }));
router.get('/list', (_req, res) => res.json({ debates: debateEngine.listDebates() }));

router.get('/:id', (req, res) => {
  const debate = debateEngine.getDebate(req.params.id);
  if (!debate) return res.status(404).json({ error: '辩论不存在' });
  res.json({ debate: debateEngine.serialize(debate) });
});

// 本场资料库（含辩手联网搜到的网页）
router.get('/:id/library', (req, res) => {
  const debate = debateEngine.getDebate(req.params.id);
  if (!debate) return res.status(404).json({ error: '辩论不存在' });
  res.json({ sources: debate.library.list() });
});

router.post('/create', (req, res) => {
  const { id, topic, rounds, materials, modelConfig, allowWebSearch } = req.body || {};
  if (!id || !topic || !Array.isArray(rounds) || rounds.length === 0) {
    return res.status(400).json({ error: '缺少必要参数：id, topic, rounds' });
  }
  if (rounds.length > MAX_ROUNDS) return res.status(400).json({ error: `轮次不能超过 ${MAX_ROUNDS}` });

  const cleanMaterials = (Array.isArray(materials) ? materials : [])
    .slice(0, MAX_MATERIALS)
    .filter(m => m && typeof m.content === 'string' && m.content.trim())
    .map(m => ({
      title: String(m.title || '未命名资料').slice(0, 200),
      content: m.content.slice(0, MAX_MATERIAL_CHARS),
      url: typeof m.url === 'string' && /^https?:\/\//.test(m.url) ? m.url : undefined,
      // prep：来自备赛模块「用备赛资料开赛」的共享资料（不传时仍是 user/research，行为不变）
      origin: m.origin === 'research' ? 'research' : m.origin === 'prep' ? 'prep' : 'user',
    }));

  const debate = debateEngine.createDebate(id, {
    topic,
    rounds,
    materials: cleanMaterials,
    modelConfig: modelConfig || {},
    allowWebSearch: allowWebSearch !== false,
  });

  // 同时创建实时房间；room.code / hostToken 仅在此响应返回（公共接口不再暴露 hostToken）
  // 允许 ?code= 显式指定房间码（测试方便；body.code 也兼容）；非法/冲突则自动生成
  const explicitCode = req.query.code || (req.body && req.body.code);
  const room = roomHub.createRoomForDebate(debate.id, { code: explicitCode });
  res.json({
    success: true,
    debate: debateEngine.serialize(debate),
    room: room || undefined,
  });
});

// 执行单轮（SSE，旧接口）：保持原事件输出 + 末尾 done；同时把事件广播给房间订阅者
router.post('/:id/next-round', (req, res) => {
  if (!debateEngine.getDebate(req.params.id)) return res.status(404).json({ error: '辩论不存在' });
  // 确保房间存在，以便旧接口触发时房间订阅者也能收到广播（惰性建房间）
  roomHub.ensureRoom(req.params.id);
  streamSSE(res, send => roomHub.runNext(req.params.id, { onLegacyEvent: send }));
});

// 自动运行剩余全部轮次（SSE，旧接口）：保持原输出 + 末尾 done；房间另广播 state/done
router.post('/:id/run-all', (req, res) => {
  if (!debateEngine.getDebate(req.params.id)) return res.status(404).json({ error: '辩论不存在' });
  roomHub.ensureRoom(req.params.id);
  streamSSE(res, async send => {
    const result = await roomHub.runAll(req.params.id, { onLegacyEvent: send });
    return result ?? { message: '全部轮次已完成' };
  });
});

router.delete('/:id', (req, res) => {
  debateEngine.deleteDebate(req.params.id);
  roomHub.deleteRoom(req.params.id); // 清理房间：结束 SSE、清空内存状态
  res.json({ success: true });
});

module.exports = router;
