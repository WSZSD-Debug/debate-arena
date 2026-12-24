/**
 * 面板动作白名单：把前端面板发来的 { action, params } 映射为工作台 CLI 参数，
 * 并允许在子进程执行后合并多个只读命令的数据供页面一次渲染。
 *
 * 通过子进程执行（而非 Host 进程内直接 require runtime），有两个硬理由：
 * 1. 工作台 `--mock` 会在进程内替换 aiService 的全局模型工厂，子进程隔离避免污染 Host 的真实模型；
 * 2. 每次新建实例从磁盘最新状态读取，面板与手输 `/wb` 命令天然数据一致。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { DEFAULT_TIMEOUT_MS, PKG_ROOT } from './constants.js';
import { resolveRepoRoot } from './repo-root.js';
import { buildChildEnv, enqueue } from './runner.js';

/** 面板单次 JSON 输出最大字符数（3M 字符足够 8 轮辩论全文或完整提纲）。 */
const PANEL_JSON_LIMIT = 3 * 1024 * 1024;

function str(v, max = 4000) {
  return String(v ?? '').slice(0, max);
}

/**
 * 把动作映射为 CLI 参数数组（不含全局 --mock/--json 前缀）。
 * 不在白名单的动作一律拒绝。
 */
export function actionToArgv(action, params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const mockSuffix = p.mock === true ? [] : [];
  switch (action) {
    case 'overview': return [['--room-optional', 'status'], ['room', 'list']];
    case 'doctor': return [['doctor']];
    case 'guide': return [['guide']];
    case 'room.create': {
      const topic = str(p.topic, 300).trim();
      if (!topic) throw new Error('请输入辩题');
      const args = ['room', 'create', topic];
      if (p.name) args.push('--name', str(p.name, 100));
      if (['affirmative', 'negative', 'both'].includes(p.side)) args.push('--side', p.side);
      if (p.format) args.push('--format', str(p.format, 20));
      if (p.debateType && ['auto', 'value', 'policy'].includes(p.debateType)) args.push('--type', p.debateType);
      return [args];
    }
    case 'room.use': {
      const ref = str(p.room || p.ref || '', 100).trim();
      if (!ref) throw new Error('缺少要切换的房间 ID 或邀请码');
      return [['room', 'use', ref]];
    }
    case 'room.list': return [['room', 'list']];
    case 'outline.get': return [['outline']];
    case 'outline.generate': return [['outline', 'generate']];
    case 'suggestions.list': return [['suggestions']];
    case 'suggestions.generate': return [['suggestions', 'generate']];
    case 'materials.list': return [['materials', 'list']];
    case 'materials.add': {
      const title = str(p.title, 300).trim();
      const content = str(p.content, 20_000);
      const url = str(p.url, 1000).trim();
      if (!title) throw new Error('资料标题不能为空');
      if (!content && !url) throw new Error('资料内容与来源链接至少填一项');
      const args = ['materials', 'add', '--title', title];
      if (content) args.push('--content', content);
      if (url) args.push('--url', url);
      if (p.type) args.push('--type', str(p.type, 20));
      if (p.tags) args.push('--tags', str(p.tags, 200));
      if (p.need !== undefined && p.need !== '' && p.need !== null) args.push('--need', str(p.need, 20));
      if (p.verified === true) args.push('--verified');
      if (p.cred) args.push('--cred', str(p.cred, 20));
      return [args];
    }
    case 'materials.verify': {
      const ref = str(p.ref || p.index || p.id, 50);
      if (!ref) throw new Error('缺少资料序号');
      const args = ['materials', 'verify', ref];
      if (p.cred) args.push('--cred', str(p.cred, 20));
      return [args];
    }
    case 'materials.link': {
      const ref = str(p.ref || p.index || p.id, 50);
      if (!ref) throw new Error('缺少资料序号');
      const args = ['materials', 'link', ref];
      if (p.need) args.push('--need', str(p.need, 20));
      return [args];
    }
    case 'materials.delete': {
      const ref = str(p.ref || p.index || p.id, 50);
      if (!ref) throw new Error('缺少资料序号');
      return [['materials', 'delete', ref]];
    }
    case 'debate.run': {
      const preset = ['quick', 'standard', 'full'].includes(p.preset) ? p.preset : 'quick';
      return [['debate', 'run', '--preset', preset]];
    }
    case 'debate.list': return [['debate', 'list']];
    case 'debate.show': {
      const id = p.id ? str(p.id, 100) : '';
      return id ? [['debate', 'show', id, '--full']] : [['debate', 'show', '--full']];
    }
    case 'validate': {
      const args = ['validate'];
      if (p.debateId) args.push('--debate', str(p.debateId, 100));
      return [args];
    }
    case 'review': return [['review']];
    case 'note.add': {
      const text = str(p.text, 1000).trim();
      if (!text) throw new Error('笔记不能为空');
      return [['note', text]];
    }
    case 'export': return [['export']];
    case 'export.review': return [['review', '--export']];
    default:
      throw new Error(`不支持的面板操作「${str(action, 60)}」`);
  }
}

