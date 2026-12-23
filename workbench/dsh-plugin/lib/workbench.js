/**
 * dsh-debate-workbench 插件实现细节（不依赖 DSH 运行时，可在普通 Node 中测试）。
 *
 * 做什么：在 DSH 会话里提供三个入口，都指向 debate-arena 仓库自带的终端备赛工作台
 * （`workbench/cli.js`，单进程 Node CLI，不使用 Web 服务）：
 *   1. 模型工具 `debate_workbench`：执行工作台命令并返回文本输出；
 *   2. 斜杠命令 `/workbench`：用户直接运行工作台命令（默认 `status`）；
 *   3. 内嵌技能 `debate-workbench`：一步步备赛的操作说明（由 index.js 注册）。
 *
 * 红线：不打印/不落盘模型 Key（工作台 CLI 自己只显示 Key 来源）；不修改 backend 业务模块；
 * 子进程输出有上限并标注截断；超时/取消会终止子进程。
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 模型工具/斜杠命令名（与现有 DSH 工具、命令无重名）。 */
export const TOOL_NAME = 'debate_workbench';
export const COMMAND_NAME = 'workbench';
/** 内嵌技能名：与仓库 `workbench/dsh-skill/debate-workbench` 一致。 */
export const SKILL_NAME = 'debate-workbench';

/** 工具与命令的默认超时：10 分钟（真实模型完整提纲/8 轮开赛通常不超过 2 分钟）。 */
export const DEFAULT_TIMEOUT_MS = 600_000;
/** 工具输出上限（字符）：约 4–5k token，超长截断并提示换更具体的子命令。 */
export const MAX_OUTPUT_CHARS = 18_000;
/** 斜杠命令输出上限（字符）。 */
export const MAX_COMMAND_OUTPUT_CHARS = 15_000;

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
/** 插件包根目录（`package.json` 所在目录）。 */
export const PKG_ROOT = path.resolve(LIB_DIR, '..');

/** 判定一个目录是否为 debate-arena 仓库根目录。 */
export function isRepoRoot(dir) {
  return typeof dir === 'string' && dir.length > 0
    && existsSync(path.join(dir, 'workbench', 'cli.js'))
    && existsSync(path.join(dir, 'workbench', 'lib', 'commands.js'));
}

/**
 * 定位 debate-arena 仓库根目录。
 * 顺序：显式配置 repoRoot → 环境变量 DEBATE_ARENA_ROOT → 插件包相对位置
 * （`<repo>/workbench/dsh-plugin`，含 pnpm `link:` 安装后 ESM 解析真实路径的情况）→ 从包目录向上查找。
 * 找不到时抛出带候选路径的中文错误，提示配置 repoRoot 或 DEBATE_ARENA_ROOT。
 */
export function resolveRepoRoot({ repoRoot, env = process.env, pkgRoot = PKG_ROOT } = {}) {
  const tried = [];
  const candidates = [];
  if (typeof repoRoot === 'string' && repoRoot.trim()) candidates.push(repoRoot.trim());
  const envRoot = typeof env?.DEBATE_ARENA_ROOT === 'string' ? env.DEBATE_ARENA_ROOT : undefined;
  if (typeof envRoot === 'string' && envRoot.trim()) candidates.push(envRoot.trim());
  // 源码/链接安装：包目录就是 <repo>/workbench/dsh-plugin
  candidates.push(path.resolve(pkgRoot, '..', '..'));
  // 向上逐级查找（覆盖包被放在仓库内其它子目录的情况）
  let cur = path.resolve(pkgRoot);
  for (let i = 0; i < 8; i += 1) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    candidates.push(parent);
    cur = parent;
  }
  for (const candidate of [...new Set(candidates)]) {
    tried.push(candidate);
    if (isRepoRoot(candidate)) return { repoRoot: candidate, tried };
  }
  throw new Error(
    `未找到 debate-arena 仓库（需包含 workbench/cli.js）。已检查：${tried.join('；')}。`
    + '请在插件配置里设置 repoRoot，或设置环境变量 DEBATE_ARENA_ROOT 指向仓库根目录。',
  );
}

