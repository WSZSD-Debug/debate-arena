const express = require('express');
const router = express.Router();
const debateEngine = require('../services/debateEngine');
const { getAllStyles, getAllPositions } = require('../data/debaterStyles');
const { analyzeTopic, searchMaterials } = require('../services/analysisService');

// 获取可用辩手风格列表
router.get('/styles', (_req, res) => {
  res.json({ styles: getAllStyles() });
});

// 获取辩位列表
router.get('/positions', (_req, res) => {
  res.json({ positions: getAllPositions() });
});

// 获取辩论列表
router.get('/list', (_req, res) => {
  res.json({ debates: debateEngine.listDebates() });
});

// 获取单场辩论状态
router.get('/:id', (req, res) => {
  const debate = debateEngine.getDebate(req.params.id);
  if (!debate) return res.status(404).json({ error: '辩论不存在' });
  res.json({ debate });
});

// 创建新辩论
router.post('/create', (req, res) => {
  try {
    const { id, topic, rounds, materials, modelConfig } = req.body;
    if (!id || !topic || !rounds || !Array.isArray(rounds) || rounds.length === 0) {
      return res.status(400).json({ error: '缺少必要参数：id, topic, rounds' });
    }

    const debate = debateEngine.createDebate(id, {
      topic,
      rounds,
      materials: materials || [],
      modelConfig: modelConfig || {},
    });

    res.json({ success: true, debate });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 执行单轮辩论
router.post('/:id/next-round', async (req, res) => {
  try {
    const debate = debateEngine.getDebate(req.params.id);
    if (!debate) return res.status(404).json({ error: '辩论不存在' });

    // 设置 SSE 响应头用于流式输出
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    const result = await debateEngine.runRound(req.params.id, ({ type, data }) => {
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    });

    res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
    res.end();
  } catch (e) {
    // 如果已经设置SSE头，用SSE格式发错误
    if (res.headersSent) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`);
      res.end();
    } else {
      res.status(500).json({ error: e.message });
    }
  }
});

// 自动运行全部轮次
router.post('/:id/run-all', async (req, res) => {
  try {
    const debate = debateEngine.getDebate(req.params.id);
    if (!debate) return res.status(404).json({ error: '辩论不存在' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    await debateEngine.runAllRounds(req.params.id, ({ type, data }) => {
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    });

    res.write(`event: done\ndata: ${JSON.stringify({ message: '全部轮次已完成' })}\n\n`);
    res.end();
  } catch (e) {
    if (res.headersSent) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`);
      res.end();
    } else {
      res.status(500).json({ error: e.message });
    }
  }
});

// 删除辩论
router.delete('/:id', (req, res) => {
  debateEngine.deleteDebate(req.params.id);
  res.json({ success: true });
});

module.exports = router;