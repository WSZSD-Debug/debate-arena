const express = require('express');
const router = express.Router();
const { analyzeTopic, searchMaterials } = require('../services/analysisService');

// 辩题全面分析（SSE流式）
router.post('/topic', async (req, res) => {
  try {
    const { topic, modelConfig } = req.body;
    if (!topic) return res.status(400).json({ error: '缺少辩题' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    res.write(`event: status\ndata: ${JSON.stringify({ message: '正在分析辩题...' })}\n\n`);

    const result = await analyzeTopic(topic, modelConfig || {});

    res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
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

// 搜索辩题相关材料（SSE流式）
router.post('/materials', async (req, res) => {
  try {
    const { topic, modelConfig } = req.body;
    if (!topic) return res.status(400).json({ error: '缺少辩题' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    res.write(`event: status\ndata: ${JSON.stringify({ message: '正在搜索相关资料...' })}\n\n`);

    const result = await searchMaterials(topic, modelConfig || {});

    res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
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

module.exports = router;