/** 仓库定位：通过 config.repoRoot / DEBATE_ARENA_ROOT / 包相对位置确定 debate-arena 仓库根目录。 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from './constants.js';

/** 判定一个目录是否为 debate-arena 仓库根目录（同时含 cli.js 与 runtime.js）。 */
export function isRepoRoot(dir) {
  return typeof dir === 'string' && dir.length > 0
    && existsSync(path.join(dir, 'workbench', 'cli.js'))
    && existsSync(path.join(dir, 'workbench', 'lib', 'runtime.js'));
}

/**
 * 定位 debate-arena 仓库根目录。
 * 1. 显式配置了 repoRoot：严格只使用该路径；不存在则立即报错（绝不静默回退去操作别的仓库数据）；
 * 2. 未配置时：按 env.DEBATE_ARENA_ROOT → `<pkgRoot>/../..` → 从 pkgRoot 向上 8 级查找；
 *    若环境变量 DEBATE_ARENA_ROOT 显式设置但不存在，也不回退，报错提醒修正。
 */
export function resolveRepoRoot({ repoRoot, env = process.env, pkgRoot = PKG_ROOT } = {}) {
  const explicit = typeof repoRoot === 'string' && repoRoot.trim() ? repoRoot.trim() : null;
  if (explicit) {
    if (isRepoRoot(explicit)) return { repoRoot: explicit, tried: [explicit] };
    throw new Error(`配置的 repoRoot「${explicit}」不是有效的 debate-arena 仓库（缺少 workbench/cli.js 或 workbench/lib/runtime.js）。请检查路径拼写。`);
  }
  const tried = [];
  const candidates = [];
  const envRoot = typeof env?.DEBATE_ARENA_ROOT === 'string' ? env.DEBATE_ARENA_ROOT.trim() : '';
  if (envRoot) {
    tried.push(envRoot);
    if (isRepoRoot(envRoot)) return { repoRoot: envRoot, tried };
    throw new Error(`环境变量 DEBATE_ARENA_ROOT 指向的「${envRoot}」不是有效的 debate-arena 仓库。请修正该环境变量或取消设置。`);
  }
  candidates.push(path.resolve(pkgRoot, '..', '..'));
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
