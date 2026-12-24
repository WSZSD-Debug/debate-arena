/**
 * dsh-debate-workbench 插件测试（v0.3.0 主面板版）。
 * 支持两种环境：
 *  1. 位于 debate-arena/workbench/dsh-plugin（或设置 DEBATE_ARENA_ROOT）→ 跑全部用例（含真实 mock 子进程闭环）；
 *  2. 独立克隆本插件仓库、无 debate-arena → 依赖仓库的用例自动 skip，其余全绿。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import * as plugin from '../index.js';
import {
  CAPTURE_LIMIT_CHARS,
  COMMAND_NAME,
  MAX_ARG_BYTES,
  MAX_OUTPUT_CHARS,
  PANEL_ID,
  SKILL_NAME,
  TOOL_NAME,
  buildChildEnv,
  buildCliInvocation,
  buildCommandDefinition,
  buildToolDefinition,
  clip,
  enqueue,
  loadSkill,
  normalizeArgs,
  parseFrontmatter,
  resolveRepoRoot,
  runWorkbench,
  splitArgs,
  validateAndNormalizeArgs,
} from '../lib/workbench.js';
import { actionToArgv, executePanelAction, registerPanelRoutes } from '../lib/routes.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, '..');
const CANDIDATE_REPO = process.env.DEBATE_ARENA_ROOT || path.resolve(PKG_ROOT, '..', '..');
const HAS_CLI = existsSync(path.join(CANDIDATE_REPO, 'workbench', 'cli.js'));
const REPO_ROOT = CANDIDATE_REPO;
const NEED_REPO = HAS_CLI ? {} : { skip: '需要 debate-arena 仓库（设置 DEBATE_ARENA_ROOT）' };

function makeStubCtx({ routes } = {}) {
  const state = { tools: [], skills: [], commands: [], sections: [], effects: [], warnings: [], routes: [] };
  const ctx = {
    effect(fn, label) {
      const d = fn();
      state.effects.push({ label, dispose: typeof d === 'function' ? d : () => {} });
      return d;
    },
    inject(services, cb) {
      if (services.includes('connection')) {
        if (!routes) return undefined; // 模拟无 connection 的环境
        return cb({
          get: (k) => (k === 'connection' ? { fetch: { register: (def) => { state.routes.push(def.path); routes.set(def.path, def.fetch); return () => {}; } } } : undefined),
          effect: (fn) => ctx.effect(fn),
        });
      }
      if (services.includes('systemPrompt')) return cb(ctx);
      return cb(ctx);
    },
    get(name) { return name === 'connection' && routes ? { fetch: { register: (def) => { state.routes.push(def.path); routes.set(def.path, def.fetch); return () => {}; } } } : undefined; },
    tools: { register(def) { state.tools.push(def); return () => { state.tools = state.tools.filter(t => t !== def); }; } },
    skills: { register(skill) { state.skills.push(skill); return () => { state.skills = state.skills.filter(s => s !== skill); }; } },
    commands: { register(def) { state.commands.push(def); return () => { state.commands = state.commands.filter(c => c !== def); }; } },
    systemPrompt: { section(section) { state.sections.push(section); return () => { state.sections = state.sections.filter(s => s !== section); }; } },
    logger: { warn: (msg) => state.warnings.push(msg) },
  };
  return { ctx, state };
}

async function withTempEnv(fn) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wb-plugin-'));
  const env = {
    PREP_DATA_FILE: path.join(root, 'prep-state.json'),
    WORKBENCH_HOME: path.join(root, 'workbench'),
    WORKBENCH_STATE_FILE: path.join(root, 'workbench', 'state.json'),
    WORKBENCH_DEBATES_DIR: path.join(root, 'workbench', 'debates'),
    WORKBENCH_OUT_DIR: path.join(root, 'out'),
  };
  const saved = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; process.env[k] = env[k]; }
  try { return await fn(env, root); } finally {
    for (const k of Object.keys(env)) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  }
}

test('包清单：bundle patch、client 导出、dsh.client、files 与展示元数据合法', () => {
  const pkg = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-debate-workbench');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './lib/client.js');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-sidebar'));
  assert.equal(pkg.exports['./icon'], './icon.svg');
  const patch = readFileSync(path.join(PKG_ROOT, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /id:\s*debate-workbench/);
  assert.match(patch, /name:\s*'dsh-debate-workbench'/);
  for (const need of ['index.js', 'lib/', 'skills/', 'locale/*.json', 'docs/', 'icon.svg', 'cordis.patch.yml', 'LICENSE']) {
    assert.ok(pkg.files.includes(need), `files 缺少 ${need}`);
  }
  for (const lang of ['en', 'zh']) {
    const raw = readFileSync(path.join(PKG_ROOT, 'locale', `${lang}.json`), 'utf8');
    assert.ok(!raw.startsWith('\uFEFF'), 'locale JSON 不能带 BOM');
    const loc = JSON.parse(raw);
    assert.ok(loc.meta.title.length > 0);
    assert.ok(loc.meta.description.length > 30 && loc.meta.description.length < 4000);
    assert.equal(loc.meta.detail, 'docs/DETAIL.md');
  }
  const detailLines = readFileSync(path.join(PKG_ROOT, 'docs/DETAIL.md'), 'utf8').trim().split(/\r?\n/);
  assert.equal(detailLines.length, 1);
  const m = /^!\[([^\]]+)\]\(([^)]+)\)$/.exec(detailLines[0]);
  assert.ok(m && m[1].length > 10);
  const img = readFileSync(path.join(PKG_ROOT, 'docs', m[2]), 'utf8');
  assert.match(img, /^<svg[^>]+width="640"[^>]+height="300"/);
  assert.doesNotMatch(img, /<script|<style|on[a-z]+=|foreignObject|<text|href="http/i);
  const icon = readFileSync(path.join(PKG_ROOT, 'icon.svg'), 'utf8');
  assert.ok(statSync(path.join(PKG_ROOT, 'icon.svg')).size <= 256 * 1024);
  assert.doesNotMatch(icon, /<script|<style|on[a-z]+=|<text|foreignObject|href=/i);
});

test('内嵌技能：frontmatter 合法、无个人昵称/本机绝对路径残留', () => {
  const skill = loadSkill();
  assert.equal(skill.name, SKILL_NAME);
  assert.ok(skill.description.length > 50);
  assert.ok(skill.content.includes('debate_workbench'));
  assert.ok(skill.content.includes('/wb'));
  assert.ok(skill.content.includes('左侧栏') || skill.content.includes('主面板'));
  assert.ok(skill.content.includes('/debate-workbench'));
  assert.ok(!skill.content.includes('昵称姜霖钢'), '公开技能不应写死个人昵称');
  const parsed = parseFrontmatter("---\nname: x\ndescription: 'it''s ok'\n---\nbody");
  assert.equal(parsed.data.description, "it's ok");
  assert.equal(parseFrontmatter('no frontmatter').body, 'no frontmatter');
});

test('参数护栏：非法类型明确报错，--flag --value 转为 --flag=value，超长拦截', () => {
  assert.equal(validateAndNormalizeArgs({ cmd: 'x' }).ok, false);
  assert.equal(validateAndNormalizeArgs(123).ok, false);
  assert.equal(validateAndNormalizeArgs(['a', { b: 1 }]).ok, false);
  assert.equal(validateAndNormalizeArgs('guide').ok, false, '工具 args 默认只收数组');
  assert.deepEqual(validateAndNormalizeArgs(['node', 'workbench/cli.js', 'guide']).args, ['guide']);
  assert.deepEqual(validateAndNormalizeArgs(['materials', 'add', '--title', '--我的标题']).args, ['materials', 'add', '--title=--我的标题']);
  const big = ['x'.repeat(MAX_ARG_BYTES + 10)];
  assert.equal(validateAndNormalizeArgs(big).ok, false);
  assert.ok(validateAndNormalizeArgs(big).error.includes('参数过长'));
  assert.ok(validateAndNormalizeArgs(['a\0b']).ok === false);
  assert.deepEqual(splitArgs('materials add --title "中国 AI 报告"'), ['materials', 'add', '--title', '中国 AI 报告']);
  assert.deepEqual(splitArgs('a "b c"'), ['a', 'b c']);
  const inv = buildCliInvocation({ repoRoot: REPO_ROOT, args: ['guide'], mock: true, room: 'RJKC7L' });
  assert.deepEqual(inv.argv, ['--mock', '--room', 'RJKC7L', '--no-color', 'guide']);
});

test('环境变量过滤：剔除 GitHub 等无关凭据，保留模型/系统变量与 ELECTRON_RUN_AS_NODE', () => {
  const e = buildChildEnv({
    GITHUB_TOKEN: 'ghp_secret', GH_TOKEN: 'gh_secret', FEISHU_APP_SECRET: 'fs_secret',
    OPENAI_API_KEY: 'sk-keep', DEEPSEEK_API_KEY: 'ds-keep', PATH: 'p', FORCE_COLOR: '1',
  });
  assert.equal(e.GITHUB_TOKEN, undefined);
  assert.equal(e.GH_TOKEN, undefined);
  assert.equal(e.FEISHU_APP_SECRET, undefined);
  assert.equal(e.FORCE_COLOR, undefined);
  assert.equal(e.OPENAI_API_KEY, 'sk-keep');
  assert.equal(e.DEEPSEEK_API_KEY, 'ds-keep');
  assert.equal(e.PATH, 'p');
  assert.equal(e.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(e.NO_COLOR, '1');
});

test('串行队列 enqueue：同 key 任务按序执行，异常不中断后续任务', async () => {
  const order = [];
  const results = await Promise.all([
    enqueue('repo-x', async () => { order.push('a-start'); await new Promise(r => setTimeout(r, 40)); order.push('a-end'); throw new Error('boom'); }).catch(e => e.message),
    enqueue('repo-x', async () => { order.push('b-start'); order.push('b-end'); return 'b-ok'; }),
  ]);
  assert.deepEqual(results, ['boom', 'b-ok']);
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end']);
});

test('runWorkbench：仓库不存在返回错误结果、预先取消不启动子进程、有界采集与超时杀进程', async () => {
  const miss = await runWorkbench({ repoRoot: path.join(os.tmpdir(), 'no-such-repo-xyz-123') });
  assert.equal(miss.ok, false);
  assert.match(miss.output, /不是有效的 debate-arena 仓库/);
  const badArgs = await runWorkbench({ repoRoot: REPO_ROOT, args: { bad: 1 } });
  assert.equal(badArgs.ok, false);
  assert.match(badArgs.output, /参数错误/);

  // 用 fake pkgRoot 定位仓库 + cliPath 指向 slow.mjs 测采集上限与超时（无需真实 cli.js）
  const fakeRoot = mkdtempSync(path.join(os.tmpdir(), 'wb-root-'));
  const slowScript = path.join(HERE, 'fixtures', 'slow.mjs');
  mkdirSync(path.join(fakeRoot, 'workbench', 'lib'), { recursive: true });
  writeFileSync(path.join(fakeRoot, 'workbench', 'cli.js'), '// fake');
  writeFileSync(path.join(fakeRoot, 'workbench', 'lib', 'runtime.js'), '// fake');
  const t0 = Date.now();
  const timed = await runWorkbench({ repoRoot: fakeRoot, cliPath: slowScript, args: ['10000'], timeoutMs: 1500 });
  assert.equal(timed.ok, false, timed.output);
  assert.match(timed.output, /超时/);
  assert.ok(Date.now() - t0 < 12000, '超时应及时杀进程返回');
  const c = clip('abc', 50);
  assert.ok(c.text.length <= 160);
});

test('apply：注册工具、技能、/wb 命令与面板路由；enablePrompt 默认关闭，开启时才注册提示段', () => {
  const fakeRoot = mkdtempSync(path.join(os.tmpdir(), 'wb-fake-root-'));
  mkdirSync(path.join(fakeRoot, 'workbench', 'lib'), { recursive: true });
  writeFileSync(path.join(fakeRoot, 'workbench', 'cli.js'), '// fake');
  writeFileSync(path.join(fakeRoot, 'workbench', 'lib', 'runtime.js'), '// fake');
  const routes = new Map();
  const { ctx, state } = makeStubCtx({ routes });
  plugin.apply(ctx, { repoRoot: fakeRoot });
  assert.deepEqual(plugin.inject, ['tools', 'skills', 'commands']);
  assert.equal(state.tools.length, 1);
  assert.equal(state.tools[0].name, TOOL_NAME);
  assert.equal(state.skills.length, 1);
  assert.equal(state.commands.length, 1);
  assert.equal(state.commands[0].name, 'wb');
  assert.equal(COMMAND_NAME, 'wb');
  assert.equal(state.sections.length, 0, '默认不注入常驻系统提示段');
  assert.ok(state.routes.includes('/api/dsh-debate-workbench/overview'));
  assert.ok(state.routes.includes('/api/dsh-debate-workbench/action'));
  for (const e of state.effects) e.dispose();
  assert.equal(state.tools.length + state.skills.length + state.commands.length, 0);

  const { ctx: ctx2, state: s2 } = makeStubCtx({ routes: new Map() });
  plugin.apply(ctx2, { repoRoot: fakeRoot, enablePrompt: true });
  assert.equal(s2.sections.length, 1);
});

test('apply：无 connection 服务的路由环境中优雅降级（工具/技能/命令仍注册）', () => {
  const { ctx, state } = makeStubCtx({ routes: null });
  plugin.apply(ctx, { repoRoot: path.join(os.tmpdir(), 'definitely-missing-repo-999') });
  assert.equal(state.tools.length, 1);
  assert.equal(state.skills.length, 1);
  assert.equal(state.routes.length, 0);
  assert.equal(state.warnings.length, 1);
  assert.throws(() => plugin.apply(ctx, { repoRoot: 42 }), /repoRoot 必须是字符串/);
});

test('工具 execute 与 /wb handler（mock 子进程，临时目录）', NEED_REPO, async () => {
  await withTempEnv(async () => {
    const tool = buildToolDefinition({ repoRoot: REPO_ROOT });
    assert.deepEqual(tool.output.render({}, { output: 'hi' }), [{ type: 'text', text: 'hi' }]);
    const invalid = await tool.execute({ args: { wrong: true } }, {});
    assert.equal(invalid.ok, false);
    assert.match(invalid.output, /参数错误/);

    const run = (args, extra = {}) => tool.execute({ args, ...extra }, { signal: new AbortController().signal });
    const room = await run(['room', 'create', '插件测试辩题：AI 利大于弊', '--side', 'affirmative', '--format', '华辩'], { mock: true });
    assert.equal(room.ok, true, room.output);
    assert.equal((await run(['outline', 'generate'], { mock: true })).ok, true);
    assert.equal((await run(['materials', 'add', '--title', '资料A', '--content', '内容', '--url', 'https://example.com/1', '--verified'], { mock: true })).ok, true);
    assert.equal((await run(['debate', 'run', '--preset', 'quick'], { mock: true })).ok, true);
    assert.equal((await run(['validate'], { mock: true })).ok, true);

    // /wb handler 指向同一个临时数据文件 → 应能看到刚建的房间
    const cmdDef = buildCommandDefinition({ repoRoot: REPO_ROOT });
    const status = await cmdDef.handler({ rawInput: '', signal: new AbortController().signal });
    assert.equal(status.kind, 'success', status.text);
    assert.match(status.text, /插件测试辩题/);
    const bad = await cmdDef.handler({ rawInput: 'no-such-subcommand', signal: new AbortController().signal });
    assert.equal(bad.kind, 'error');
  });
});

test('面板动作白名单 actionToArgv 与非法动作拦截', () => {
  assert.deepEqual(actionToArgv('outline.generate'), [['outline', 'generate']]);
  assert.deepEqual(actionToArgv('debate.run', { preset: 'full' }), [['debate', 'run', '--preset', 'full']]);
  assert.deepEqual(actionToArgv('debate.run', { preset: 'evil; rm -rf' }), [['debate', 'run', '--preset', 'quick']]);
  assert.throws(() => actionToArgv('room.delete', {}), /不支持的面板操作/);
  assert.throws(() => actionToArgv('materials.add', { content: '无标题' }), /标题不能为空/);
  assert.throws(() => actionToArgv('room.create', { topic: '' }), /请输入辩题/);
});

test('面板路由：overview 与 action 端到端（mock 模式，临时数据文件）', NEED_REPO, async () => {
  await withTempEnv(async () => {
    const routes = new Map();
    registerPanelRoutes({ inject: (deps, cb) => cb({ get: () => ({ fetch: { register: (def) => { routes.set(def.path, def.fetch); return () => {}; } } }), effect: (fn) => fn() }) }, { repoRoot: REPO_ROOT });
    const overviewFn = routes.get('/api/dsh-debate-workbench/overview');
    const actionFn = routes.get('/api/dsh-debate-workbench/action');
    const post = (fn, body) => fn(new Request('http://localhost/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).then(r => r.json());

    const empty = await post(overviewFn, {});
    assert.equal(empty.ok, true);
    assert.equal(empty.overview.hasRoom, false);

    const created = await post(actionFn, { action: 'room.create', params: { topic: '面板路由测试辩题', side: 'affirmative' }, mock: true });
    assert.equal(created.ok, true, created.error);
    const ov = await post(overviewFn, {});
    assert.equal(ov.overview.hasRoom, true);
    assert.equal(ov.overview.currentRoom.topic, '面板路由测试辩题');
    assert.ok(ov.overview.status?.guide?.readiness >= 0);

    const debate = await post(actionFn, { action: 'debate.run', params: { preset: 'quick' }, mock: true });
    assert.equal(debate.ok, true, debate.error);
    assert.ok(debate.data?.debate?.history?.length === 2);
    const valRes = await post(actionFn, { action: 'validate', params: {} });
    assert.equal(valRes.ok, true, valRes.error);
    const bad = await post(actionFn, { action: '__nope__' });
    assert.equal(bad.ok, false);
  });
});

test('客户端半包 client.js：注册左栏入口 sidebar.panellist 与主面板 main（同 key），不污染斜杠列表', () => {
  const code = readFileSync(path.join(PKG_ROOT, 'lib', 'client.js'), 'utf8');
  let registered = null;
  const fakeWindow = { __ModuleLoader__: { load(o) { registered = o; } } };
  const appendedStyles = [];
  const sandbox = {
    window: fakeWindow, console,
    document: {
      documentElement: { lang: 'zh-CN' },
      querySelector: () => null,
      createElement: () => ({ setAttribute() {}, remove() {} }),
      head: { appendChild: (el) => appendedStyles.push(el) },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  assert.equal(registered.id, 'dsh-debate-workbench');
  const fakeReact = { createElement: (t, p, ...c) => ({ t, p, c }), useState: (v) => [v, () => {}], useEffect: () => {}, useCallback: (f) => f, useRef: (v) => ({ current: v }) };
  const mod = registered.factory((id) => { assert.equal(id, 'react'); return fakeReact; });
  const slots = [];
  const effects = [];
  const ctx = {
    effect: (fn) => { effects.push(fn()); return effects[effects.length - 1]; },
    get: () => undefined,
    slots: {
      inject: (ownerKey, cb) => { cb(); },
      register: (def, Comp) => { slots.push({ def, Comp }); return () => {}; },
    },
  };
  mod.apply(ctx);
  assert.equal(slots.length, 2);
  const [panellist, main] = slots;
  assert.equal(panellist.def.name, 'sidebar.panellist');
  assert.equal(panellist.def.id, 'debate-workbench');
  assert.equal(typeof panellist.def.label, 'function');
  assert.equal(panellist.def.label(), '辩论备赛');
  assert.equal(panellist.Comp({ size: 16 }).t, 'svg');
  assert.equal(main.def.name, 'main');
  assert.equal(main.def.key, panellist.def.id, 'main 插槽 key 必须与 sidebar.panellist id 相同');
  assert.equal(typeof main.Comp, 'function');
  assert.ok(appendedStyles.length === 1);
  assert.ok(mod._test.CSS.includes('--dsw-alias-'), '样式应使用 DSH 主题变量');
  assert.ok(mod._test.summarizeForAgent({ hasRoom: false }, 'overview', null).includes('尚未选择'));
});
