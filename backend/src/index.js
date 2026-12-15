require('dotenv').config();
const express = require('express');
const cors = require('cors');
const debateRoutes = require('./routes/debate');
const analysisRoutes = require('./routes/analysis');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

app.use('/api/debate', debateRoutes);
app.use('/api/analysis', analysisRoutes);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', message: '辩论竞技场后端已就绪' });
});

app.listen(PORT, () => {
  console.log(`辩论竞技场后端运行在 http://localhost:${PORT}`);
});