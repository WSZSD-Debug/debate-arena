/**
 * 交互式终端菜单（readline）：数字选项，按备赛流程一步步走：
 *   设定辩题 → 提纲 → 检索/资料 → 模拟开赛 → 培训验证 → 复盘。
 * 每条菜单动作最终走 lib/commands.js 的 runCli，与单条命令行为一致。
 */
const readline = require('readline');
const { runCli } = require('./commands');
const { makeRenderer } = require('./render');
const {
  SIDE_LABEL, FORMATS, MATERIAL_TYPES, CRED_LABEL, CRED_ORDER,
} = require('./common');
const { ROUND_PRESETS } = require('./runtime');

/**
 * 行队列输入：在真实 TTY 下与 rl.question 等价；在管道/重定向输入（自动化测试）下，
 * 所有行可能在第一次提问前就到达——先缓存，提问时按顺序取，避免丢输入。
 */
function createPrompt() {
  const isTTY = Boolean(process.stdin.isTTY);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: isTTY });
  const lines = [];
  const waiters = [];
  let eof = false;
  rl.on('line', (line) => {
    lines.push(String(line == null ? '' : line).trim());
    flush();
  });
  rl.on('close', () => {
    eof = true;
    flush();
  });
  function flush() {
    while (waiters.length) {
      if (lines.length) {
        const w = waiters.shift();
        w.resolve(lines.shift());
      } else if (eof) {
        const w = waiters.shift();
        w.resolve('');
      } else break;
    }
  }
  const ask = (q) => new Promise((resolve) => {
    if (isTTY) process.stdout.write(q);
    if (lines.length) return resolve(lines.shift());
    if (eof) return resolve('');
    waiters.push({ resolve });
  });
  return {
    ask,
    rl,
    get closed() { return eof && lines.length === 0; },
    close() { try { rl.close(); } catch { /* ignore */ } },
  };
}

/** 交互式询问参数：返回 argv 数组（或 null 取消） */
async function promptRoomCreate(wb, io) {
  const { ask } = io;
  const topic = await ask('辩题（必填，直接回车取消）：');
  if (!topic) return null;
  const name = await ask('队伍名称（回车默认「正方备赛组」）：');
  const sideIn = await ask('持方 [1]正方 [2]反方 [3]双持方（默认 1）：');
  const side = sideIn === '2' ? 'negative' : sideIn === '3' ? 'both' : 'affirmative';
  const formatIn = await ask(`赛制 ${FORMATS.map((f, i) => `[${i + 1}]${f}`).join(' ')}（默认 1）：`);
  const format = FORMATS[Number(formatIn) - 1] || '华辩';
  const typeIn = await ask('辩题类型 [1]自动 [2]价值辩 [3]政策辩（默认 1）：');
  const type = typeIn === '2' ? 'value' : typeIn === '3' ? 'policy' : 'auto';
  const argv = ['room', 'create', topic, '--side', side, '--format', format, '--type', type];
  if (name) argv.push('--name', name);
  return argv;
}

async function promptMaterialAdd(wb, io) {
  const { ask, r } = io;
  const room = wb.requireRoom();
  const title = await ask('资料标题（回车取消）：');
  if (!title) return null;
  const content = await ask('资料内容/摘录（可空，但内容与链接不能同时为空）：');
  const url = await ask('来源链接（http/https，可空）：');
  const types = MATERIAL_TYPES;
  const tIn = await ask(`资料类型 ${types.map((t, i) => `[${i + 1}]${t}`).join(' ')}（默认 7 其他）：`);
  const type = types[Number(tIn) - 1] || '其他';
  const tags = await ask('标签（逗号分隔，可空）：');
  const needs = [];
  for (const a of room.dossier?.arguments || []) for (const n of a.evidenceNeeds || []) needs.push({ id: n.id, desc: n.description, arg: a.title });
  let need = '';
  if (needs.length) {
    console.log(r.s.gray('  证据需求（填序号关联，回车跳过）：'));
    needs.slice(0, 20).forEach((n, i) => console.log(`    ${i + 1}. ${n.desc}（${n.arg}）`));
    const nIn = await ask('关联证据需求序号（可空）：');
    if (/^\d+$/.test(nIn) && Number(nIn) >= 1 && Number(nIn) <= needs.length) need = String(Number(nIn));
  }
  const verifiedIn = await ask('是否已核实？[y/N]：');
  const argv = ['materials', 'add', '--title', title, '--type', type];
  if (content) argv.push('--content', content);
  if (url) argv.push('--url', url);
  if (tags) argv.push('--tags', tags);
  if (need) argv.push('--need', need);
  if (/^y/i.test(verifiedIn)) {
    argv.push('--verified');
    const cred = await ask(`可信度 ${CRED_ORDER.map((c, i) => `[${i + 1}]${CRED_LABEL[c]}`).join(' ')}（默认 2 中）：`);
    argv.push('--cred', CRED_ORDER[Number(cred) - 1] || 'medium');
  }
  return argv;
}

