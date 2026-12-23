/**
 * 终端备赛工作台 · 命令实现。
 * 每个命令是 async ({ wb, args, opts, out, r, jsonMode }) => exitCode。
 * CLI 与交互菜单共用这一层。
 */
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('./common');
const {
  makeRenderer,
  renderRoom,
  renderRoomList,
  renderGuide,
  renderOutline,
  renderSuggestions,
  renderSuggestionDetail,
  renderMaterials,
  renderSearchResult,
  renderDebate,
  renderReview,
  renderDoctor,
  renderError,
  reviewLevelText,
} = require('./render');

const HELP_TEXT = `终端备赛工作台（debate-arena workbench）

在终端里跟着「辩题 → 提纲 → 检索/资料 → 模拟开赛 → 培训验证 → 复盘」一步步走完备赛。
复用现有备赛模块（prep）与辩论引擎（debateEngine），不启动 Web 服务。

用法：
  node workbench/cli.js [全局选项] <命令> [子命令] [参数]

全局选项：
  --mock           离线演示模式（假模型 + 假搜索，不联网、不花钱；用于跑通流程）
  --json           机器可读输出（适合脚本/自动化；不输出颜色与动画）
  --no-color       关闭 ANSI 颜色
  --room <ID|邀请码>  临时指定房间（不改当前房间）
  -h, --help       查看帮助

推荐流程（每步都有提示）：
  doctor                         环境自检（模型/Key/搜索/数据文件）
  room create "辩题" --side affirmative --format 华辩 --type auto
  guide                          看 5 维得分、8 步进度与下一步
  outline generate               生成论点提纲（真实模型约 30–120 秒；--mock 秒回）
  outline                        查看提纲（定义/判准/论点/逻辑链/证据需求/预判/质询/底线/分工）
  suggestions generate           生成证据检索建议（正查/反查/口径核实）
  research --suggestion 1        按建议检索（未配置搜索时用 materials add 手动补）
  materials add --title "..." --content "..." --url "https://..." --need 1 --type 统计数据
  materials verify 1 --cred high 核实资料；materials link 1 --suggestion 1 关联检索建议
  debate run --preset standard   用共享资料模拟开赛（模型辩手逐轮发言、引用校验）
  validate                       生成培训验证报告（8 指标 + 综合落地分）
  review                         复盘：指标明细、低分项回补动作、系统建议、环比
  note "..."                     记复盘笔记；review --export 导出复盘 Markdown
  export                         导出完整备赛文档 Markdown

命令一览：
  doctor | env                 环境自检
  room list|show|create|use|set|join
  guide [--compact]            智能引导（5 维 + 8 步 + 下一步 + 路线图 + 技术卡 + 模考）
  outline [show [--section 名称] | generate | patch --file <json>]
  suggestions [list | show <序号> | generate]
  research [<检索词>] [--suggestion <序号>] [--need <序号>] [--argument <序号>] [--title <标题>]
  materials [list [--verbose] | show <序号> | add --title ... --content ... --url ... --type ... --tags ... --need <序号> --argument <序号> --suggestion <序号> --verified [--cred high|medium|low|unverified] | verify <序号> [--cred ...] | link <序号> --need <序号> [--suggestion <序号>] [--argument <序号>] | like <序号> | comment <序号> "内容" | delete <序号>]
  debate [list | run [--preset quick|standard|full] [--rounds N] [--time-limit 秒数] | show [<ID>] [--full]]
  validate [--debate <ID>]     生成培训验证报告
  review [--short] [--export]  复盘（最新报告 + 环比 + 回补动作 + 笔记）
  note "内容"                  追加复盘笔记
  export [--review]            导出备赛文档 / 复盘 Markdown
  status                       一屏总览（房间 / 进度 / 最近开赛 / 最新报告）
  repl                         进入交互式菜单（数字选择，一步步走流程）
  help [命令]                  查看帮助`;

function makeOut(jsonMode) {
  const lines = [];
  return {
    lines,
    push(...xs) {
      for (const x of xs) {
        if (Array.isArray(x)) lines.push(...x);
        else lines.push(String(x));
      }
    },
    print() {
      process.stdout.write(`${lines.join('\n')}\n`);
    },
    json(value) {
      process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    },
  };
}

function pickSection(opts, positional) {
  return opts.section || (positional && positional[0]) || undefined;
}