/** 解析 JSON 风格的纯量 frontmatter 值（支持双引号 JSON 字符串与单引号字符串）。 */
function unquote(value) {
  const v = value.trim();
  if (v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/** 拆分 `---` frontmatter 与正文；只解析顶层 `key: value` 行，足够读取 name/description/whenToUse。 */
export function parseFrontmatter(text) {
  const raw = String(text ?? '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (!match) return { data: {}, body: raw };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    data[m[1]] = unquote(m[2]);
  }
  return { data, body: raw.slice(match[0].length) };
}

/** 读取插件内嵌技能（`skills/debate-workbench/SKILL.md`），返回注册所需字段。 */
export function loadSkill(pkgRoot = PKG_ROOT) {
  const file = path.join(pkgRoot, 'skills', SKILL_NAME, 'SKILL.md');
  const text = readFileSync(file, 'utf8');
  const { data, body } = parseFrontmatter(text);
  const name = data.name || SKILL_NAME;
  const description = data.description || '';
  if (!description) throw new Error(`技能文件缺少 description：${file}`);
  const skill = {
    name,
    description,
    content: body.replace(/^\r?\n+/, ''),
    file,
  };
  if (data.whenToUse) skill.whenToUse = data.whenToUse;
  return skill;
}

/** 按 shell 习惯拆分带引号的参数串（`/workbench materials add --title "标题"`）。 */
export function splitArgs(input) {
  const text = String(input ?? '');
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === quote) { quote = null; continue; }
      if (quote === '"' && ch === '\\' && i + 1 < text.length && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        cur += text[i + 1];
        i += 1;
        continue;
      }
      cur += ch;
      has = true;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) {
      if (has) { out.push(cur); cur = ''; has = false; }
      continue;
    }
    cur += ch;
    has = true;
  }
  if (has) out.push(cur);
  return out;
}

/**
 * 规范化参数：接受字符串数组或命令行字符串；容忍误带的前导 `node` / `workbench/cli.js`；
 * 空参数等于 `status`。
 */
export function normalizeArgs(args) {
  let list = Array.isArray(args)
    ? args.map((v) => String(v))
    : typeof args === 'string' ? splitArgs(args) : [];
  if (list.length && /^(?:node|node\.exe)$/i.test(list[0])) list = list.slice(1);
  if (list.length && /(?:^|[\\/])workbench[\\/]cli\.js$/i.test(list[0])) list = list.slice(1);
  if (!list.length) return ['status'];
  return list;
}

/** 截断超长文本：保留头部与尾部，中间明确标注省略字符数。 */
export function clip(text, max = MAX_OUTPUT_CHARS) {
  const s = String(text ?? '');
  const limit = Math.max(500, Number.isFinite(max) ? Math.floor(max) : MAX_OUTPUT_CHARS);
  if (s.length <= limit) return { text: s, truncated: false };
  const tail = Math.min(1500, Math.floor(limit * 0.12));
  const head = Math.max(0, limit - tail - 120);
  const omitted = s.length - head - tail;
  return {
    text: `${s.slice(0, head)}\n…（输出过长，中间省略 ${omitted} 字符；可换更具体的子命令分次查看）…\n${s.slice(-tail)}`,
    truncated: true,
  };
}

/** 构造工作台 CLI 调用：`<node> <cli> [--mock] [--room X] --no-color <args...>`。 */
export function buildCliInvocation({ repoRoot, args, mock = false, room, cliPath, nodePath = process.execPath } = {}) {
  const cli = cliPath || path.join(repoRoot, 'workbench', 'cli.js');
  const cliArgs = normalizeArgs(args);
  const prefix = [];
  if (mock === true) prefix.push('--mock');
  if (typeof room === 'string' && room.trim()) prefix.push('--room', room.trim());
  prefix.push('--no-color');
  // argv 是传给 node 的参数（不含 node 自身）；cli 是脚本路径（脚本不是 Windows 可执行文件，不能直接 spawn）。
  return { nodePath, cli, argv: [...prefix, ...cliArgs] };
}

/** 构造子进程环境：Electron-as-node 需要 ELECTRON_RUN_AS_NODE=1；关闭强制颜色。 */
export function buildChildEnv(env = process.env) {
  const childEnv = { ...env, ELECTRON_RUN_AS_NODE: '1', NO_COLOR: '1' };
  delete childEnv.FORCE_COLOR;
  return childEnv;
}