async function promptDebateRun(wb, io) {
  const { ask, r } = io;
  const room = wb.requireRoom();
  if (!(room.materials || []).length) {
    const go = await ask(r.s.yellow('当前房间还没有共享资料，模拟开赛时资料库为空。仍要开赛？[y/N]：'));
    if (!/^y/i.test(go)) return null;
  }
  const keys = Object.keys(ROUND_PRESETS);
  const pIn = await ask(`选择对练强度 ${keys.map((k, i) => `[${i + 1}]${ROUND_PRESETS[k].label}`).join(' ')}（默认 2 标准）：`);
  const preset = keys[Number(pIn) - 1] || 'standard';
  const tl = await ask('每轮发言字数上限（默认 300）：');
  const argv = ['debate', 'run', '--preset', preset];
  if (tl && /^\d+$/.test(tl)) argv.push('--time-limit', tl);
  return argv;
}

async function promptUseRoom(wb, io) {
  const { ask, r } = io;
  const rooms = wb.listRooms();
  console.log(r.s.bold('\n选择要切换的房间：'));
  if (!rooms.length) { console.log(r.s.yellow('  （还没有房间）先用「新建房间」创建。')); return null; }
  rooms.forEach((x, i) => console.log(`  [${i + 1}] ${x.id}（${x.code}）${SIDE_LABEL[x.side] || ''}｜${x.topic}`));
  const a = await ask('输入序号（回车取消）：');
  if (!/^\d+$/.test(a)) return null;
  const pick = rooms[Number(a) - 1];
  if (!pick) { console.log(r.s.red('  序号无效')); return null; }
  return ['room', 'use', pick.id];
}

async function promptNote(wb, io) {
  const { ask } = io;
  const text = await ask('复盘笔记（记录暴露的问题 / 下一步动作）：');
  if (!text) return null;
  return ['note', text];
}

async function promptDeleteMaterial(wb, io) {
  const { ask, r, color } = io;
  const room = wb.requireRoom();
  const mats = room.materials || [];
  if (!mats.length) { console.log(r.s.yellow('  （没有资料）')); return null; }
  await runCli(wb, ['materials'], { color });
  const a = await ask('要删除的资料序号（回车取消）：');
  if (!/^\d+$/.test(a)) return null;
  const pick = mats[Number(a) - 1];
  if (!pick) { console.log(r.s.red('  序号无效')); return null; }
  const c = await ask(`确认删除「${pick.title}」？[y/N]：`);
  if (!/^y/i.test(c)) return null;
  return ['materials', 'delete', String(Number(a))];
}

/** 根据 guide.nextActions 给出「下一步」可选项，返回 argv 或 null */
async function promptNextStep(wb, io) {
  const { ask, r } = io;
  const room = wb.currentRoom();
  if (!room) {
    console.log(r.s.yellow('  还没有当前房间：回主菜单选 1 新建房间。'));
    return null;
  }
  const { guide } = wb.guide();
  const actions = (guide.nextActions || []).slice(0, 5);
  if (!actions.length) {
    console.log(r.s.green('  引导没有待办项：可以模拟开赛（7）或复盘（9）。'));
    return null;
  }
  console.log(r.s.bold(`\n当前就绪度 ${guide.readiness}（${guide.level}）｜建议下一步：`));
  actions.forEach((a, i) => console.log(`  [${i + 1}] ${a.title}${a.detail ? r.s.gray(` — ${a.detail}`) : ''}`));
  const a = await ask('选一个自动执行（回车跳过）：');
  if (!/^\d+$/.test(a)) return null;
  const act = actions[Number(a) - 1];
  switch (act?.id) {
    case 'generate-outline':
    case 'define-needs':
      return ['outline', 'generate'];
    case 'generate-suggestions':
      return ['suggestions', 'generate'];
    case 'run-suggestions':
      return ['suggestions'];
    case 'cover-needs':
      return ['materials', 'add'];
    case 'verify-materials':
      return ['materials'];
    case 'validate':
      return ['debate', 'run'];
    case 'polish':
      return ['review'];
    case 'invite':
      return ['room', 'show'];
    default:
      return ['outline'];
  }
}