/** 把 CLI 参数转成 material 输入 */
function materialInputFromOpts(opts, positional) {
  const input = {};
  if (opts.title !== undefined) input.title = opts.title;
  if (opts.content !== undefined) input.content = opts.content;
  if (opts.url !== undefined) input.url = opts.url;
  if (opts.type !== undefined) input.type = opts.type;
  if (opts.tags !== undefined) input.tags = opts.tags;
  if (opts.verified === true) input.verified = true;
  if (opts.cred !== undefined) input.credibility = opts.cred;
  if (opts.need !== undefined) input.needRef = opts.need;
  if (opts.argument !== undefined || opts.arg !== undefined) input.argumentRef = opts.argument !== undefined ? opts.argument : opts.arg;
  if (opts.suggestion !== undefined || opts.sug !== undefined) input.suggestionRef = opts.suggestion !== undefined ? opts.suggestion : opts.sug;
  // 位置参数补充：materials add <标题> [内容]
  if (input.title === undefined && positional[0]) input.title = positional[0];
  if (input.content === undefined && positional[1]) input.content = positional[1];
  // 允许 --file 读 JSON 输入
  if (opts.file) {
    const raw = fs.readFileSync(String(opts.file), 'utf8');
    Object.assign(input, JSON.parse(raw));
  }
  return input;
}

async function cmdHelp(wb, { args, opts, out, r }) {
  const topic = args[0];
  if (!topic) {
    out.push(r.s.cyan(HELP_TEXT));
    return 0;
  }
  const blocks = {
    room: `room 命令：\n  room list                              列出本机全部备赛房间\n  room create "辩题" [--name 队名] [--side affirmative|negative|both] [--format 华辩|新国辩|奥瑞冈|其他] [--type auto|value|policy]\n  room use <房间序号|房间ID|邀请码>       切换当前房间\n  room join <邀请码> [--name 昵称]        以当前成员身份加入房间\n  room show                              查看当前房间\n  room set [--name ...] [--topic ...] [--side ...] [--format ...] [--type ...]`,
    outline: `outline 命令：\n  outline [show [--section definitions|criterion|battlefields|arguments|opposing|cross|redlines|plan|suggestions]]\n  outline generate                       调用模型生成完整提纲（约 30–120 秒）\n  outline patch --file <json>            用 JSON 补丁手工打磨（字段同 prep dossier）`,
    materials: `materials 命令：\n  materials [list] [--verbose]\n  materials show <序号|ID>\n  materials add --title "标题" --content "摘录/要点" [--url "https://..."] [--type 统计数据|学术研究|新闻事件|政策法规|典型案例|网页检索|其他] [--tags "a,b"] [--need <需求序号>] [--argument <论点序号>] [--suggestion <建议序号>] [--verified] [--cred high|medium|low|unverified]\n  materials verify <序号> [--cred high|medium|low|unverified]\n  materials link <序号> --need <需求序号> [--suggestion <建议序号>] [--argument <论点序号>]\n  materials like <序号> / materials comment <序号> "内容" / materials delete <序号>`,
    debate: `debate 命令：\n  debate list                            列出已保存的模拟辩论\n  debate run [--preset quick|standard|full] [--rounds N] [--time-limit 秒数]\n     quick=2 轮（一辩立论）；standard=4 轮（一/二辩）；full=8 轮（一至四辩）\n     用当前房间的共享资料作为资料库；模型辩手会先检索资料再发言并标注 [S编号]\n  debate show [<ID>] [--full]            查看最近/指定模拟辩论的发言与引用校验`,
    review: `review / validate：\n  validate [--debate <ID>]               用当前房间 + 一场模拟辩论生成验证报告\n  review [--short] [--export]            查看复盘（指标、明细、低分项动作、建议、笔记）\n  note "内容"                            追加复盘笔记\n  export [--review]                      导出 Markdown 到 workbench/out/`,
  };
  out.push(r.s.cyan(blocks[topic] || `没有「${topic}」的详细帮助。\n\n${HELP_TEXT}`));
  return 0;
}

async function cmdDoctor(wb, { out, opts, r, jsonMode }) {
  const doc = wb.doctor();
  if (jsonMode) return out.json(doc);
  out.push(renderDoctor(doc, r));
  return 0;
}

