/** 内嵌技能读取：解析 SKILL.md 的 frontmatter 与正文。 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PKG_ROOT, SKILL_NAME } from './constants.js';

function unquote(value) {
  const v = value.trim();
  if (v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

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
