/**
 * 将 debate-arena/workbench/dsh-plugin/ 同步到独立插件仓库目录。
 * 用法：node scripts/sync-plugin.mjs <独立仓库目录> [--readme]
 * 默认复制除 README.md 与 .git 以外的全部源文件（并清理独立仓库里已不存在的旧 lib/test 文件）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// scripts/ 位于 debate-arena 仓库根下，插件源目录是 ../workbench/dsh-plugin
const SRC = path.resolve(HERE, '..', 'workbench', 'dsh-plugin');
const dest = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!dest) { console.error('用法: node scripts/sync-plugin.mjs <目标目录>'); process.exit(2); }
// 安全检查：目标目录不能是源目录或包含源目录的祖先
if (dest === SRC || SRC.startsWith(dest + path.sep)) { console.error('目标目录不能与源插件目录重叠'); process.exit(1); }
fs.mkdirSync(dest, { recursive: true });

const SKIP_TOP = new Set(['.git', 'node_modules', 'README.md', '.gitignore']);

function listFiles(root) {
  const out = [];
  function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      const rel = path.relative(root, full);
      const top = rel.split(path.sep)[0];
      if (SKIP_TOP.has(top)) continue;
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out.push(rel);
    }
  }
  walk(root);
  return out;
}

const keep = new Set(listFiles(SRC));
// 清理目标里残留的已删旧文件（只清理 scripts/lib/test/locale/skills/docs 下的托管文件）
for (const sub of ['lib', 'test', 'locale', 'skills', 'docs', 'scripts']) {
  const dir = path.join(dest, sub);
  if (!fs.existsSync(dir)) continue;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.relative(dest, path.join(dir, e.name));
    if (!keep.has(rel)) fs.rmSync(path.join(dest, rel), { recursive: true, force: true });
  }
}

for (const rel of keep) {
  const target = path.join(dest, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(SRC, rel), target);
}
console.log(`Synced ${keep.size} files from ${SRC} -> ${dest} (README.md / .gitignore preserved)`);