async function cmdRoom(wb, { wbRef, args, opts, out, r, jsonMode }) {
  const sub = args[0] || 'show';
  if (sub === 'list' || sub === 'ls') {
    const rooms = wb.listRooms();
    if (jsonMode) return out.json({ rooms });
    out.push(renderRoomList(rooms, r, wb.currentRoom()?.id));
    return 0;
  }
  if (sub === 'show') {
    const room = wb.requireRoom();
    if (jsonMode) return out.json({ room });
    out.push(renderRoom(room, r));
    return 0;
  }
  if (sub === 'create' || sub === 'new') {
    const room = wb.createRoom({
      topic: args[1],
      name: opts.name,
      side: opts.side,
      format: opts.format,
      debateType: opts.type,
      memberName: opts.member,
    });
    if (jsonMode) return out.json({ room });
    out.push(...renderRoom(room, r));
    out.push(r.s.gray('  下一步：guide 看进度 → outline generate 生成提纲。'));
    return 0;
  }
  if (sub === 'use' || sub === 'switch') {
    const ref = args[1];
    if (!ref) throw new Error('缺少房间序号/ID/邀请码：room use <序号|ID|邀请码>');
    // 支持 room use <列表序号>：按当前列表顺序解析
    const rooms = wb.listRooms();
    let room;
    if (/^\d+$/.test(String(ref))) {
      const pick = rooms[Number(ref) - 1];
      if (!pick) throw new Error(`房间序号 ${ref} 超出范围（共 ${rooms.length} 个房间）`);
      room = wb.switchRoom(pick.id);
    } else {
      room = wb.switchRoom(ref);
    }
    if (jsonMode) return out.json({ room });
    out.push(...renderRoom(room, r));
    return 0;
  }
  if (sub === 'join') {
    const code = args[1];
    if (!code) throw new Error('缺少邀请码：room join <邀请码> [--name 昵称]');
    const room = wb.joinRoom({ code, memberName: opts.name || opts.member });
    if (jsonMode) return out.json({ room });
    out.push(...renderRoom(room, r));
    return 0;
  }
  if (sub === 'set') {
    const room = wb.patchRoom({ name: opts.name, topic: opts.topic, side: opts.side, format: opts.format, debateType: opts.type });
    if (jsonMode) return out.json({ room });
    out.push(...renderRoom(room, r));
    return 0;
  }
  throw new Error(`未知 room 子命令「${sub}」：可用 list / show / create / use / join / set`);
}

async function cmdGuide(wb, { out, opts, r, jsonMode }) {
  const { room, guide } = wb.guide();
  if (jsonMode) return out.json({ roomId: room.id, topic: room.topic, guide });
  out.push(renderGuide(guide, r, { compact: opts.compact === true }));
  if (opts.compact) out.push('', r.s.gray('  guide 查看完整路线图 / 技术动作卡 / 模考计划。'));
  return 0;
}

async function cmdOutline(wb, { args, opts, out, r, jsonMode }) {
  const sub = args[0] || 'show';
  if (sub === 'generate' || sub === 'gen' || sub === 'g') {
    const { room, guide, elapsedMs } = await wb.generateOutline({
      onProgress: (msg) => { if (!jsonMode) process.stderr.write(`${r.s.gray(`  … ${msg}`)}\n`); },
    });
    if (jsonMode) return out.json({ room, guide, elapsedSeconds: Math.round(elapsedMs / 1000) });
    out.push(r.s.green(`✓ 提纲生成完成（${(elapsedMs / 1000).toFixed(1)} 秒，v${room.dossier.outlineVersion}）`));
    out.push(...renderOutline(room, r));
    out.push('', r.s.gray(`  就绪度：${guide.readiness}（${guide.level}）｜下一步：suggestions generate`));
    return 0;
  }
  if (sub === 'show' || sub === 'view') {
    const room = wb.requireRoom();
    if (jsonMode) return out.json({ roomId: room.id, dossier: room.dossier });
    out.push(renderOutline(room, r, { section: pickSection(opts, args.slice(1)) }));
    return 0;
  }
  if (sub === 'patch') {
    if (!opts.file) throw new Error('outline patch 需要 --file <json 文件>（字段同题纲：definitions/criterion/arguments/...）');
    const patch = JSON.parse(fs.readFileSync(String(opts.file), 'utf8'));
    const room = wb.requireRoom();
    const member = wb.actingMember(room);
    const next = wb.prep.patchDossier(room.id, { memberId: member?.id, patch });
    if (jsonMode) return out.json({ room: next });
    out.push(r.s.green('✓ 提纲已更新'));
    out.push(...renderOutline(next, r));
    return 0;
  }
  // 默认：outline [show]... 允许 `outline arguments` 直接看小节
  if (['definitions', 'criterion', 'battlefields', 'arguments', 'opposing', 'cross', 'redlines', 'plan', 'suggestions'].includes(sub)) {
    const room = wb.requireRoom();
    if (jsonMode) return out.json({ roomId: room.id, dossier: room.dossier });
    out.push(renderOutline(room, r, { section: sub }));
    return 0;
  }
  throw new Error(`未知 outline 子命令「${sub}」：可用 show / generate / patch --file`);
}

