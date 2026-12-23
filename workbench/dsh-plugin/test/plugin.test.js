/**
 * dsh-debate-workbench 插件测试（node --test）。
 * 覆盖：包清单/patch/展示资源、技能解析、参数规范化、仓库定位、
 * 用桩 ctx 验证 apply 的资源注册（工具/技能/命令/提示段），以及工具/命令的
 * 真实 mock 执行（子进程跑 workbench/cli.js --mock，使用临时数据目录）。
 * 不访问真实模型、不联网、不读写用户备赛数据。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import * as plugin from '../index.js';
import {
  COMMAND_NAME,
  MAX_OUTPUT_CHARS,
  SKILL_NAME,
  TOOL_NAME,
  buildCliInvocation,
  buildCommandDefinition,
  buildToolDefinition,
  clip,
  loadSkill,
  normalizeArgs,
  parseFrontmatter,
  resolveRepoRoot,
  runWorkbench,
  splitArgs,
} from '../lib/workbench.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, '..');
// 支持独立插件仓库测试：未设置环境变量时按默认相对位置回退；设了环境变量若不存在则跳过真子进程测试。
const CANDIDATE_REPO = process.env.DEBATE_ARENA_ROOT || path.resolve(PKG_ROOT, '..', '..');
const HAS_CLI = existsSync(path.join(CANDIDATE_REPO, 'workbench', 'cli.js'));
const REPO_ROOT = CANDIDATE_REPO;

/** 构造一个只记录注册项的桩 ctx。 */
function makeStubCtx() {
  const state = { tools: [], skills: [], commands: [], sections: [], effects: [], warnings: [] };
  const injects = [];
  const ctx = {
    effect(fn, label) {
      const d = fn();
      state.effects.push({ label, dispose: typeof d === 'function' ? d : () => {} });
      return d;
    },
    inject(services, cb) {
      injects.push(services);
      // 模拟：命令与提示服务存在，与 desktop profile 一致
      return cb(ctx);
    },
    tools: { register(def) { state.tools.push(def); return () => { state.tools = state.tools.filter(t => t !== def); }; } },
    skills: { register(skill) { state.skills.push(skill); return () => { state.skills = state.skills.filter(s => s !== skill); }; } },
    commands: { register(def) { state.commands.push(def); return () => { state.commands = state.commands.filter(c => c !== def); }; } },
    systemPrompt: { section(section) { state.sections.push(section); return () => { state.sections = state.sections.filter(s => s !== section); }; } },
    logger: { warn: (msg) => state.warnings.push(msg) },
  };
  return { ctx, state, injects };
}

/** 临时数据目录：让工具/命令子进程只读写临时文件。 */
function tempDataEnv() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wb-plugin-'));
  return {
    root,
    env: {
      ...process.env,
      PREP_DATA_FILE: path.join(root, 'prep-state.json'),
      WORKBENCH_HOME: path.join(root, 'workbench'),
      WORKBENCH_STATE_FILE: path.join(root, 'workbench', 'state.json'),
      WORKBENCH_DEBATES_DIR: path.join(root, 'workbench', 'debates'),
      WORKBENCH_OUT_DIR: path.join(root, 'out'),
    },
  };
}

