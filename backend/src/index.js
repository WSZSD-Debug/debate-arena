require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { getSearchProvider } = require('./search/webSearch');

function createApp() {
  const debateRoutes = require('./routes/debate');
  const analysisRoutes = require('./routes/analysis');
  const roomRoutes = require('./routes/rooms');
  const prepRoutes = require('./routes/prep');

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.use('/api/debate', debateRoutes);
  app.use('/api/analysis', analysisRoutes);
  app.use('/api/rooms', roomRoutes);
  app.use('/api/prep', prepRoutes);

  app.get('/api/health', (_req, res) => {
    const search = getSearchProvider();
    res.json({ status: 'ok', webSearch: search ? search.name : null });
  });
  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 3001;
  createApp().listen(PORT, () => {
    const search = getSearchProvider();
    console.log(`辩论竞技场后端运行在 http://localhost:${PORT}`);
    console.log(search ? `联网搜索：${search.name}` : '联网搜索：未配置（Agent 只使用资料库）');
  });
}

module.exports = { createApp };