async function cmdSuggestions(wb, { args, opts, out, r, jsonMode }) {
  const sub = args[0] || 'list';
  if (sub === 'generate' || sub === 'gen' || sub === 'g') {
    const { room, guide, elapsedMs } = await wb.generateSuggestions({
      onProgress: (msg) => { if (!jsonMode) process.stderr.write(`${r.s.gray(`  … ${msg}`)}\n`); },
    });
    if (jsonMode) return out.json({ room, guide, elapsedSeconds: Math.round(elapsedMs / 1000) });
    out.push(r.s.green(`✓ 证据检索建议生成完成（${(elapsedMs / 1000).toFixed(1)} 秒，共 ${(room.dossier.evidenceSuggestions || []).length} 条）`));
    out.push(...renderSuggestions(room, r));
    out.push('', r.s.gray('  下一步：suggestions show <序号> 查看检索词 → research --suggestion <序号> 检索；或 materials add 手动补资料。'));
    return 0;
  }
  if (sub === 'show' || sub === 'view') {
    const room = wb.requireRoom();
    const n = Number(args[1]);
    if (!Number.isFinite(n) || n < 1) throw new Error('用法：suggestions show <序号>');
    if (jsonMode) return out.json({ suggestion: (room.dossier.evidenceSuggestions || [])[n - 1] || null });
    out.push(renderSuggestionDetail(room, n - 1, r));
    return 0;
  }
  if (sub === 'list' || sub === 'ls' || sub === '') {
    const room = wb.requireRoom();
    if (jsonMode) return out.json({ suggestions: room.dossier.evidenceSuggestions || [] });
    out.push(renderSuggestions(room, r));
    return 0;
  }
  throw new Error(`未知 suggestions 子命令「${sub}」：可用 list / show <序号> / generate`);
}

async function cmdResearch(wb, { args, opts, out, r, jsonMode }) {
  const query = args.join(' ').trim() || opts.query || '';
  const res = await wb.research({
    suggestionRef: opts.suggestion !== undefined ? opts.suggestion : opts.sug,
    query,
    argumentRef: opts.argument !== undefined ? opts.argument : opts.arg,
    needRef: opts.need,
    title: opts.title,
  });
  if (jsonMode) return out.json({ ok: res.ok, searchConfigured: res.searchConfigured, query: res.query, added: res.added || [], duplicates: res.duplicates || 0, message: res.message || '' });
  out.push(renderSearchResult(res, r));
  if (!res.ok) {
    out.push(r.s.gray('  手动补资料：materials add --title "..." --content "..." --url "..." --need <需求序号> --type 统计数据'));
    return 0;
  }
  out.push(r.s.gray(`  下一步：materials list 查看资料并 verify / link；准备好了就 debate run。`));
  return 0;
}

