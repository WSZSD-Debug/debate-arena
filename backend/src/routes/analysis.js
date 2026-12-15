const express = require('express');
const router = express.Router();
const { analyzeTopic, searchMaterials } = require('../services/analysisService');
const { streamSSE } = require('../utils/sse');

// 辩题分析（SSE）
router.post('/topic', (req, res) => {
  const { topic, modelConfig } = req.body || {};
  if (!topic) return res.status(400).json({ error: '缺少辩题' });
  streamSSE(res, async send => {
    send('status', { message: '正在分析辩题...' });
    return analyzeTopic(topic, modelConfig || {});
  });
});

// 资料研究 Agent（SSE）：推送每一次搜索调用和结果
router.post('/materials', (req, res) => {
  const { topic, modelConfig } = req.body || {};
  if (!topic) return res.status(400).json({ error: '缺少辩题' });
  streamSSE(res, async send => {
    send('status', { message: '正在规划搜索...' });
    return searchMaterials(topic, modelConfig || {}, {
      onEvent: ({ type, data }) => {
        if (type === 'tool_call' || type === 'tool_result') send(type, data);
      },
    });
  });
});

module.exports = router;
