/** 模型工具 debate_workbench 与斜杠命令 /wb 的定义（DSH register 契约）。 */
import {
  COMMAND_NAME,
  DEFAULT_TIMEOUT_MS,
  MAX_COMMAND_OUTPUT_CHARS,
  MAX_OUTPUT_CHARS,
  PKG_ROOT,
  TOOL_NAME,
} from './constants.js';
import { runWorkbench } from './runner.js';
import { splitArgs, validateAndNormalizeArgs } from './args.js';

/** 模型工具说明（精简版：保留高频动作与红线，完整命令细节放技能文档）。 */
export const TOOL_DESCRIPTION = 'debate-arena 终端备赛工作台：在 DSH 里一步步完成备赛闭环（辩题/房间 → 智能引导 → 论点提纲 → 检索建议与共享资料 → 模拟开赛与引用校验 → 培训验证 → 复盘导出），不启动网站。'
  + ' args 传工作台 CLI 参数数组（不要带 node 或 workbench/cli.js），如 ["status"]、["guide"]、["room","create","辩题","--side","affirmative","--format","华辩"]、["outline","generate"]、["suggestions","generate"]、["materials","add","--title","…","--content","…","--need","1","--verified"]、["debate","run","--preset","quick|standard|full"]、["validate"]、["review"]。'
  + ' mock=true 或参数带 --mock 为离线演示（秒回，内容为演示草稿）；room 可临时指定房间而不改当前房间。真实模型生成约 30–120 秒。提纲与检索建议是待核实草稿，不要编造证据；不要写模型 Key。';

/**
 * 构造 `debate_workbench` 工具定义。
 * 固定传入 apply 解析到的 repoRoot（避免每次执行重复扫描磁盘）。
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
          description: '工作台 CLI 参数数组（不要带 node 或 workbench/cli.js）。省略等于 ["status"]。示例：["guide"]、["outline","generate"]、["debate","run","--preset","quick"]、["validate"]、["review"]。',
        },
        mock: { type: 'boolean', description: 'true 时追加 --mock：离线演示（假模型+假搜索，秒回，内容仅演示）' },
        room: { type: 'string', description: '可选：临时指定备赛房间（房间 ID 或邀请码），不修改当前房间' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', description: '命令是否成功' },
          exitCode: { type: 'integer', description: 'CLI 退出码' },
          output: { type: 'string', description: '工作台文本输出（超长截断）' },
          truncated: { type: 'boolean', description: '是否被截断' },
          elapsedMs: { type: 'integer', description: '耗时（毫秒）' },
        },
        required: ['ok', 'exitCode', 'output', 'truncated', 'elapsedMs'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value?.output || '（工作台无输出）' }];
      },
    },
    async execute(args, exec) {
      const input = args && typeof args === 'object' ? args : {};
      if (input.args !== undefined && !Array.isArray(input.args)) {
        const err = validateAndNormalizeArgs(input.args).error;
        return { ok: false, exitCode: 2, output: err, truncated: false, elapsedMs: 0 };
      }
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

/** 构造 `/wb` 参数斜杠命令定义（手输任意参数，默认 status）。 */
export function buildCommandDefinition({ repoRoot, pkgRoot = PKG_ROOT, maxOutputChars = MAX_COMMAND_OUTPUT_CHARS } = {}) {
  return {
    name: COMMAND_NAME,
    description: '运行辩论备赛工作台命令（默认 status，如 /wb guide、/wb outline generate、/wb --mock debate run --preset quick）',
    input: { hint: '[工作台参数，如 guide / status / materials list]' },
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
