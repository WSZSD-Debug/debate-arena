const express = require('express');
const router = express.Router();
const debateEngine = require('../services/debateEngine');
const { getAllStyles, getAllPositions } = require('../data/debaterStyles');
const { streamSSE } = require('../utils/sse');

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
      origin: m.origin === 'research' ? 'research' : 'user',
    }));

  const debate = debateEngine.createDebate(id, {
    topic,
    rounds,
    materials: cleanMaterials,
    modelConfig: modelConfig || {},
    allowWebSearch: allowWebSearch !== false,
  });
  res.json({ success: true, debate: debateEngine.serialize(debate) });
});

// 执行单轮（SSE）
router.post('/:id/next-round', (req, res) => {
  if (!debateEngine.getDebate(req.params.id)) return res.status(404).json({ error: '辩论不存在' });
  streamSSE(res, send => debateEngine.runRound(req.params.id, ({ type, data }) => send(type, data)));
});

// 自动运行剩余全部轮次（SSE）
router.post('/:id/run-all', (req, res) => {
  if (!debateEngine.getDebate(req.params.id)) return res.status(404).json({ error: '辩论不存在' });
  streamSSE(res, async send => {
    await debateEngine.runAllRounds(req.params.id, ({ type, data }) => send(type, data));
    return { message: '全部轮次已完成' };
  });
});

router.delete('/:id', (req, res) => {
  debateEngine.deleteDebate(req.params.id);
  res.json({ success: true });
});

module.exports = router;