test('包清单：bundle patch、导出、files 与展示元数据存在且合法', () => {
  const pkg = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-debate-workbench');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './lib/client.js');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-input-trigger'));
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  // patch 插入行 id 唯一，name 与包名一致
  const patch = readFileSync(path.join(PKG_ROOT, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /-\s+insert:/);
  assert.match(patch, /id:\s*debate-workbench/);
  assert.match(patch, /name:\s*'dsh-debate-workbench'/);
  // files 必须覆盖运行时、patch、locale、docs、icon、skills
  for (const need of ['index.js', 'lib/', 'skills/', 'locale/*.json', 'docs/', 'icon.svg', 'cordis.patch.yml']) {
    assert.ok(pkg.files.includes(need), `files 缺少 ${need}`);
  }
  // 展示元数据：中英文标题、描述、详情文档均存在；detail 指向存在的文档
  for (const lang of ['en', 'zh']) {
    const loc = JSON.parse(readFileSync(path.join(PKG_ROOT, 'locale', `${lang}.json`), 'utf8'));
    assert.ok(loc.meta.title.length > 0, `${lang} title`);
    assert.ok(loc.meta.description.length > 30, `${lang} description`);
    assert.ok(loc.meta.description.length <= 4000, `${lang} description 不应过长`);
    const detail = loc.meta.detail;
    assert.match(detail, /^docs\/DETAIL\.md$/);
    assert.ok(existsSync(path.join(PKG_ROOT, detail)), `${detail} 必须存在`);
    // 详情文档恰好一行图片，图片在文档旁且是合法 SVG（无脚本/事件/样式/文本）
    const lines = readFileSync(path.join(PKG_ROOT, detail), 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, 1, '详情文档应只有一行图片');
    const m = /^!\[([^\]]+)\]\(([^)]+)\)$/.exec(lines[0]);
    assert.ok(m, '详情文档应为 Markdown 图片行');
    assert.ok(m[1].length > 10, '图片 alt 应描述内容');
    const img = readFileSync(path.join(PKG_ROOT, 'docs', m[2]), 'utf8');
    assert.match(img, /^<svg[^>]+width="640"[^>]+height="300"/);
    assert.doesNotMatch(img, /<script|<style|on[a-z]+=|foreignObject|<text|xlink:href|href="http/i);
  }
  // 图标：36x36 SVG，≤256KiB，无脚本/样式/事件/文本/外链
  const iconBytes = statSync(path.join(PKG_ROOT, 'icon.svg')).size;
  assert.ok(iconBytes > 100 && iconBytes <= 256 * 1024);
  const icon = readFileSync(path.join(PKG_ROOT, 'icon.svg'), 'utf8');
  assert.match(icon, /width="36"\s+height="36"\s+viewBox="0 0 36 36"/);
  assert.doesNotMatch(icon, /<script|<style|on[a-z]+=|<text|foreignObject|href=/i);
});

test('内嵌技能：frontmatter、名称、说明、正文与入口文档一致', () => {
  const skill = loadSkill();
  assert.equal(skill.name, SKILL_NAME);
  assert.ok(skill.description.includes('终端') || skill.description.includes('workbench'));
  assert.ok(skill.description.length > 50);
  assert.ok(skill.content.includes('debate_workbench'), '技能应说明模型工具入口');
  assert.ok(skill.content.includes('/wb'), '技能应说明参数命令 /wb 入口');
  assert.ok(skill.content.includes('/workbench'), '技能应说明 /workbench 菜单入口');
  assert.ok(skill.content.includes('/debate-workbench'), '技能应说明 /debate-workbench 注入');
  assert.ok(skill.content.includes('/debate-workbench'), '技能应说明 /debate-workbench 注入');
  assert.ok(!/^---/m.test(skill.content), '正文不应再带 frontmatter');
  // parseFrontmatter 支持单引号/普通纯量
  const parsed = parseFrontmatter("---\nname: my-skill\ndescription: 'it''s ok'\n---\nbody");
  assert.equal(parsed.data.name, 'my-skill');
  assert.equal(parsed.data.description, "it's ok");
  assert.equal(parsed.body, 'body');
});

test('参数规范化：数组/字符串、容忍 node 与 workbench/cli.js 前缀、默认 status', () => {
  assert.deepEqual(normalizeArgs(undefined), ['status']);
  assert.deepEqual(normalizeArgs([]), ['status']);
  assert.deepEqual(normalizeArgs(''), ['status']);
  assert.deepEqual(normalizeArgs(['guide']), ['guide']);
  assert.deepEqual(normalizeArgs(['node', 'workbench/cli.js', 'status']), ['status']);
  assert.deepEqual(normalizeArgs(['C:\\repo\\workbench\\cli.js', '--json', 'guide']), ['--json', 'guide']);
  assert.deepEqual(normalizeArgs('materials add --title "中国 AI 报告" --need 1'), [
    'materials', 'add', '--title', '中国 AI 报告', '--need', '1',
  ]);
  assert.deepEqual(splitArgs(`outline patch --file "a b.json" --arg 'x y'`), [
    'outline', 'patch', '--file', 'a b.json', '--arg', 'x y',
  ]);
  // buildCliInvocation：mock/room 放前，绝不把 --no-color 放到命令后面干扰位置参数；argv 不含 node 与脚本路径
  const inv = buildCliInvocation({ repoRoot: REPO_ROOT, args: ['guide'], mock: true, room: 'RJKC7L' });
  assert.equal(inv.cli, path.join(REPO_ROOT, 'workbench', 'cli.js'));
  assert.equal(inv.nodePath, process.execPath);
  assert.deepEqual(inv.argv, ['--mock', '--room', 'RJKC7L', '--no-color', 'guide']);
  const inv2 = buildCliInvocation({ repoRoot: REPO_ROOT, args: [], mock: false });
  assert.deepEqual(inv2.argv, ['--no-color', 'status']);
});

