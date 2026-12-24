/**
 * dsh-debate-workbench — DSH Host 插件入口。
 *
 * 交互形式参照「画廊」插件：左栏全局导航新增「辩论备赛」图标入口，点开切换整个中间主面板
 * （`sidebar.panellist` + 同名 key 的 `main` 插槽），面板内直接通过 Host 路由读取/操作工作台数据。
 * 同时保留：
 *   - 模型工具 `debate_workbench`（Agent 调用）；
 *   - 手输命令 `/wb <参数>`（结果作为命令卡片显示）；
 *   - 内嵌技能 `debate-workbench`（`/debate-workbench` 注入备赛引导）。
 */
import path from 'node:path';
import {
  TOOL_NAME,
  SKILL_NAME,
  COMMAND_NAME,
  DEFAULT_TIMEOUT_MS,
  MAX_COMMAND_OUTPUT_CHARS,
  MAX_OUTPUT_CHARS,
  PANEL_ID,
  PKG_ROOT,
  buildCommandDefinition,
  buildToolDefinition,
  loadSkill,
  resolveRepoRoot,
} from './lib/workbench.js';
import { registerPanelRoutes } from './lib/routes.js';

export const name = 'dsh-debate-workbench';
export const inject = ['tools', 'skills', 'commands'];

/**
 * 挂载插件。
 * @param {object} ctx - Cordis 上下文
 * @param {object} [config] - { repoRoot, enableCommand?, enablePrompt? }
 */
export function apply(ctx, config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  if (cfg.repoRoot !== undefined && typeof cfg.repoRoot !== 'string') {
    throw new TypeError('dsh-debate-workbench: repoRoot 必须是字符串（debate-arena 仓库根目录）');
  }
  let repoRoot;
  let repoError;
  try {
    repoRoot = resolveRepoRoot({ repoRoot: cfg.repoRoot, pkgRoot: PKG_ROOT }).repoRoot;
  } catch (error) {
    repoError = error;
  }

  // 1) 模型工具 debate_workbench
  ctx.effect(
    () => ctx.tools.register(buildToolDefinition({ repoRoot, pkgRoot: PKG_ROOT })),
    'dsh-debate-workbench: tool',
  );

  // 2) 内嵌技能 debate-workbench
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

  // 3) 手输参数命令 /wb（全局注册）
  if (cfg.enableCommand !== false) {
    ctx.effect(
      () => ctx.commands.register(buildCommandDefinition({ repoRoot, pkgRoot: PKG_ROOT })),
      'dsh-debate-workbench: command',
    );
  }

  // 4) 主面板数据路由（走 connection.fetch，自带鉴权）
  if (repoRoot !== undefined) {
    registerPanelRoutes(ctx, { repoRoot });
  } else if (repoError) {
    ctx.logger?.warn?.(`[dsh-debate-workbench] ${repoError.message}`);
  }

  // 5) 可选系统提示段（默认关闭，避免不辩论的会话也被注入 token 税）
  if (cfg.enablePrompt === true && repoRoot !== undefined) {
    ctx.inject(['systemPrompt'], (spCtx) => {
      spCtx.effect(() => spCtx.systemPrompt.section({
        name: 'tool:debate_workbench',
        order: 2450,
        interpolate: false,
        text: `## 辩论备赛工作台（debate-arena）\n当用户要备赛、写提纲、找资料、模拟开赛、验证或复盘时，优先使用 \`${TOOL_NAME}\` 工具；仓库根目录：${repoRoot}。`,
      }), 'dsh-debate-workbench: prompt');
    });
  }
}

export { TOOL_NAME, SKILL_NAME, COMMAND_NAME, DEFAULT_TIMEOUT_MS, MAX_COMMAND_OUTPUT_CHARS, MAX_OUTPUT_CHARS, PANEL_ID };