/**
 * 运行一次工作台命令。
 * @param {object} opts
 * @param {string} [opts.repoRoot] 仓库根目录（缺省自动定位）
 * @param {string[]|string} [opts.args] 工作台 CLI 参数
 * @param {boolean} [opts.mock] 追加 `--mock`
 * @param {string} [opts.room] 追加 `--room <房间ID|邀请码>`
 * @param {AbortSignal} [opts.signal] 取消信号（取消时终止子进程）
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {number} [opts.timeoutMs]
 * @param {string} [opts.nodePath] 默认 process.execPath（DSH 下是 Electron 可执行文件，配合 ELECTRON_RUN_AS_NODE=1）
 * @param {string} [opts.cliPath]
 * @param {number} [opts.maxOutputChars]
 * @param {string} [opts.cwd]
 * @returns {Promise<{ok:boolean, exitCode:number, output:string, truncated:boolean, elapsedMs:number}>}
 */
export function runWorkbench({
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
} = {}) {
  let root;
  try {
    root = resolveRepoRoot({ repoRoot, env }).repoRoot;
  } catch (error) {
    return Promise.resolve({
      ok: false,
      exitCode: -1,
      output: error.message,
      truncated: false,
      elapsedMs: 0,
    });
  }
  const { nodePath: node, cli, argv: cliArgs } = buildCliInvocation({ repoRoot: root, args, mock, room, cliPath, nodePath });
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let spawnError;
    let timer;
    let killTimer;
    let child;

    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    };

    const finish = (exitCode) => {
      if (settled) return;
      settled = true;
      cleanup();
      const outText = stdout.replace(/\s+$/, '');
      const errText = stderr.replace(/\s+$/, '');
      let output = exitCode === 0 && !timedOut && !aborted && !spawnError
        ? (outText || errText)
        : [outText, errText].filter(Boolean).join('\n');
      if (timedOut) {
        output = `${output}\n[超时] 工作台命令运行超过 ${Math.round(limit / 1000)} 秒，已终止；可先用 --mock 走通流程，或拆成更小的命令。`.trim();
      } else if (aborted) {
        output = `${output}\n[已取消] 工作台命令被调用方中止。`.trim();
      } else if (spawnError) {
        output = `无法启动工作台 CLI（${node}）：${spawnError.message}`;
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
      try { child?.kill(); } catch { /* 已退出 */ }
      killTimer = setTimeout(() => {
        try { child?.kill('SIGKILL'); } catch { /* 已退出 */ }
      }, 3000);
      if (typeof killTimer.unref === 'function') killTimer.unref();
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };

    try {
      child = spawn(node, [cli, ...cliArgs], {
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
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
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
  });
}

/** 模型工具 `debate_workbench` 的说明（面向模型：何时用、参数、耗时与红线）。 */
export const TOOL_DESCRIPTION = 'debate-arena 终端备赛工作台：在 DSH 里一步步完成备赛闭环——辩题/房间 → 智能引导 → 论点提纲 → 证据检索建议与共享资料 → 模拟开赛（模型辩手逐轮发言、引用校验）→ 培训验证（8 指标）→ 复盘与 Markdown 导出；数据读写 debate-arena 仓库的本地备赛数据文件，不启动网站。'
  + ' args 传工作台 CLI 参数数组（不要带 node 或 workbench/cli.js，相对路径按仓库根目录解析）：[] 或 ["status"] 看总览，["guide"] 看就绪度与下一步，["room","list"] / ["room","create","辩题","--side","affirmative","--format","华辩"] / ["room","use","序号|ID|邀请码"]，["outline","generate"] 生成提纲，["outline"] 查看，["suggestions","generate"] / ["suggestions"]，["materials","add","--title","…","--content","…","--url","https://…","--need","1","--verified","--cred","high"]，["materials","list"] / ["materials","verify","1","--cred","high"] / ["materials","link","1","--need","1","--suggestion","1"]，["research","--suggestion","1"]，["debate","run","--preset","quick|standard|full"]，["debate","list"] / ["debate","show","ID"]，["validate"]，["review"] / ["review","--short"]，["note","…"]，["export"] / ["review","--export"]。'
  + ' 真实模型生成/开赛耗时约 30–120 秒；先看 status/guide 再逐步推进。mock=true 或参数带 --mock 为离线演示（假模型+假搜索，秒回，内容仅演示）。room 可临时指定房间（房间 ID 或邀请码）而不改当前房间。输出是有上限的文本（超长会截断）；更细的语义见 debate-workbench 技能说明。不要编造证据或数据，提纲与检索建议都是需用户核实的草稿；不要把模型 Key 写进命令或输出。';

/**
 * 构造 `debate_workbench` 工具定义（DSH tools.register 契约：parameters 为 JSON Schema，
 * output 必含 schema 与 render，execute 返回与 schema 一致的值）。
 */
export function buildToolDefinition({ repoRoot, pkgRoot = PKG_ROOT } = {}) {
  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        args: {
          type: 'array',
          items: { type: 'string' },
          description: '工作台 CLI 参数数组（不要带 node 或 workbench/cli.js；等价于在仓库根目录运行 node workbench/cli.js <args>）。省略等于 ["status"]。示例：["guide"]、["outline","generate"]、["materials","add","--title","标题","--content","摘录","--need","1","--verified"]、["debate","run","--preset","quick"]、["validate"]、["review"]。',
        },
        mock: {
          type: 'boolean',
          description: 'true 时追加 --mock：离线演示模式（假模型 + 假搜索，不联网、不花钱，发言与提纲为演示内容）；用于先走通流程或没有模型 Key 时。',
        },
        room: {
          type: 'string',
          description: '可选：临时指定备赛房间（房间 ID 或邀请码），等价于全局 --room，不修改当前房间。',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', description: '命令是否成功（退出码 0 且未超时/取消）' },
          exitCode: { type: 'integer', description: '工作台 CLI 退出码：0 成功；1 失败；2 未知命令；-1 未能启动或被终止' },
          output: { type: 'string', description: '工作台文本输出（超长会截断并标注）' },
          truncated: { type: 'boolean', description: '输出是否被截断' },
          elapsedMs: { type: 'integer', description: '耗时（毫秒）' },
        },
        required: ['ok', 'exitCode', 'output', 'truncated', 'elapsedMs'],
      },
      render(_args, value) {
        const text = value && typeof value.output === 'string' && value.output.length > 0 ? value.output : '（工作台无输出）';
        return [{ type: 'text', text }];
      },
    },
    async execute(args, exec) {
      const input = args && typeof args === 'object' ? args : {};
      const res = await runWorkbench({
        repoRoot,
        pkgRoot,
        args: input.args,
        mock: input.mock === true,
        room: typeof input.room === 'string' ? input.room : undefined,
        signal: exec?.signal,
        env: process.env,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        maxOutputChars: MAX_OUTPUT_CHARS,
      });
      return {
        ok: res.ok,
        exitCode: res.exitCode,
        output: res.output,
        truncated: res.truncated,
        elapsedMs: res.elapsedMs,
      };
    },
  };
}

/**
 * 构造 `/workbench` 斜杠命令定义（ctx.commands.register 契约）。
 * 默认执行 `status`；参数按 shell 规则拆分，原样交给工作台 CLI（`--mock`/`--room` 等全局选项均可用）。
 */
export function buildCommandDefinition({ repoRoot, pkgRoot = PKG_ROOT, maxOutputChars = MAX_COMMAND_OUTPUT_CHARS } = {}) {
  return {
    name: COMMAND_NAME,
    description: '运行 debate-arena 终端备赛工作台（默认 status；参数同 workbench CLI，如 /workbench guide、/workbench --mock debate run --preset quick）',
    input: { hint: '[工作台参数，如 guide / outline generate / --mock debate run --preset quick]' },
    async handler(invocation) {
      const raw = String(invocation?.rawInput ?? '').trim();
      const args = raw.length > 0 ? splitArgs(raw) : ['status'];
      const res = await runWorkbench({
        repoRoot,
        pkgRoot,
        args,
        signal: invocation?.signal,
        env: process.env,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        maxOutputChars,
      });
      if (res.ok) return { kind: 'success', text: res.output };
      return { kind: 'error', text: res.output || `工作台命令失败（退出码 ${res.exitCode}）` };
    },
  };
}