async function cmdMaterials(wb, { args, opts, out, r, jsonMode }) {
  const sub = args[0] || 'list';
  if (sub === 'list' || sub === 'ls') {
    const { room, materials } = wb.listMaterials();
    if (jsonMode) return out.json({ materials });
    out.push(renderMaterials(room, r, { verbose: opts.verbose === true }));
    return 0;
  }
  if (sub === 'show' || sub === 'view') {
    const room = wb.requireRoom();
    const mat = wb.findMaterial(room, args[1]);
    if (jsonMode) return out.json({ material: mat });
    const tmp = { ...room, materials: [mat] };
    out.push(renderMaterials(tmp, r, { verbose: true }));
    return 0;
  }
  if (sub === 'add' || sub === 'new') {
    const input = materialInputFromOpts(opts, args.slice(1));
    const res = wb.addMaterial(input);
    if (jsonMode) return out.json({ material: res.material, duplicate: res.duplicate, stats: res.room?.stats, guide: res.guide, typeAdjustedFrom: res.typeAdjustedFrom || null });
    if (res.typeAdjustedFrom) out.push(r.s.gray(`  资料类型「${res.typeAdjustedFrom}」已归为合法类型「${res.material.type}」`));
    if (res.duplicate) {
      out.push(r.s.yellow(`! 已存在同一链接的资料：${res.material.title}（${res.material.id}）——已补齐关联，未重复新增`));
    } else {
      out.push(r.s.green(`✓ 已添加资料：${res.material.title}（${res.material.id}）`));
    }
    out.push(...renderMaterials(res.room, r));
    return 0;
  }
  if (sub === 'verify') {
    const ref = args[1];
    if (!ref) throw new Error('用法：materials verify <序号|ID> [--cred high|medium|low|unverified]');
    const res = wb.verifyMaterial(ref, { verified: opts.unverify === true ? false : true, credibility: opts.cred });
    if (jsonMode) return out.json({ material: res.material, stats: res.room?.stats, guide: res.guide });
    out.push(r.s.green(`✓ 已标记${res.material.verified ? '已核实' : '未核实'}：${res.material.title}（可信度 ${res.material.credibility || '—'}）`));
    return 0;
  }
  if (sub === 'link') {
    const ref = args[1];
    if (!ref) throw new Error('用法：materials link <序号|ID> --need <需求序号> [--suggestion <建议序号>] [--argument <论点序号>]');
    if (opts.need === undefined && opts.suggestion === undefined && opts.argument === undefined && opts.arg === undefined) {
      throw new Error('至少提供 --need / --suggestion / --argument 之一');
    }
    const res = wb.linkMaterial(ref, {
      argumentRef: opts.argument !== undefined ? opts.argument : opts.arg,
      needRef: opts.need,
      suggestionRef: opts.suggestion !== undefined ? opts.suggestion : opts.sug,
    });
    if (jsonMode) return out.json({ material: res.material, suggestion: res.suggestion || null, stats: res.room?.stats, guide: res.guide });
    out.push(r.s.green(`✓ 已关联资料：${res.material.title}`));
    out.push(`  ${r.s.gray(`论点 ${res.material.argumentId || '—'}｜需求 ${res.material.needId || '—'}`)}${res.suggestion ? r.s.gray(`｜检索建议 ${res.suggestion.id} → 已检索`) : ''}`);
    out.push(r.s.gray(`  证据需求覆盖：${res.room.stats.coveredNeedCount}/${res.room.stats.needCount}；检索建议已检索：${res.room.stats.searchedSuggestionCount}/${res.room.stats.suggestionCount}`));
    return 0;
  }
  if (sub === 'like') {
    const ref = args[1];
    if (!ref) throw new Error('用法：materials like <序号|ID>');
    const res = wb.likeMaterial(ref);
    if (jsonMode) return out.json({ material: res.material });
    out.push(r.s.green(`✓ 已${(res.material.likes || []).includes(wb.requireRoom().members?.[0]?.id) ? '点赞' : '取消点赞'}：${res.material.title}（${(res.material.likes || []).length} 赞）`));
    return 0;
  }
  if (sub === 'comment') {
    const ref = args[1];
    const text = args.slice(2).join(' ').trim();
    if (!ref || !text) throw new Error('用法：materials comment <序号|ID> "评论内容"');
    const res = wb.commentMaterial(ref, text);
    if (jsonMode) return out.json({ material: res.material });
    out.push(r.s.green(`✓ 已评论：${res.material.title}`));
    return 0;
  }
  if (sub === 'delete' || sub === 'rm' || sub === 'remove') {
    const ref = args[1];
    if (!ref) throw new Error('用法：materials delete <序号|ID>');
    const res = wb.deleteMaterial(ref);
    if (jsonMode) return out.json({ stats: res.room?.stats });
    out.push(r.s.green(`✓ 已删除资料 ${ref}`));
    return 0;
  }
  throw new Error(`未知 materials 子命令「${sub}」：可用 list / show / add / verify / link / like / comment / delete`);
}