test('仓库定位：显式配置 / 环境变量 / 相对包位置；找不到时报中文错误', () => {
  if (HAS_CLI) {
    assert.equal(resolveRepoRoot({ repoRoot: REPO_ROOT }).repoRoot, REPO_ROOT);
    assert.equal(resolveRepoRoot({ env: { DEBATE_ARENA_ROOT: REPO_ROOT }, pkgRoot: PKG_ROOT }).repoRoot, REPO_ROOT);
  }
  // 只给包目录（假设已链接到别处）时无法定位仓库 → 报错并列出候选
  const fakePkg = mkdtempSync(path.join(os.tmpdir(), 'wb-fake-pkg-'));
  assert.throws(
    () => resolveRepoRoot({ pkgRoot: fakePkg, env: {} }),
    /未找到 debate-arena 仓库[\s\S]*DEBATE_ARENA_ROOT/,
  );
});

test('截断：超长输出保留头尾并明确标注省略字符数', () => {
  const short = clip('abc', 1000);
  assert.equal(short.truncated, false);
  assert.equal(short.text, 'abc');
  const long = clip('a'.repeat(100) + 'b'.repeat(5000) + 'z'.repeat(100), 1000);
  assert.equal(long.truncated, true);
  assert.ok(long.text.length <= 1060);
  assert.match(long.text, /省略 \d+ 字符/);
  assert.ok(long.text.startsWith('aaa'));
  assert.ok(long.text.endsWith('zzz'));
});

test('apply：注册工具 debate_workbench、技能 debate-workbench、全局命令 /wb 与提示段', () => {
  const { ctx, state, injects } = makeStubCtx();
  plugin.apply(ctx, { repoRoot: REPO_ROOT });
  assert.equal(plugin.name, 'dsh-debate-workbench');
  assert.deepEqual(plugin.inject, ['tools', 'skills', 'commands']);
  assert.equal(state.tools.length, 1);
  assert.equal(state.tools[0].name, TOOL_NAME);
  assert.equal(state.tools[0].name, 'debate_workbench');
  assert.equal(typeof state.tools[0].output.render, 'function');
  assert.equal(typeof state.tools[0].execute, 'function');
  assert.equal(state.tools[0].timeoutMs, 600000);
  assert.equal(state.tools[0].parameters.type, 'object');
  assert.deepEqual(state.tools[0].parameters.required, undefined);
  assert.equal(state.skills.length, 1);
  const s = state.skills[0];
  assert.equal(s.name, SKILL_NAME);
  assert.equal(s.source, 'runtime');
  assert.deepEqual(s.invocation, { modelInvocable: true, userInvocable: true });
  assert.ok(s.resourceBase.path.endsWith(path.join('skills', 'debate-workbench')));
  assert.ok(s.content.length > 500);
  assert.equal(state.commands.length, 1);
  assert.equal(state.commands[0].name, COMMAND_NAME);
  assert.equal(state.commands[0].name, 'wb');
  assert.equal(plugin.ARG_COMMAND_NAME, 'wb');
  assert.equal(typeof state.commands[0].handler, 'function');
  assert.equal(state.sections.length, 1);
  assert.match(state.sections[0].text, /debate_workbench/);
  assert.match(state.sections[0].text, /debate-workbench/);
  assert.equal(state.warnings.length, 0);
  // 命令直接在根 ctx.commands 注册（不经过 inject 子作用域，保证进入全局目录）
  assert.ok(!injects.some(x => Array.isArray(x) && x.length === 1 && x[0] === 'commands'));
  assert.ok(injects.some(x => x.includes('systemPrompt')));
  // 释放：effect disposer 会注销注册
  for (const e of state.effects) e.dispose();
  assert.equal(state.tools.length, 0);
  assert.equal(state.skills.length, 0);
  assert.equal(state.commands.length, 0);
  assert.equal(state.sections.length, 0);
});

