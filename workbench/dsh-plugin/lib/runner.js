/** 子进程运行器：按仓库串行队列 + 有上限采集 + 环境过滤 + 取消与超时杀进程。 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  CAPTURE_LIMIT_CHARS,
  DEFAULT_TIMEOUT_MS,
  MAX_OUTPUT_CHARS,
} from './constants.js';
import { resolveRepoRoot } from './repo-root.js';
import { clip, validateAndNormalizeArgs } from './args.js';

/** 串行队列（按 key 隔离，默认 repoRoot）：上一个任务 settle 后才执行下一个，互不中断。 */
const queues = new Map();
export function enqueue(key, task) {
  const k = key || '__default__';
  const prev = queues.get(k) || Promise.resolve();
  const run = prev.then(() => task(), () => task());
  const tail = run.then(() => {}, () => {});
  queues.set(k, tail);
  const cleanup = () => {
    if (queues.get(k) === tail) queues.delete(k);
  };
  tail.then(cleanup, cleanup);
  return run;
}

/**
 * 子进程环境：不默认继承无关第三方凭据（黑名单剔除 GitHub/飞书/SSH 等敏感变量），
 * 保留系统、代理、模型与搜索相关变量；由工作台 CLI 自己读 backend/.env / 本机配置。
 */
const SENSITIVE_ENV_PATTERNS = [
  /^GITHUB_TOKEN$/i, /^GH_TOKEN$/i, /^GH_ENTERPRISE_TOKEN$/i,
  /^GITLAB_TOKEN$/i, /^GL_TOKEN$/i, /^GCM_/i, /^GITHUB_PAT$/i,
  /^FEISHU_/i, /^LARK_/i, /^WECHAT_/i, /^WECOM_/i,
  /^SSH_AUTH_SOCK$/i, /^NPM_TOKEN$/i, /^NPM_AUTH_TOKEN$/i, /^NODE_AUTH_TOKEN$/i,
];

export function buildChildEnv(env = process.env) {
  const childEnv = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (typeof v !== 'string') continue;
    if (SENSITIVE_ENV_PATTERNS.some(re => re.test(k))) continue;
    childEnv[k] = v;
  }
  delete childEnv.FORCE_COLOR;
  childEnv.ELECTRON_RUN_AS_NODE = '1';
  childEnv.NO_COLOR = '1';
  return childEnv;
}

/** 有界采集器：总长度不超过 limit，超长时保留尾部一半并记录丢弃量。 */
function createCapture(limit) {
  let buf = '';
  let dropped = 0;
  return {
    push(chunk) {
      buf += chunk;
      if (buf.length > limit) {
        const excess = buf.length - limit;
        buf = buf.slice(excess);
        dropped += excess;
      }
    },
    text() {
      return dropped ? `…（前文已丢弃约 ${dropped} 字符）…\n${buf}` : buf;
    },
  };
}

/** 构造 CLI 调用：返回传给 node 的脚本路径与参数数组。 */
export function buildCliInvocation({ repoRoot, args, mock = false, room, cliPath, nodePath = process.execPath } = {}) {
  const cli = cliPath || path.join(repoRoot, 'workbench', 'cli.js');
  const r = validateAndNormalizeArgs(args, { allowString: true });
  if (!r.ok) return { nodePath, cli, argv: null, error: r.error };
  const prefix = [];
  if (mock === true) prefix.push('--mock');
  if (typeof room === 'string' && room.trim()) prefix.push('--room', room.trim());
  prefix.push('--no-color');
  return { nodePath, cli, argv: [...prefix, ...r.args] };
}

/**
 * 运行一次工作台 CLI 子进程（经过按仓库串行队列）。
 */
export async function runWorkbench({
  repoRoot,
  args,
  mock = false,
  room,
  signal,
  env = process.env,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  nodePath = process.execPath,
  cliPath,
  maxOutputChars = MAX_OUTPUT_CHARS,
  cwd,
  pkgRoot,
  captureLimit = CAPTURE_LIMIT_CHARS,
} = {}) {
  // 参数先校验：非法类型立即报错，不解析仓库、不启动子进程
  const checked = validateAndNormalizeArgs(args, { allowString: true });
  if (!checked.ok) {
    return { ok: false, exitCode: 2, output: checked.error, truncated: false, elapsedMs: 0 };
  }
  let root;
  try {
    root = resolveRepoRoot({ repoRoot, env, pkgRoot }).repoRoot;
  } catch (error) {
    return { ok: false, exitCode: -1, output: error.message, truncated: false, elapsedMs: 0 };
  }

  if (signal?.aborted) {
    return { ok: false, exitCode: -1, output: '[已取消] 调用在执行前已被取消。', truncated: false, elapsedMs: 0 };
  }

  return enqueue(root, () => new Promise((resolve) => {
    const startedAt = Date.now();
    const outCap = createCapture(captureLimit);
    const errCap = createCapture(captureLimit);
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let spawnError;
    let timer;
    let killTimer;
    let child;

    const { cli, argv: cliArgs } = buildCliInvocation({
      repoRoot: root, args: checked.args, mock, room, cliPath, nodePath,
    });
    const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    };

    const finish = (exitCode) => {
      if (settled) return;
      settled = true;
      cleanup();
      const outText = outCap.text().replace(/\s+$/, '');
      const errText = errCap.text().replace(/\s+$/, '');
      // 成功时也拼接 stderr 警告（若存在），不丢弃有用提示
      let output = [outText, errText].filter(Boolean).join('\n');
      if (timedOut) {
        output = `${output}\n[超时] 工作台命令运行超过 ${Math.round(limit / 1000)} 秒，已终止；可先用 --mock 走通流程，或拆成更小的命令。`.trim();
      } else if (aborted) {
        output = `${output}\n[已取消] 工作台命令被调用方中止。`.trim();
      } else if (spawnError) {
        output = `无法启动工作台 CLI（${nodePath}）：${spawnError.message}`;
      }
      if (!output) {
        output = exitCode === 0 ? '（命令成功，无输出）' : `（命令失败，退出码 ${exitCode}，无输出）`;
      }
      const clipped = clip(output, maxOutputChars);
      resolve({
        ok: exitCode === 0 && !timedOut && !aborted && !spawnError,
        exitCode: typeof exitCode === 'number' ? exitCode : -1,
        output: clipped.text,
        truncated: clipped.truncated,
        elapsedMs: Date.now() - startedAt,
      });
    };

    const killChild = () => {
      const pid = child?.pid;
      try { child?.kill(); } catch { /* 已退出 */ }
      killTimer = setTimeout(() => {
        // Windows 用 taskkill 杀整棵子进程树，避免残留孙进程
        if (process.platform === 'win32' && pid) {
          try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).unref(); } catch { /* ignore */ }
        }
        try { child?.kill('SIGKILL'); } catch { /* 已退出 */ }
      }, 2000);
      if (typeof killTimer.unref === 'function') killTimer.unref();
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };

    try {
      child = spawn(nodePath, [cli, ...cliArgs], {
        cwd: cwd || root,
        env: buildChildEnv(env),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      spawnError = error;
      finish(-1);
      return;
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { outCap.push(chunk); });
    child.stderr.on('data', (chunk) => { errCap.push(chunk); });
    child.on('error', (error) => { spawnError = error; finish(-1); });
    child.on('close', (code) => { finish(code === null ? -1 : code); });

    timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, limit);

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  }));
}
