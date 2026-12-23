const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createWorkbench, resolveRounds } = require('../lib/runtime');
const { runCli } = require('../lib/commands');
const { makeRenderer } = require('../lib/render');
const { createWorkbenchWithMock, tempPaths } = require('./helpers');

test('mock 全流程：建房间 → 提纲 → 检索建议 → 检索/资料 → 模拟开赛 → 验证 → 复盘 → 导出', async () => {
  const paths = tempPaths();
  const wb = createWorkbench({ mock: true, ...paths });
  try {
    // 1. 建房间
    const room = wb.createRoom({ topic: '短视频让年轻人更孤独', side: 'affirmative', format: '华辩', name: '测试队' });
    assert.equal(room.topic, '短视频让年轻人更孤独');
    assert.ok(room.code);
    assert.equal(wb.currentRoom().id, room.id);

    // 2. 引导基线（确定性）
    const g0 = wb.guide().guide;
    assert.equal(g0.steps.length, 8);
    assert.equal(g0.dimensions.length, 5);
    assert.equal(g0.steps[0].status, 'doing');
    assert.ok(g0.readiness < 30, `基线就绪度应较低，实际 ${g0.readiness}`);

    // 3. 提纲（mock 模型）
    const outline = await wb.generateOutline();
    assert.equal(outline.room.dossier.outlineVersion, 1);
    assert.equal(outline.room.dossier.arguments.length, 3);
    assert.ok(outline.room.dossier.arguments.every(a => a.logicChain && a.claim && a.mechanism));
    assert.ok(outline.room.dossier.opposingArguments.length >= 2);
    assert.ok(outline.room.dossier.crossExamination.length >= 3);
    assert.ok(outline.room.dossier.crossExamination.every(c => ['摸', '打', '结', '堵'].includes(c.stage)));
    assert.ok(outline.room.dossier.redLines.length >= 1);
    assert.ok(outline.room.dossier.positionPlan.length >= 4);
    assert.ok(outline.room.dossier.mootPlan.rounds.length >= 3);
    assert.ok(outline.guide.readiness > g0.readiness);

    // 4. 证据检索建议
    const sug = await wb.generateSuggestions();
    assert.ok(sug.room.dossier.evidenceSuggestions.length >= 3);
    for (const s of sug.room.dossier.evidenceSuggestions) {
      const kinds = new Set((s.queries || []).map(q => q.kind));
      assert.ok(kinds.has('support'));
      assert.ok(kinds.has('counter'));
      assert.ok(kinds.has('verify'));
    }

    // 5. 检索（mock 搜索）+ 手动添加 + 关联 + 核实 + 互动
    const search = await wb.research({ suggestionRef: 1 });
    assert.equal(search.ok, true);
    assert.ok(search.added.length > 0);
    assert.equal(search.room.dossier.evidenceSuggestions[0].status, 'searched');

    const added = wb.addMaterial({
      title: '中国互联网络发展状况统计报告（第55次）',
      content: '截至2024年12月，我国网民规模达11.08亿人，短视频用户规模达10.40亿人，使用率93.8%（演示用，引用前须核对原文）。',
      url: 'https://www.cnnic.net.cn/',
      type: '统计数据',
      tags: '短视频,网民规模',
      needRef: 1,
      verified: true,
      credibility: 'high',
    });
    assert.equal(added.duplicate, false);
    assert.equal(added.material.type, '统计数据');
    assert.equal(added.material.verified, true);
    assert.ok(added.material.needId);
    assert.ok(added.room.stats.coveredNeedCount >= 1);

    // 同 URL 去重（不新建，仅补齐关联）
    const dup = wb.addMaterial({ title: '重复标题', content: 'x', url: 'https://www.cnnic.net.cn/' });
    assert.equal(dup.duplicate, true);
    assert.equal(dup.material.id, added.material.id);

    // 关联检索建议 → 建议置为已检索
    const linked = wb.linkMaterial(added.material.id, { suggestionRef: 2 });
    assert.equal(linked.suggestion.status, 'searched');
    assert.ok(linked.suggestion.materialIds.includes(added.material.id));

    // 资料类型别名归一
    const alias = wb.addMaterial({ title: '某权威报告', content: '报告要点', url: 'https://example.org/report', type: '权威报告' });
    assert.equal(alias.material.type, '其他');
    assert.equal(alias.typeAdjustedFrom, '权威报告');
    assert.throws(() => wb.addMaterial({ title: '坏类型', content: 'x', type: '不存在的类型' }), /资料类型/);

    // 核实 / 点赞 / 评论
    const verified = wb.verifyMaterial(alias.material.id, { credibility: 'medium' });
    assert.equal(verified.material.verified, true);
    const liked = wb.likeMaterial(added.material.id);
    assert.equal(liked.material.likes.length, 1);
    const commented = wb.commentMaterial(added.material.id, '引用前核对原文与统计口径');
    assert.equal(commented.material.comments.length, 1);

    // 6. 模拟开赛（mock 模型 + mock 搜索；标准 4 轮）
    const debate = await wb.runDebate({ preset: 'quick' });
    assert.equal(debate.debate.status, 'finished');
    assert.equal(debate.debate.history.length, 2);
    assert.equal(debate.debate.materialsCount, 5); // 检索 3 + 手动 1 + 别名类型 1；同 URL 去重不新增
    assert.ok(fs.existsSync(debate.file));
    for (const h of debate.debate.history) {
      assert.ok(h.content.length > 0);
      assert.ok(Array.isArray(h.citations));
      assert.ok(Array.isArray(h.invalidCitations));
      assert.ok(h.toolCalls.length > 0, 'mock 辩手应先检索资料库');
    }
    assert.ok(debate.debate.history.some(h => h.citations.length > 0), '应至少引用一条备赛资料');
    // 演示模型故意引用不存在的 S99，应被校验为无效引用
    assert.ok(debate.debate.history.some(h => h.invalidCitations.includes('S99')));
    assert.equal(wb.latestDebateId(wb.currentRoom()), debate.debate.id);

    // 7. 培训验证
    const val = wb.validate();
    assert.ok(val.report.id.startsWith('vr_'));
    assert.equal(val.report.debateId, debate.debate.id);
    assert.equal(val.report.metrics.composite, val.report.metrics.composite); // 数字
    assert.ok(val.report.metrics.composite > 0 && val.report.metrics.composite <= 100);
    assert.equal(val.report.counts.speeches, 2);
    assert.ok(val.report.breakdown.arguments.length === 3);
    assert.ok(val.report.breakdown.opposing.length >= 2);
    assert.ok(val.report.metrics.citationValidity < 1, '无效引用应拉低引用有效率');
    assert.equal(val.room.validationReports.length, 1);

    // 8. 复盘：低分项动作 + 环比 + 笔记
    const rev1 = wb.reviewData();
    assert.equal(rev1.latest.id, val.report.id);
    assert.equal(rev1.previous, null);
    assert.ok(rev1.actions.length > 0);
    assert.ok(rev1.actions.every(a => a.action && a.label));
    assert.ok(rev1.nextActions.length > 0);
    wb.addNote('下一场先补证据需求，再开赛。');
    const rev2 = wb.reviewData();
    assert.equal(rev2.notes.length, 1);
    assert.match(rev2.notes[0].text, /证据需求/);

    // 第二次验证 → 环比存在
    wb.validate();
    const rev3 = wb.reviewData();
    assert.ok(rev3.previous);
    assert.equal(rev3.all.length, 2);
    assert.ok(rev3.delta && Object.keys(rev3.delta).length === 8);

    // 9. 导出
    const exp = wb.exportMarkdown();
    assert.ok(fs.existsSync(exp.file));
    assert.ok(exp.markdown.includes('论点提纲') || exp.markdown.includes('一、'));
    const revExp = wb.exportReviewMarkdown();
    assert.ok(fs.existsSync(revExp.file));
    assert.match(revExp.markdown, /备赛复盘/);
    assert.match(revExp.markdown, /综合落地分/);

    // 10. 辩论记录列表
    const list = wb.listDebates();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, debate.debate.id);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('模拟开赛预设与轮次解析', () => {
  assert.equal(resolveRounds({ preset: 'quick' }).list.length, 2);
  assert.equal(resolveRounds({ preset: 'standard' }).list.length, 4);
  assert.equal(resolveRounds({ preset: 'full' }).list.length, 8);
  assert.equal(resolveRounds({ rounds: 3 }).list.length, 3);
  assert.equal(resolveRounds({ preset: 'full', rounds: 5 }).list.length, 5);
  assert.equal(resolveRounds({ preset: 'quick', timeLimit: 120 }).list[0].timeLimit, 120);
  assert.throws(() => resolveRounds({ preset: 'nope' }), /未知的模拟预设/);
  // 轮次按 一辩→二辩→三辩→四辩 交替
  const full = resolveRounds({ preset: 'full' }).list.map(r => r.position);
  assert.deepEqual(full, [
    'affirmative_1', 'negative_1', 'affirmative_2', 'negative_2',
    'affirmative_3', 'negative_3', 'affirmative_4', 'negative_4',
  ]);
});

test('CLI：帮助、未知命令、JSON 输出、参数解析（布尔开关不吞参数）', async () => {
  const paths = tempPaths();
  const wb = createWorkbench({ mock: true, ...paths });
  const capture = async (argv, io = {}) => {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (s) => { chunks.push(String(s)); return true; };
    try {
      const code = await runCli(wb, argv, { color: false, ...io });
      return { code, text: chunks.join('') };
    } finally {
      process.stdout.write = orig;
    }
  };
  try {
    const help = await capture(['help']);
    assert.equal(help.code, 0);
    assert.match(help.text, /终端备赛工作台/);
    assert.match(help.text, /模拟开赛/);

    const unknown = await capture(['nope']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.text, /未知命令/);

    const doctor = await capture(['--mock', 'doctor', '--json'], { json: true });
    assert.equal(doctor.code, 0);
    const doc = JSON.parse(doctor.text);
    assert.equal(doc.mock, true);
    assert.equal(doc.searchConfigured, true);

    // --json 无命令 → status JSON（不打印帮助）
    const status = await capture(['--mock', 'status', '--json'], { json: true });
    assert.equal(status.code, 0);
    const st = JSON.parse(status.text);
    assert.equal(st.room, null);

    // 创建房间：--name 的值不能因为「--mock 在命令前」被吞
    const created = await capture(['room', 'create', '测试辩题', '--side', 'negative', '--format', '新国辩', '--name', '测试队', '--json'], { json: true });
    assert.equal(created.code, 0);
    const room = JSON.parse(created.text).room;
    assert.equal(room.topic, '测试辩题');
    assert.equal(room.side, 'negative');
    assert.equal(room.format, '新国辩');
    assert.equal(room.name, '测试队');

    // 资料添加：--verified 是布尔开关，后面的 --cred 不应被吞
    const mat = await capture(['materials', 'add', '--title', '测试资料', '--content', '内容', '--url', 'https://example.com/a', '--verified', '--cred', 'high', '--type', '统计数据', '--json'], { json: true });
    assert.equal(mat.code, 0, mat.text);
    const m = JSON.parse(mat.text).material;
    assert.equal(m.verified, true);
    assert.equal(m.credibility, 'high');
    assert.equal(m.type, '统计数据');

    // 缺少辩题应报错（退出码 1）
    const bad = await capture(['room', 'create', '--json'], { json: true });
    assert.equal(bad.code, 1);
    assert.match(bad.text, /error/);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('房间引用支持序号/ID/邀请码；--room 临时覆盖不写状态', async () => {
  const paths = tempPaths();
  const wb = createWorkbench({ mock: true, ...paths });
  try {
    const r1 = wb.createRoom({ topic: '辩题一' });
    const r2 = wb.createRoom({ topic: '辩题二' });
    assert.equal(wb.currentRoom().id, r2.id);

    // 按列表序号切换（listAllRooms 按 updatedAt 倒序，r2 在前）
    const rooms = wb.listRooms();
    assert.equal(rooms[0].id, r2.id);
    const switched = wb.switchRoom(rooms[1].id);
    assert.equal(switched.id, r1.id);

    // 邀请码切换
    const byCode = wb.switchRoom(r2.code);
    assert.equal(byCode.id, r2.id);

    // --room 临时覆盖
    wb.setRoomOverride(r1.code);
    assert.equal(wb.currentRoom().id, r1.id);
    assert.equal(wb.requireRoom().id, r1.id);
    wb.setRoomOverride(null);
    assert.equal(wb.currentRoom().id, r2.id);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('边界：没有房间/没有提纲/没有辩论时的错误提示可执行', async () => {
  const paths = tempPaths();
  const wb = createWorkbench({ mock: true, ...paths });
  try {
    assert.throws(() => wb.requireRoom(), /还没有选择备赛房间/);
    wb.createRoom({ topic: '边界测试' });
    assert.throws(() => wb.validate(), /还没有可验证的模拟辩论/);
    await assert.rejects(wb.generateSuggestions(), /先生成论点提纲/);
    assert.throws(() => wb.findMaterial(wb.currentRoom(), '1'), /资料序号 1 超出范围/);
    assert.throws(() => wb.resolveArgument(wb.currentRoom(), '1'), /论点序号 1 超出范围/);
    assert.throws(() => wb.exportReviewMarkdown(), /还没有验证报告/);
    assert.throws(() => wb.addMaterial({ title: '', content: 'x' }), /资料标题不能为空/);
    assert.throws(() => wb.addMaterial({ title: 'x' }), /不能同时为空/);
  } finally {
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
});

test('解耦检查：备赛域不反向依赖工作台/辩论引擎/实时观战', () => {
  const prepDir = path.resolve(__dirname, '../../backend/src/prep');
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const f of fs.readdirSync(prepDir)) {
    if (!f.endsWith('.js')) continue;
    const src = stripComments(fs.readFileSync(path.join(prepDir, f), 'utf8'));
    assert.ok(!/require\([^)]*(debateEngine|realtime|routes\/debate|workbench)/i.test(src), `${f} 不应 require debateEngine/realtime/workbench`);
    assert.ok(!/debateEngine|realtime|workbench/i.test(src), `${f} 不应引用 debateEngine/realtime/workbench`);
  }
});

test('渲染：无颜色时输出纯文本且包含关键信息', () => {
  const r = makeRenderer(false);
  assert.equal(r.s.bold('x'), 'x');
  assert.ok(r.h1('标题').join('\n').includes('标题'));
});