function printDebateEvents(wb, ev, r, state) {
  if (!ev || !ev.type) return;
  if (ev.type === 'round_start') {
    const d = ev.data || {};
    state.speaker = d.position || '';
    state.started = Date.now();
    state.chars = 0;
    state.toolCount = 0;
    process.stdout.write(`\n${r.s.bold(`▌第 ${d.round}/${d.total} 轮 · ${d.position || '辩手'}（${d.style || '—'}）`)}\n`);
  } else if (ev.type === 'tool_call') {
    state.toolCount++;
    process.stdout.write(`${r.s.gray(`  ⚙ ${ev.data?.name || '工具'}：${JSON.stringify(ev.data?.args || {}).slice(0, 100)}`)}\n`);
  } else if (ev.type === 'tool_result') {
    process.stdout.write(`${r.s.gray(`  ↳ ${ev.data?.name || '工具'}：${ev.data?.summary || '完成'}`)}\n`);
  } else if (ev.type === 'chunk') {
    if (ev.data?.content) {
      state.chars += ev.data.content.length;
      process.stdout.write(ev.data.content);
    }
  } else if (ev.type === 'round_end') {
    const d = ev.data || {};
    const inv = (d.invalidCitations || []).length;
    process.stdout.write(`\n${r.s.gray(`  ✓ 本轮 ${d.content?.length || 0} 字｜有效引用 ${(d.citations || []).length}｜${inv ? r.s.red(`编造/越界引用 ${d.invalidCitations.join('、')}`) : '无编造引用'}｜工具 ${(d.toolCalls || []).length} 次`)}\n`);
  }
}

async function cmdDebate(wb, { args, opts, out, r, jsonMode }) {
  const sub = args[0] || 'list';
  if (sub === 'list' || sub === 'ls') {
    const debates = wb.listDebates();
    if (jsonMode) return out.json({ debates });
    const room = wb.currentRoom();
    const out2 = [r.s.bold(r.s.cyan('\n模拟辩论记录'))];
    if (!debates.length) {
      out2.push('  （还没有模拟辩论）开赛：debate run --preset standard');
    } else {
      for (const d of debates) {
        out2.push(`  ${r.s.cyan(d.id)}｜${d.rounds} 轮/${d.historyCount} 条｜${d.status}｜${d.topic}｜${r.s.gray(d.createdAt || '')}${room && d.roomId === room.id ? r.s.green('  ← 当前房间') : ''}`);
      }
      out2.push('', r.s.gray('  debate show [ID] 查看发言；use <ID> 设为当前房间最近辩论。'));
    }
    out.push(out2);
    return 0;
  }
  if (sub === 'show' || sub === 'view') {
    const room = wb.requireRoom();
    const id = args[1] || wb.latestDebateId(room);
    if (!id) throw new Error('还没有模拟辩论：先 debate run');
    const debate = wb.loadDebate(id);
    if (jsonMode) return out.json({ debate });
    out.push(renderDebate(debate, r, { full: opts.full === true }));
    return 0;
  }
  if (sub === 'use') {
    const debate = wb.useDebate(args[1]);
    if (jsonMode) return out.json({ debateId: debate.id });
    out.push(r.s.green(`✓ 当前房间最近辩论设为 ${debate.id}`));
    return 0;
  }
  if (sub === 'run' || sub === 'start') {
    const room = wb.requireRoom();
    const timeLimit = opts.time !== undefined ? opts.time : opts['time-limit'];
    if (!(room.materials || []).length && !jsonMode) {
      out.push(r.s.yellow('! 当前房间还没有共享资料：模拟开赛时资料库为空，模型只能靠论证或联网搜索；建议先 materials add 补资料。'));
    }
    if (jsonMode) {
      const res = await wb.runDebate({ preset: opts.preset, rounds: opts.rounds, timeLimit, id: opts.id });
      return out.json({ debate: res.debate, file: res.file, elapsedSeconds: Math.round(res.elapsedMs / 1000), guide: res.guide });
    }
    out.push(`\n${r.s.bold(r.s.cyan('模拟开赛'))}  ${r.s.gray(`预设 ${opts.preset || (opts.rounds ? `${opts.rounds} 轮` : 'standard')}｜模型 ${wb.runtime.modelLabel}｜备赛资料 ${Math.min((room.materials || []).length, 20)} 条｜联网搜索 ${wb.runtime.searchConfigured ? '开' : '关'}`)}`);
    if (wb.runtime.mock) out.push(r.s.yellow('  （离线演示模式：发言为演示内容，仅用于跑通流程）'));
    out.push(r.s.gray('  辩手会先检索资料库再发言；每轮结束保存记录。Ctrl+C 可中断，已完成的轮次会保留。\n'));
    const state = { speaker: '', started: 0, chars: 0, toolCount: 0 };
    let res;
    try {
      res = await wb.runDebate({
        preset: opts.preset,
        rounds: opts.rounds,
        timeLimit,
        id: opts.id,
        onChunk: (ev) => printDebateEvents(wb, ev, r, state),
      });
    } catch (e) {
      out.push(r.s.red(`\n✗ ${e.message}`));
      return 1;
    }
    out.push(...renderDebate(res.debate, r));
    out.push('', r.s.gray(`  用时 ${(res.elapsedMs / 1000).toFixed(1)} 秒｜记录：${res.file}`));
    out.push(r.s.gray('  下一步：validate 生成培训验证报告。'));
    return 0;
  }
  throw new Error(`未知 debate 子命令「${sub}」：可用 list / run / show / use`);
}

