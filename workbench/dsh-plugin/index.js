/**
 * dsh-debate-workbench — DSH Host 插件 / bundle 入口。
 *
 * 把 debate-arena 的「终端备赛工作台」接入 DeepSeek-Harness：
 *   - 模型工具 `debate_workbench`：执行工作台命令（status / guide / outline / materials / debate / validate / review …）；
 *   - 斜杠命令 `/workbench`（客户端 contribution，中文标题「辩论备赛」+ 动作菜单）与 `/wb`（Host 命令，传任意参数）；
 *   - 技能 `debate-workbench`：一步步备赛的操作说明（内嵌于插件包 `skills/debate-workbench/SKILL.md`）。
 *
 * 工作台本体仍是 `debate-arena/workbench/cli.js`（单进程 Node CLI，不启动网站/Web 服务）。
 * 插件只做定位仓库 + 启动子进程 + 输出裁剪 + 各入口注册；不读取、不缓存、不打印任何模型 Key。
 *
 * @module dsh-debate-workbench
 */
import path from 'node:path';
import {
  TOOL_NAME,
  SKILL_NAME,
  DEFAULT_TIMEOUT_MS,
  MAX_COMMAND_OUTPUT_CHARS,
  PKG_ROOT,
  buildCommandDefinition,
  buildToolDefinition,
  loadSkill,
  resolveRepoRoot,
} from './lib/workbench.js';

/** Cordis 插件名（诊断用）。 */
export const name = 'dsh-debate-workbench';
/**
 * 必需服务：tools（模型工具）、skills（内嵌技能）、commands（全局 Host 命令 /wb）。
 * commands 必须放在顶层 inject 并直接用 ctx.commands.register 注册，才落在全局命令目录，
 * 让每个会话的 `/` 命令目录都可见（通过 ctx.inject 子作用域注册不会进入会话全局目录）。
 */
export const inject = ['tools', 'skills', 'commands'];

/** 参数透传 Host 命令名（短命令，避免与客户端 contribution `workbench` 重名冲突）。 */
export const ARG_COMMAND_NAME = 'wb';

const SECTION_NAME = 'tool:debate_workbench';
const SECTION_ORDER = 2450; // 紧跟内置工具说明之后

/**
 * 插件级系统提示补充：告诉模型何时优先用 debate_workbench 工具 / 技能。
 * 只放路由信息，不重复工具描述里的参数细节。
 */
function buildPromptSection(repoRoot) {
  return {
    name: SECTION_NAME,
    order: SECTION_ORDER,
    interpolate: false,
    text: [
      '## 辩论备赛工作台（debate-arena）',
      '',
      `当用户要备赛、准备辩题、写论点提纲、找证据资料、模拟开赛、做培训验证或复盘时，优先使用工具 \`${TOOL_NAME}\`（参数 \`args\` 为工作台 CLI 参数数组，如 \`["status"]\`、\`["guide"]\`、\`["outline","generate"]\`），而不是自己从头写提纲或拼 shell 命令。`
      + '先 `status` / `guide` 看当前房间与下一步，再按引导逐步推进；用户想离线演示或没有模型 Key 时传 `mock:true`。'
      + '更细的分步操作、常见问题与红线见技能 `debate-workbench`（用户也可输入 `/debate-workbench` 直接注入该技能）。',
      '',
      `工作台数据位于 \`debate-arena/backend/data/\`（房间/资料/状态/模拟辩论/验证报告），导出在 \`workbench/out/\`；仓库根目录：${repoRoot}。`,
      '红线：提纲、检索建议与模拟辩论发言都是模型草稿，不得当作已核实事实；证据与出处必须由用户亲自核实；不要在命令或输出里写模型 Key。',
    ].join('\n'),
  };
}

/**
 * 挂载插件：注册工具、技能、可选命令与系统提示。
 * @param {object} ctx - Cordis 插件上下文（提供 tools / skills；可选 commands / systemPrompt）。
 * @param {{repoRoot?: string, enableCommand?: boolean, enablePrompt?: boolean}} [config] - bundle 行配置。
 */
export function apply(ctx, config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  if (cfg.repoRoot !== undefined && typeof cfg.repoRoot !== 'string') {
    throw new TypeError('dsh-debate-workbench: repoRoot 必须是字符串（debate-arena 仓库根目录）');
  }
  // 启动时解析仓库位置：失败不会让整个 profile 挂掉，而是在工具/命令调用时把原因讲清楚。
  let repoRoot;
  let repoError;
  try {
    repoRoot = resolveRepoRoot({ repoRoot: cfg.repoRoot, pkgRoot: PKG_ROOT }).repoRoot;
  } catch (error) {
    repoError = error;
  }

  // 1) 模型工具 debate_workbench
  ctx.effect(
    () => ctx.tools.register(buildToolDefinition({ repoRoot: cfg.repoRoot, pkgRoot: PKG_ROOT })),
    'dsh-debate-workbench: tool',
  );

  // 2) 技能 debate-workbench（runtime 层，rank 250；优先于用户技能目录 rank 500，落后于项目内技能 rank 100/200）
  ctx.effect(() => {
    const skill = loadSkill(PKG_ROOT);
    return ctx.skills.register({
      name: skill.name,
      description: skill.description,
      ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
      source: 'runtime',
      path: skill.file,
      resourceBase: { kind: 'directory', path: path.dirname(skill.file) },
      invocation: { modelInvocable: true, userInvocable: true },
      content: skill.content,
    });
  }, 'dsh-debate-workbench: skill');

  // 3) Host 斜杠命令 /wb（全局注册，进入所有会话的 / 命令目录；支持任意参数透传）
  if (cfg.enableCommand !== false) {
    ctx.effect(
      () => ctx.commands.register(buildCommandDefinition({ repoRoot: cfg.repoRoot, pkgRoot: PKG_ROOT })),
      'dsh-debate-workbench: command',
    );
  }

  // 4) 系统提示路由段（可选）
  if (cfg.enablePrompt !== false && repoRoot !== undefined) {
    ctx.inject(['systemPrompt'], (spCtx) => {
      spCtx.effect(() => spCtx.systemPrompt.section(buildPromptSection(repoRoot)), 'dsh-debate-workbench: prompt');
    });
  }

  if (repoError) {
    // 延迟到调用时暴露：工具/命令会带出候选路径与配置方法，不影响其它插件。
    ctx.logger?.warn?.(`[dsh-debate-workbench] ${repoError.message}`);
  }
}

export { TOOL_NAME, SKILL_NAME, DEFAULT_TIMEOUT_MS, MAX_COMMAND_OUTPUT_CHARS };
