/** 兼容出口：保留原 `lib/workbench.js` 的全部命名导出，具体实现已拆分到独立模块。 */
export {
  TOOL_NAME,
  COMMAND_NAME,
  SKILL_NAME,
  DEFAULT_TIMEOUT_MS,
  MAX_OUTPUT_CHARS,
  MAX_COMMAND_OUTPUT_CHARS,
  CAPTURE_LIMIT_CHARS,
  MAX_ARG_BYTES,
  MAX_ARG_COUNT,
  MAX_HTTP_BODY_BYTES,
  PKG_ROOT,
  PANEL_ID,
} from './constants.js';
export { isRepoRoot, resolveRepoRoot } from './repo-root.js';
export { parseFrontmatter, loadSkill } from './skill.js';
export { splitArgs, normalizeArgs, validateAndNormalizeArgs, clip } from './args.js';
export { buildChildEnv, buildCliInvocation, enqueue, runWorkbench } from './runner.js';
export { TOOL_DESCRIPTION, buildToolDefinition, buildCommandDefinition } from './definitions.js';
