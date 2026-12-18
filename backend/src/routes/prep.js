/**
 * 备赛辅助路由：全部挂载在 /api/prep 下（见 docs/dev-contract.md 2.2）。
 * 错误统一 { error: '中文信息' }；
 * - 参数/校验错误 400；权限 403；不存在 404；状态冲突（无提纲生成检索建议、url 重复）409；
 * - 模型/搜索等上游失败 502；未预期异常 500。
 *
 * 默认导出是可直接 app.use('/api/prep', router) 的 Router；
 * 测试/注入可用 createPrepRouter({ dataFile, searchProvider, service })。
 */
const express = require('express');
const { createPrepService } = require('../prep');
const { PrepError } = require('../prep/errors');

function createPrepRouter(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const router = express.Router();
  let service = opts.service || null;
  const getService = () => {
    if (!service) {
      service = createPrepService({ dataFile: opts.dataFile, searchProvider: opts.searchProvider });
    }
    return service;
  };

  // 统一异常处理：PrepError → 对应状态码 + { error }；其它 → 500 中文提示（细节只进服务端日志）
  const handle = fn => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof PrepError) return res.status(e.status).json({ error: e.message });
      console.error('[prep] 未处理异常：', e);
      return res.status(500).json({ error: '服务器内部错误，请稍后重试' });
    }
  };

  // ---------- 房间 ----------
  router.post('/rooms', handle(async (req, res) => {
    const room = getService().createRoom(req.body || {});
    res.status(201).json({ room });
  }));

  router.post('/rooms/join', handle(async (req, res) => {
    const room = getService().joinRoom(req.body || {});
    res.json({ room });
  }));

  router.get('/rooms', handle(async (req, res) => {
    const rooms = getService().listRooms(req.query.memberId);
    res.json({ rooms });
  }));

  router.get('/rooms/:id', handle(async (req, res) => {
    res.json({ room: getService().getRoom(req.params.id) });
  }));

  router.patch('/rooms/:id', handle(async (req, res) => {
    res.json({ room: getService().patchRoom(req.params.id, req.body || {}) });
  }));

  // ---------- 智能引导（确定性，不调用模型） ----------
  router.get('/rooms/:id/guide', handle(async (req, res) => {
    res.json({ guide: getService().getGuide(req.params.id) });
  }));

  // ---------- 提纲 / 检索建议（模型） ----------
  router.post('/rooms/:id/outline', handle(async (req, res) => {
    const room = await getService().generateOutline(req.params.id, req.body || {});
    res.json({ room });
  }));

  router.post('/rooms/:id/evidence-suggestions', handle(async (req, res) => {
    const room = await getService().generateEvidenceSuggestions(req.params.id, req.body || {});
    res.json({ room });
  }));

  // ---------- 检索（联网搜索 → 共享资料） ----------
  router.post('/rooms/:id/research', handle(async (req, res) => {
    const result = await getService().research(req.params.id, req.body || {});
    res.json(result);
  }));

  // ---------- 共享资料 ----------
  router.post('/rooms/:id/materials', handle(async (req, res) => {
    res.json(getService().addMaterial(req.params.id, req.body || {}));
  }));

  router.patch('/rooms/:id/materials/:mid', handle(async (req, res) => {
    res.json(getService().patchMaterial(req.params.id, req.params.mid, req.body || {}));
  }));

  router.delete('/rooms/:id/materials/:mid', handle(async (req, res) => {
    const memberId = req.query.memberId !== undefined
      ? req.query.memberId
      : (req.body && req.body.memberId);
    res.json(getService().deleteMaterial(req.params.id, req.params.mid, memberId));
  }));

  router.post('/rooms/:id/materials/:mid/like', handle(async (req, res) => {
    res.json(getService().toggleLike(req.params.id, req.params.mid, req.body || {}));
  }));

  router.post('/rooms/:id/materials/:mid/comments', handle(async (req, res) => {
    res.json(getService().addComment(req.params.id, req.params.mid, req.body || {}));
  }));

  // ---------- 提纲 PATCH ----------
  router.patch('/rooms/:id/dossier', handle(async (req, res) => {
    res.json({ room: getService().patchDossier(req.params.id, req.body || {}) });
  }));

  // ---------- 培训验证 ----------
  router.post('/rooms/:id/validation', handle(async (req, res) => {
    res.json(getService().validate(req.params.id, req.body || {}));
  }));

  // ---------- 导出 Markdown ----------
  router.get('/rooms/:id/export', handle(async (req, res) => {
    res.json(getService().exportRoom(req.params.id));
  }));

  // 保留一个轻量健康检查（原占位接口的兼容；不参与契约）
  router.get('/health', (_req, res) => res.json({ status: 'ok', module: 'prep' }));

  // 路由级错误兜底：JSON 解析失败/请求体过大等（Express 默认会返回 HTML）
  // eslint-disable-next-line no-unused-vars
  router.use((err, _req, res, _next) => {
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      return res.status(400).json({ error: '请求体不是合法的 JSON' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: '请求体过大' });
    }
    console.error('[prep] 路由异常：', err);
    return res.status(500).json({ error: '服务器内部错误，请稍后重试' });
  });

  return router;
}

const defaultRouter = createPrepRouter();
module.exports = defaultRouter;
module.exports.createPrepRouter = createPrepRouter;