async function startRepl(wb, { color = true } = {}) {
  const r = makeRenderer(color);
  const pr = createPrompt();
  const io = { ask: pr.ask, r, color, pr };
  const run = async (argv) => {
    if (!argv) return;
    await runCli(wb, argv, { color });
  };

  const banner = [
    r.s.cyan('╔══════════════════════════════════════════════════════════════╗'),
    r.s.cyan('║') + r.s.bold('          辩论备赛工作台 · 终端交互模式                     ') + r.s.cyan('║'),
    r.s.cyan('╚══════════════════════════════════════════════════════════════╝'),
    r.s.gray(`  模型：${wb.runtime.modelLabel}｜搜索：${wb.runtime.searchLabel}${wb.runtime.mock ? '（离线演示）' : ''}`),
    r.s.gray('  流程：新建/选择房间 → 提纲 → 检索/资料 → 模拟开赛 → 培训验证 → 复盘'),
    r.s.gray('  随时输入 q 回车退出；输入数字选项执行。'),
  ];
  console.log(banner.join('\n'));

  for (;;) {
    if (pr.closed) break;
    const room = wb.currentRoom();
    const guide = room ? wb.prep.getGuide(room.id) : null;
    console.log('');
    console.log(r.s.gray('──────────────────────────────────────────────────────────────'));
    if (room) {
      console.log(`  ${r.s.bold(room.topic)} ${r.s.gray(`（${SIDE_LABEL[room.side] || room.side}｜${room.format}｜${room.code}）`)}`);
      console.log(`  就绪度 ${r.s.bold(`${guide.readiness}/100`)}（${guide.level}）｜资料 ${room.materials?.length || 0}｜报告 ${(room.validationReports || []).length}`);
    } else {
      console.log(r.s.yellow('  还没有当前房间（先选 1 新建，或 2 选择已有房间）'));
    }
    console.log(r.s.gray('──────────────────────────────────────────────────────────────'));
    console.log('  1) 新建房间          2) 选择/查看房间      3) 智能引导（进度/下一步）');
    console.log('  4) 生成/查看提纲      5) 证据检索建议       6) 管理共享资料');
    console.log('  7) 模拟开赛          8) 培训验证           9) 复盘与导出');
    console.log('  0) 跟随引导走下一步    h) 帮助               q) 退出');
    const ans = (await pr.ask('\n请选择> ')).toLowerCase();
    if (pr.closed || ans === 'q' || ans === 'quit' || ans === 'exit') break;

    try {
      if (ans === '1') {
        await run(await promptRoomCreate(wb, io));
      } else if (ans === '2') {
        if (!wb.currentRoom()) {
          await run(await promptUseRoom(wb, io));
        } else {
          await run(['room', 'show']);
          const more = await pr.ask('输入 r 切换房间，回车返回：');
          if (/^r/i.test(more)) await run(await promptUseRoom(wb, io));
        }
      } else if (ans === '3') {
        await run(['guide']);
        await pr.ask('（回车返回主菜单）');
      } else if (ans === '4') {
        console.log('  [1] 生成提纲（真实模型 30–120 秒）  [2] 查看完整提纲  [3] 查看论点与证据需求  [4] 查看攻防/质询  [5] 手工补丁（JSON 文件）');
        const a = await pr.ask('选择> ');
        if (a === '1') await run(['outline', 'generate']);
        else if (a === '2') await run(['outline']);
        else if (a === '3') await run(['outline', 'arguments']);
        else if (a === '4') await run(['outline', 'opposing']);
        else if (a === '5') {
          const f = await pr.ask('JSON 补丁文件路径：');
          if (f) await run(['outline', 'patch', '--file', f]);
        }
      } else if (ans === '5') {
        console.log('  [1] 查看检索建议  [2] 生成检索建议  [3] 查看某条检索词  [4] 按某条建议执行检索  [5] 按检索词检索');
        const a = await pr.ask('选择> ');
        if (a === '1') await run(['suggestions']);
        else if (a === '2') await run(['suggestions', 'generate']);
        else if (a === '3') {
          const n = await pr.ask('检索建议序号：');
          if (n) await run(['suggestions', 'show', n]);
        } else if (a === '4') {
          const n = await pr.ask('检索建议序号：');
          if (n) await run(['research', '--suggestion', n]);
        } else if (a === '5') {
          const q = await pr.ask('检索词：');
          if (q) await run(['research', q]);
        }
      } else if (ans === '6') {
        console.log('  [1] 资料列表  [2] 添加资料  [3] 核实资料  [4] 关联需求/建议  [5] 查看详情  [6] 删除资料  [7] 评论  [8] 点赞');
        const a = await pr.ask('选择> ');
        if (a === '1') await run(['materials']);
        else if (a === '2') await run(await promptMaterialAdd(wb, io));
        else if (a === '3') {
          await run(['materials']);
          const n = await pr.ask('要核实的资料序号：');
          if (n) {
            const cred = await pr.ask(`可信度 ${CRED_ORDER.map((c, i) => `[${i + 1}]${CRED_LABEL[c]}`).join(' ')}（默认 2 中，回车跳过）：`);
            const argv = ['materials', 'verify', n];
            if (cred && CRED_ORDER[Number(cred) - 1]) argv.push('--cred', CRED_ORDER[Number(cred) - 1]);
            await run(argv);
          }
        } else if (a === '4') {
          await run(['materials']);
          const n = await pr.ask('资料序号：');
          if (n) {
            const need = await pr.ask('关联证据需求（可空，回车跳过）：');
            const sug = await pr.ask('关联检索建议（可空，回车跳过）：');
            const argv = ['materials', 'link', n];
            if (need) argv.push('--need', need);
            if (sug) argv.push('--suggestion', sug);
            if (need || sug) await run(argv);
          }
        } else if (a === '5') {
          await run(['materials']);
          const n = await pr.ask('资料序号：');
          if (n) await run(['materials', 'show', n]);
        } else if (a === '6') {
          await run(await promptDeleteMaterial(wb, io));
        } else if (a === '7') {
          await run(['materials']);
          const n = await pr.ask('资料序号：');
          if (n) {
            const t = await pr.ask('评论内容：');
            if (t) await run(['materials', 'comment', n, t]);
          }
        } else if (a === '8') {
          await run(['materials']);
          const n = await pr.ask('资料序号：');
          if (n) await run(['materials', 'like', n]);
        }
      } else if (ans === '7') {
        await run(await promptDebateRun(wb, io));
        if (wb.currentRoom()) {
          const id = wb.latestDebateId(wb.currentRoom());
          if (id) {
            const more = await pr.ask('输入 s 查看最近一次辩论发言，回车返回：');
            if (/^s/i.test(more)) await run(['debate', 'show']);
          }
        }
      } else if (ans === '8') {
        await run(['validate']);
      } else if (ans === '9') {
        console.log('  [1] 复盘（完整）  [2] 复盘（精简）  [3] 写复盘笔记  [4] 导出复盘 Markdown  [5] 导出完整备赛文档');
        const a = await pr.ask('选择> ');
        if (a === '1') await run(['review']);
        else if (a === '2') await run(['review', '--short']);
        else if (a === '3') await run(await promptNote(wb, io));
        else if (a === '4') await run(['review', '--export']);
        else if (a === '5') await run(['export']);
      } else if (ans === '0') {
        await run(await promptNextStep(wb, io));
      } else if (ans === 'h' || ans === 'help' || ans === '?') {
        await run(['help']);
      } else if (ans === '') {
        continue;
      } else {
        console.log(r.s.yellow(`  未识别的选项「${ans}」；输入 h 看帮助，q 退出。`));
      }
    } catch (e) {
      console.log(r.s.red(`✗ ${e.message || e}`));
    }
  }
  pr.close();
  console.log(r.s.gray('\n已退出终端备赛工作台。进度与记录已保存，下次运行会继续。'));
}

module.exports = { startRepl };