/** 跑一个命令并解析 `--json` 输出。 */
function runJsonOnce({ root, argv, mock, signal, timeoutMs }) {
  const cli = path.join(root, 'workbench', 'cli.js');
  const prefix = [];
  if (mock) prefix.push('--mock');
  prefix.push('--json', '--no-color');
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  return new Promise((resolve) => {
    const started = Date.now();
    let out = '';
    let err = '';
    let child;
    let settled = false;
    let timedOut = false;
    let timer;

    const finish = (code, spawnErr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (spawnErr) {
        resolve({ ok: false, exitCode: -1, elapsedMs: Date.now() - started, data: null, text: `无法启动工作台：${spawnErr.message}` });
        return;
      }
      let data = null;
      try {
        const trimmed = out.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) data = JSON.parse(trimmed);
      } catch {
        data = null;
      }
      const text = (out.trim() + (err.trim() ? '\n' + err.trim() : '')).slice(0, 20_000);
      const failed = code !== 0 || (data && typeof data === 'object' && typeof data.error === 'string');
      resolve({
        ok: !failed && !timedOut,
        exitCode: typeof code === 'number' ? code : -1,
        elapsedMs: Date.now() - started,
        data: failed && data ? data : data,
        text: timedOut ? `${text}\n[超时] 超过 ${Math.round(limit / 1000)} 秒未响应，已终止子进程` : text,
      });
    };

    const onAbort = () => {
      try { child?.kill(); } catch { /* ignore */ }
    };

    try {
      child = spawn(process.execPath, [cli, ...prefix, ...argv], {
        cwd: root,
        env: buildChildEnv(process.env),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      finish(-1, e);
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { if (out.length < PANEL_JSON_LIMIT) out += c; });
    child.stderr.on('data', (c) => { if (err.length < 65536) err += c; });
    child.on('error', (e) => finish(-1, e));
    child.on('close', (code) => finish(code, null));
    timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 2000).unref();
    }, limit);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * 执行一个面板动作（支持 overview 聚合多步读取）。全部经按仓库串行队列，避免并发写状态。
 */
export async function executePanelAction({ repoRoot, pkgRoot = PKG_ROOT, action, params = {}, mock = false, signal }) {
  const root = resolveRepoRoot({ repoRoot, pkgRoot }).repoRoot;
  return enqueue(root, async () => {
    if (action === 'overview') {
      const roomsRes = await runJsonOnce({ root, argv: ['room', 'list'], mock: false, signal });
      let statusRes = await runJsonOnce({ root, argv: ['status'], mock: false, signal });
      const hasRoom = Boolean(statusRes.data && statusRes.data.room);
      if (!statusRes.ok && !hasRoom) {
        statusRes = { ok: false, emptyRoom: true, text: statusRes.text };
      }
      return {
        ok: true,
        durationMs: 0,
        overview: {
          rooms: Array.isArray(roomsRes.data?.rooms) ? roomsRes.data.rooms : [],
          status: statusRes.data || null,
          currentRoom: statusRes.data?.room || null,
          hasRoom,
          message: statusRes.ok || hasRoom ? '' : (statusRes.text || ''),
        },
      };
    }

    const argvList = actionToArgv(action, params);
    const isLong = action === 'outline.generate' || action === 'suggestions.generate'
      || action === 'debate.run' || action === 'validate';
    const res = await runJsonOnce({
      root,
      argv: argvList[0],
      mock: Boolean(mock),
      signal,
      timeoutMs: isLong ? DEFAULT_TIMEOUT_MS : 120_000,
    });
    return {
      ok: res.ok,
      durationMs: res.elapsedMs,
      data: res.data,
      text: res.text,
      error: res.ok ? null : (res.data?.error || res.text || '执行失败'),
      action,
    };
  });
}

/** 注册面板数据接口（走 DSH 原生 connection.fetch 路由，自带鉴权与同源，不在聊天留痕）。 */
export function registerPanelRoutes(ctx, { repoRoot } = {}) {
  const routeBase = '/api/dsh-debate-workbench';
  ctx.inject(['connection'], (connCtx) => {
    const connection = connCtx.get ? connCtx.get('connection') : connCtx.connection;
    const registerFn = typeof connection?.fetch?.register === 'function' ? connection.fetch.register.bind(connection.fetch) : null;
    if (!registerFn) {
      ctx.logger?.warn?.('[dsh-debate-workbench] connection.fetch.register 不可用，面板接口未注册');
      return;
    }
    const registerOne = (subpath, handler) => {
      connCtx.effect(
        () => registerFn({
          path: `${routeBase}/${subpath}`,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: handler,
        }),
        `dsh-debate-workbench: route ${subpath}`,
      );
    };

    const readJson = async (request) => {
      try { return await request.json(); } catch { return {}; }
    };
    const jsonRes = (obj, status = 200) => Response.json(obj, { status, headers: { 'cache-control': 'no-store' } });

    registerOne('overview', async (request) => {
      try {
        const body = await readJson(request);
        const r = await executePanelAction({ repoRoot, action: 'overview', params: body, signal: request.signal });
        return jsonRes(r);
      } catch (e) { return jsonRes({ ok: false, error: e.message || String(e) }, 400); }
    });

    registerOne('action', async (request) => {
      try {
        const body = await readJson(request);
        if (!body || typeof body.action !== 'string') return jsonRes({ ok: false, error: '缺少 action 参数' }, 400);
        const r = await executePanelAction({
          repoRoot,
          action: body.action,
          params: body.params || {},
          mock: body.mock === true,
          signal: request.signal,
        });
        return jsonRes(r);
      } catch (e) { return jsonRes({ ok: false, error: e.message || String(e) }, 400); }
    });
  });
}