async function cmdValidate(wb, { opts, out, r, jsonMode }) {
  const res = wb.validate({ debateId: opts.debate });
  if (jsonMode) return out.json({ report: res.report, guide: res.guide, roomId: res.room.id });
  out.push(r.s.green(`✓ 已生成验证报告 ${res.report.id}（基于模拟辩论 ${res.debate.id}：${(res.debate.history || []).length} 轮发言）`));
  out.push(...renderReview(wb.reviewData(), r, { showDelta: false }));
  return 0;
}

async function cmdReview(wb, { opts, out, r, jsonMode }) {
  if (opts.export === true) {
    const res = wb.exportReviewMarkdown();
    if (jsonMode) return out.json({ file: res.file });
    out.push(r.s.green(`✓ 复盘 Markdown 已导出：${res.file}`));
    return 0;
  }
  const rev = wb.reviewData();
  if (jsonMode) {
    return out.json({
      roomId: rev.room.id,
      latest: rev.latest,
      previousComposite: rev.previous?.metrics?.composite ?? null,
      delta: rev.delta,
      actions: rev.actions,
      suggestions: rev.suggestions,
      nextActions: rev.nextActions,
      notes: rev.notes,
      reportsCount: rev.all.length,
    });
  }
  out.push(renderReview(rev, r, { showDetails: opts.short !== true, showDelta: true, showNotes: opts.short !== true }));
  return 0;
}

async function cmdNote(wb, { args, out, r, jsonMode }) {
  const text = args.join(' ').trim();
  if (!text) throw new Error('用法：note "复盘笔记内容"');
  const list = wb.addNote(text);
  if (jsonMode) return out.json({ notes: list });
  out.push(r.s.green(`✓ 已记录复盘笔记（共 ${list.length} 条）`));
  return 0;
}

async function cmdExport(wb, { opts, out, r, jsonMode }) {
  if (opts.review === true) {
    const res = wb.exportReviewMarkdown();
    if (jsonMode) return out.json({ file: res.file });
    out.push(r.s.green(`✓ 复盘 Markdown 已导出：${res.file}`));
    return 0;
  }
  const res = wb.exportMarkdown();
  if (jsonMode) return out.json({ file: res.file, filename: res.filename, chars: res.markdown.length });
  out.push(r.s.green(`✓ 备赛文档已导出：${res.file}（${res.markdown.length} 字）`));
  return 0;
}

async function cmdStatus(wb, { out, r, jsonMode }) {
  const room = wb.currentRoom();
  if (!room) {
    if (jsonMode) return out.json({ room: null, rooms: wb.listRooms() });
    out.push(...renderRoomList(wb.listRooms(), r, null));
    out.push('', r.s.gray('  还没有当前房间：room create "辩题" 新建，或 room use <序号|ID|邀请码> 选择。'));
    return 0;
  }
  const guide = wb.prep.getGuide(room.id);
  const latestDebateId = wb.latestDebateId(room);
  let debate = null;
  try { if (latestDebateId) debate = wb.loadDebate(latestDebateId); } catch { debate = null; }
  const reports = room.validationReports || [];
  const latestReport = reports[reports.length - 1] || null;
  if (jsonMode) {
    return out.json({
      room: { id: room.id, code: room.code, topic: room.topic, side: room.side, format: room.format },
      guide: { readiness: guide.readiness, level: guide.level, dimensions: guide.dimensions, steps: guide.steps },
      latestDebate: debate ? { id: debate.id, status: debate.status, rounds: debate.history?.length || 0 } : null,
      reports: reports.length,
      latestComposite: latestReport?.metrics?.composite ?? null,
      nextActions: guide.nextActions,
    });
  }
  out.push(...renderRoom(room, r));
  out.push('', r.s.bold(r.s.cyan('进度总览')));
  out.push(`  就绪度 ${r.s.bold(`${guide.readiness}/100`)}（${guide.level}）｜已生成提纲 ${room.dossier?.arguments?.length || 0} 个论点/需求覆盖 ${room.stats?.coveredNeedCount ?? 0}/${room.stats?.needCount ?? 0}｜检索建议 ${room.stats?.searchedSuggestionCount ?? 0}/${room.stats?.suggestionCount ?? 0} 已检索`);
  out.push(`  共享资料 ${room.materials?.length || 0} 条（已核实 ${room.stats?.verifiedCount ?? 0}）｜模拟辩论 ${debate ? `${debate.id}（${debate.status}，${debate.history?.length || 0}/${debate.rounds?.length || 0} 轮）` : '未开赛'}｜验证报告 ${reports.length} 份${latestReport ? `（最新 ${latestReport.metrics?.composite} 分）` : ''}`);
  if (guide.nextActions?.length) {
    out.push('', r.s.bold('  建议下一步'));
    guide.nextActions.slice(0, 3).forEach((a, i) => out.push(`  ${i + 1}. ${a.title}`));
  }
  out.push('', r.s.gray('  完整引导：guide｜复盘：review｜交互菜单：repl'));
  return 0;
}