/** 在临时数据目录环境里执行 fn（临时替换 process.env 中工作台路径变量，结束后恢复）。 */
async function withTempEnv(fn) {
  const { env } = tempDataEnv();
  const keys = ['PREP_DATA_FILE', 'WORKBENCH_HOME', 'WORKBENCH_STATE_FILE', 'WORKBENCH_DEBATES_DIR', 'WORKBENCH_OUT_DIR'];
  const saved = {};
  for (const k of keys) { saved[k] = process.env[k]; process.env[k] = env[k]; }
  try {
    return await fn(env);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test('apply：仓库不存在时仍注册工具/技能，但给出配置提示；enableCommand/enablePrompt 可关闭', () => {
  const { ctx, state, injects } = makeStubCtx();
  plugin.apply(ctx, { repoRoot: REPO_ROOT, enableCommand: false, enablePrompt: false });
  assert.equal(state.commands.length, 0);
  assert.equal(state.sections.length, 0);
  assert.equal(state.tools.length, 1);
  assert.equal(state.skills.length, 1);
  assert.ok(!injects.some(x => x.includes('commands')));
  assert.ok(!injects.some(x => x.includes('systemPrompt')));
  // 非法 repoRoot 类型 → apply 抛 TypeError（尽早暴露配置错误）
  const { ctx: ctx2 } = makeStubCtx();
  assert.throws(() => plugin.apply(ctx2, { repoRoot: 42 }), /repoRoot 必须是字符串/);
});

test('工具 execute（mock 真子进程）：在临时数据目录跑通 建房间→提纲→建议→开赛→验证→复盘', async () => {
  await withTempEnv(async () => {
    const tool = buildToolDefinition({ repoRoot: REPO_ROOT });
    assert.equal(tool.output.render({}, { ok: true, output: 'hello', exitCode: 0, truncated: false, elapsedMs: 1 })[0].text, 'hello');
    const run = async (args, extra = {}) => {
      const input = { args, ...extra };
      const res = await tool.execute(input, { signal: new AbortController().signal });
      // tools.register 会严格校验输出 schema：字段齐全、类型正确
      for (const key of ['ok', 'exitCode', 'output', 'truncated', 'elapsedMs']) assert.ok(key in res, `缺少 ${key}`);
      assert.equal(typeof res.ok, 'boolean');
      assert.equal(Number.isInteger(res.exitCode), true);
      assert.equal(typeof res.output, 'string');
      assert.equal(typeof res.truncated, 'boolean');
      assert.equal(Number.isInteger(res.elapsedMs), true);
      return res;
    };
    // 默认无参数等价 status（无当前房间也不报错）
    const r0 = await run([]);
    assert.equal(r0.ok, true, r0.output);
    assert.match(r0.output, /房间|辩题/);

    const room = await run(['room', 'create', '测试辩题：AI 是否取代人类工作', '--side', 'affirmative', '--format', '华辩'], { mock: true });
    assert.equal(room.ok, true, room.output);
    assert.match(room.output, /测试辩题/);
    const outline = await run(['outline', 'generate'], { mock: true });
    assert.equal(outline.ok, true, outline.output);
    assert.match(outline.output, /提纲/);
    const sug = await run(['suggestions', 'generate'], { mock: true });
    assert.equal(sug.ok, true, sug.output);
    const mat = await run(['materials', 'add', '--title', '测试资料', '--content', '摘录内容', '--url', 'https://example.com/a', '--type', '统计数据', '--need', '1', '--verified', '--cred', 'high'], { mock: true });
    assert.equal(mat.ok, true, mat.output);
    const debate = await run(['debate', 'run', '--preset', 'quick'], { mock: true });
    assert.equal(debate.ok, true, debate.output);
    const val = await run(['validate'], { mock: true });
    assert.equal(val.ok, true, val.output);
    const rev = await run(['review', '--short'], { mock: true });
    assert.equal(rev.ok, true, rev.output);
    assert.match(rev.output, /复盘|回补|综合/);
    // 未知命令 → 非 0 退出码，工具 ok=false 且输出带说明
    const bad = await run(['no-such-command']);
    assert.equal(bad.ok, false);
    assert.notEqual(bad.exitCode, 0);
    assert.match(bad.output, /未知命令/);
    // 输出上限截断路径：极小的上限也应保留可读信息且标注
    const tiny = await runWorkbench({ repoRoot: REPO_ROOT, args: ['guide'], mock: true, maxOutputChars: 600 });
    assert.equal(tiny.truncated, true);
    assert.match(tiny.output, /省略/);
  });
});

test('工具超时与取消：会终止子进程并返回明确原因', async () => {
  const { env } = tempDataEnv();
  // 把超时设得极短：node 启动时间通常已超过 1ms，稳定触发超时分支
  const r = await runWorkbench({ repoRoot: REPO_ROOT, args: ['doctor'], env, timeoutMs: 1 });
  assert.equal(r.ok, false);
  assert.match(r.output, /超时/);
  // 已中止的 signal：立即取消
  const ac = new AbortController();
  ac.abort();
  const r2 = await runWorkbench({ repoRoot: REPO_ROOT, args: ['doctor'], env, signal: ac.signal });
  assert.equal(r2.ok, false);
  assert.match(r2.output, /取消|超时/);
});

test('命令 handler：/wb 空输入默认 status；非零退出 → error；式样受 DSH 契约约束', async () => {
  await withTempEnv(async () => {
    const def = buildCommandDefinition({ repoRoot: REPO_ROOT });
    assert.equal(def.name, 'wb');
    assert.equal(def.input.hint.length > 0, true);
    // 空输入 → status（临时目录无当前房间也不报错）
    const ok = await def.handler({ rawInput: '', signal: new AbortController().signal });
    assert.equal(ok.kind, 'success', ok.text);
    assert.match(ok.text, /房间|辩题/);
    // 带引号参数解析后正常运行（只读 doctor）
    const doc = await def.handler({ rawInput: 'doctor', signal: new AbortController().signal });
    assert.equal(doc.kind, 'success');
    assert.match(doc.text, /mock|模型|Key/);
    // 未知命令 → kind:'error' 且文本解释
    const bad = await def.handler({ rawInput: 'no-such-command', signal: new AbortController().signal });
    assert.equal(bad.kind, 'error');
    assert.match(bad.text, /未知命令/);
  });
});

test('插件入口导出：name/inject/apply 与工具、命令名唯一不冲突', () => {
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(plugin.TOOL_NAME, 'debate_workbench');
  assert.equal(plugin.SKILL_NAME, 'debate-workbench');
  const def = buildToolDefinition({ repoRoot: REPO_ROOT });
  assert.equal(def.parameters.properties.args.type, 'array');
  assert.equal(def.parameters.properties.mock.type, 'boolean');
  assert.equal(def.parameters.properties.room.type, 'string');
  assert.equal(def.parameters.additionalProperties, false);
  assert.equal(def.output.schema.additionalProperties, false);
  assert.deepEqual(def.output.schema.required.sort(), ['elapsedMs', 'exitCode', 'ok', 'output', 'truncated']);
  // CLI 自检：--mock doctor 可独立运行（不依赖插件）
  const out = execFileSync(process.execPath, [path.join(REPO_ROOT, 'workbench', 'cli.js'), '--json', '--mock', 'doctor'], { encoding: 'utf8' });
  const doc = JSON.parse(out);
  assert.equal(doc.mock, true);
  assert.equal(typeof doc.repoRoot, 'string');
  // 真实 CLI 的 --mock 流程已在上面测试；这里只确认没有语法/加载错误
  const sp = spawnSync(process.execPath, ['--check', path.join(PKG_ROOT, 'index.js')], { encoding: 'utf8' });
  assert.equal(sp.status, 0, sp.stderr);
  const sp2 = spawnSync(process.execPath, ['--check', path.join(PKG_ROOT, 'lib', 'workbench.js')], { encoding: 'utf8' });
  assert.equal(sp2.status, 0, sp2.stderr);
  assert.ok(MAX_OUTPUT_CHARS >= 8000);
});

test('客户端半包 lib/client.js：以 window.__ModuleLoader__.load 注册，提供 /workbench 源与动作菜单', async () => {
  const vm = await import('node:vm');
  const code = readFileSync(path.join(PKG_ROOT, 'lib', 'client.js'), 'utf8');
  let registeredId = null;
  let factoryFn = null;
  const fakeWindow = {
    __ModuleLoader__: {
      load({ id, factory }) { registeredId = id; factoryFn = factory; },
    },
  };
  // 假 React：createElement 返回描述对象即可（不需要真渲染）
  const fakeReact = {
    createElement: (type, props) => ({ type, props: props || {} }),
    useState: (init) => [init, () => {}],
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
  };
  const sandbox = { window: fakeWindow, console, document: { addEventListener() {}, removeEventListener() {}, documentElement: { lang: 'zh-CN' } }, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  assert.equal(registeredId, 'dsh-debate-workbench');
  assert.equal(typeof factoryFn, 'function');
  const exportsObj = factoryFn((name) => (name === 'react' ? fakeReact : {}));
  assert.equal(exportsObj.name, 'dsh-debate-workbench');
  assert.deepEqual(Array.from(exportsObj.inject), ['slots']);
  assert.ok(exportsObj.ACTIONS.length >= 10, '应有至少 10 个常用备赛动作');
  // filterActions 过滤中文与命令关键字
  assert.ok(exportsObj.filterActions('提纲').every(a => (a.label + a.desc + a.args).includes('提纲') || a.label.includes('提纲')));
  assert.equal(exportsObj.filterActions('nonexistent-xyz').length, 0);

  // 模拟客户端 apply：验证 inputTriggers 注册、菜单候选与 onPick 行为
  const sources = [];
  const overlays = [];
  const remoteCalls = [];
  const ctx = {
    inject(deps, cb) {
      const sub = {
        get: (k) => (k === 'inputTriggers' ? { registerSource: (s) => { sources.push(s); return () => {}; } } : undefined),
        inputTriggers: { registerSource: (s) => { sources.push(s); return () => {}; } },
        remote: {
          commands: {
            async execute(sid, line, atts) { remoteCalls.push({ sid, line, atts }); return { ok: true, value: { result: { kind: 'success', text: 'ok' } } }; },
          },
        },
        effect: (fn) => fn(),
      };
      return cb(sub);
    },
    slots: {
      inject: (slot, cb) => {
        cb();
        // 直接执行注册回调
      },
      register: (def, Comp) => { overlays.push({ def, Comp }); return () => {}; },
    },
  };
  exportsObj.apply(ctx);
  assert.equal(sources.length, 1, '应注册一个斜杠源');
  const src = sources[0];
  assert.equal(src.trigger, '/');
  assert.equal(src.name, 'workbench');
  const cands = await src.candidates({ sessionId: 's1' }, { query: 'work', position: 'leading' });
  assert.equal(cands.length, 1);
  assert.equal(cands[0].name, 'workbench');
  assert.equal(cands[0].label, '辩论备赛');
  assert.ok(cands[0].icon, '菜单项应带图标');
  const inline = await src.candidates({ sessionId: 's1' }, { query: 'work', position: 'inline' });
  assert.equal(Array.isArray(inline), true);
  assert.equal(inline.length, 0, '非行首不显示');
  // 回车 /workbench 触发打开面板
  const enterRes = await src.matchEnter({ sessionId: 's1' }, '/workbench');
  assert.equal(enterRes, 'handled');
  assert.equal(exportsObj.store.get().open, true);
  assert.equal(exportsObj.store.get().sessionId, 's1');
  exportsObj.store.close();
  assert.equal(exportsObj.store.get().open, false);
  // 非 /workbench 不拦截
  assert.equal(await src.matchEnter({ sessionId: 's1' }, '/other'), undefined);
  void overlays;
});