/* ---------------- 命令分发 ---------------- */

const COMMANDS = {
  help: cmdHelp,
  '--help': cmdHelp,
  '-h': cmdHelp,
  doctor: cmdDoctor,
  env: cmdDoctor,
  room: cmdRoom,
  guide: cmdGuide,
  outline: cmdOutline,
  suggestions: cmdSuggestions,
  evidence: cmdSuggestions,
  research: cmdResearch,
  search: cmdResearch,
  materials: cmdMaterials,
  material: cmdMaterials,
  debate: cmdDebate,
  validate: cmdValidate,
  review: cmdReview,
  note: cmdNote,
  export: cmdExport,
  status: cmdStatus,
};

/**
 * 执行一条命令（CLI / 交互菜单共用）。
 * @param {object} wb createWorkbench() 实例
 * @param {string[]} argv 命令参数（不含 node 与脚本名）
 * @param {{color?: boolean, json?: boolean}} [io]
 * @returns {Promise<number>} 退出码
 */
async function runCli(wb, argv, io = {}) {
  const { opts, positional } = parseArgs(argv);
  const jsonMode = io.json === true || opts.json === true;
  const color = io.color === undefined ? !jsonMode : io.color;
  const r = makeRenderer(color && !jsonMode);
  const out = makeOut(jsonMode);
  if (opts.room !== undefined && opts.room !== true) {
    try {
      wb.setRoomOverride(opts.room);
    } catch (e) {
      out.push(renderError(e, r));
      if (!jsonMode) out.print();
      return 1;
    }
  }
  let args = positional;
  let name = args.shift();
  if (!name) {
    if (jsonMode) {
      return cmdStatus(wb, { out, opts, r, jsonMode, args: [], positional: [] });
    }
    out.push(r.s.cyan(HELP_TEXT));
    out.print();
    return 0;
  }
  // 子命令可带连字符的别名（如 room-create）
  if (name.startsWith('--')) {
    // 仅全局选项、无命令：打印帮助
    out.push(r.s.cyan(HELP_TEXT));
    out.print();
    return 0;
  }
  // 兼容 "materials-add" 形式
  if (!COMMANDS[name] && name.includes('-')) {
    const first = name.split('-')[0];
    if (COMMANDS[first]) {
      args = [name.slice(first.length + 1), ...args];
      name = first;
    }
  }
  const cmd = COMMANDS[name];
  if (!cmd) {
    out.push(r.s.red(`✗ 未知命令「${name}」`));
    out.push(r.s.gray('  运行 help 查看全部命令。'));
    out.print();
    return 2;
  }
  try {
    if (typeof cmd === 'function') {
      const code = await cmd(wb, { wbRef: null, args, opts, out, r, jsonMode });
      if (!jsonMode) out.print();
      return code || 0;
    }
  } catch (e) {
    if (jsonMode) {
      out.json({ error: e.message || String(e) });
    } else {
      out.push(renderError(e, r));
      out.print();
    }
    return 1;
  }
  return 0;
}

module.exports = {
  runCli,
  COMMANDS,
  HELP_TEXT,
  printDebateEvents,
  makeOut,
};
