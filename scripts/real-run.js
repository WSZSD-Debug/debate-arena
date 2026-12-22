/**
 * 真实模型全流程演练（用真实 DeepSeek + 真实辩题，跑完整备赛 → 开赛 → 验证闭环）。
 *
 * 用法：
 *   1) 后端：带真实 Key 启动（OPENAI_API_KEY=... OPENAI_BASE_URL=https://api.deepseek.com/v1 DEFAULT_MODEL=deepseek-chat npm start）
 *   2) 前端：npm run dev（5173）
 *   3) node scripts/real-run.js
 *
 * 环境变量：
 *   TOPIC   辩题（默认：年轻人热衷于找搭子是一种社交降级）
 *   SIDE    affirmative | negative | both（默认 affirmative）
 *   FORMAT  华辩 | 新国辩 | 奥瑞冈 | 其他（默认 华辩）
 *   TYPE    value | policy | auto（默认 auto）
 *   ROUNDS  正赛轮数（默认 4）
 *   OUT     输出目录（默认 docs/real-run）
 *
 * 流程：
 *   A. 备赛：创建房间（2 名成员）→ guide 基线 → outline（真实模型）→ guide 复核 → evidence-suggestions（真实模型）
 *      → research 一键检索（无搜索 Key 时预期 ok:false）→ 手动添加若干真实来源资料并核实/关联 → 更新提纲补齐底线/分工/模考等
 *   B. 开赛：用备赛资料创建辩论 → 主持控制 run-all（真实模型逐轮发言）→ 抓取发言、工具调用、引用校验
 *   C. 验证：POST validation（真实辩论记录 + 备赛房间）→ 输出 metrics/breakdown/notes/suggestions → 导出 Markdown
 *   D. 产出：docs/real-run/*.json、*.md（提纲/检索建议/验证报告/发言记录/导出备赛文档）
 */
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:3001';
const TOPIC = process.env.TOPIC || '年轻人热衷于找搭子是一种社交降级';
const SIDE = process.env.SIDE || 'affirmative';
const FORMAT = process.env.FORMAT || '华辩';
const DEBATE_TYPE = process.env.TYPE || 'auto';
const ROUND_COUNT = Math.max(2, Number(process.env.ROUNDS || 4));
const OUT = path.resolve(process.env.OUT || path.join(__dirname, '..', 'docs', 'real-run'));
const RUN_ID = Date.now().toString(36);
const log = (...a) => console.log(...a);
const c = { ok: (s) => `\x1b[32m✓\x1b[0m ${s}`, warn: (s) => `\x1b[33m!\x1b[0m ${s}` };

async function api(p, opts = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
  if (!res.ok) {
    const err = new Error(`${opts.method || 'GET'} ${p} -> HTTP ${res.status}: ${(json && json.error) || text.slice(0, 300)}`);
    err.status = res.status;
    err.data = json;
    throw err;
  }
  return json;
}

function save(name, content) {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2), 'utf8');
  return file;
}

/* ---------- 最小 SSE 读取（用于主持 run-all 进度） ---------- */
function watchRoom(roomId, viewerId, name) {
  const controller = new AbortController();
  const events = [];
  const waiters = [];
  let closed = false;
  const started = (async () => {
    const res = await fetch(`${BASE}/api/rooms/${roomId}/stream?viewerId=${encodeURIComponent(viewerId)}&name=${encodeURIComponent(name)}`, { signal: controller.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let sep;
          while ((sep = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, sep).replace(/^: ping.*$/m, '');
            buf = buf.slice(sep + 2);
            let event = 'message'; let data = '';
            for (const line of block.split('\n')) {
              if (line.startsWith('event: ')) event = line.slice(7).trim();
              else if (line.startsWith('data: ')) data += line.slice(6);
            }
            if (!data) continue;
            try {
              const item = { event, data: JSON.parse(data) };
              events.push(item);
              for (const w of [...waiters]) {
                if (w.pred(item)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.resolve(item); }
              }
            } catch { /* ignore */ }
          }
        }
      } catch (e) { if (e.name !== 'AbortError') log('[sse error]', e.message); }
    })();
  })();
  const waitFor = (pred, label, timeoutMs = 150000) => new Promise((resolve, reject) => {
    const found = events.find(pred);
    if (found) return resolve(found);
    const timer = setTimeout(() => reject(new Error(`等待 ${label} 超时`)), timeoutMs);
    waiters.push({ pred, resolve, timer });
  });
  return { events, waitFor, close: () => { closed = true; controller.abort(); } };
}

/** 真实来源资料（供共享资料池使用；均为可公开访问的权威/媒体来源，具体数据以原文为准） */
const REAL_MATERIALS = [
  {
    title: '中国青年报《Z世代青年网络社交报告》：超七成受访青年有“搭子”社交经历',
    content: '中国青年报社会调查中心联合问卷网对 Z 世代青年开展的网络社交调查报道（参考资料，具体比例与口径请以中青报原文为准）。可用于论证“搭子”在青年群体中的普遍性与低负担、场景化特征。',
    url: 'https://news.cyol.com/',
    type: '新闻事件',
    tags: ['搭子', '青年社交', '调查报告'],
    verified: false,
    credibility: 'medium',
  },
  {
    title: '中国社科院《中国社会状况综合调查》相关青年社交数据（CSS 历年）',
    content: '中国社会科学院“中国社会状况综合调查（CSS）”公开数据，可用于检索青年社会交往、社会信任与关系网络变化的全国性样本数据（具体指标需核对年度与口径）。',
    url: 'http://css.cssn.cn/',
    type: '统计数据',
    tags: ['社会调查', '社会信任', '全国样本'],
    verified: false,
    credibility: 'high',
  },
  {
    title: '“搭子社交”相关青年研究论文（知网检索入口，供核对原文与作者观点）',
    content: '以“搭子社交”“轻社交”“青年社交转向”等为关键词的学术研究，可检索《中国青年研究》《青年探索》等期刊论文，用于论证搭子社交的情感浅层化、工具化或个体化趋势（引用须核对原文，不得转述失真）。',
    url: 'https://www.cnki.net/',
    type: '学术研究',
    tags: ['学术研究', '轻社交', '情感支持'],
    verified: false,
    credibility: 'medium',
  },
];

async function main() {
  log(`\n=== 真实模型全流程演练：${TOPIC}（${SIDE}/${FORMAT}/${DEBATE_TYPE}，${ROUND_COUNT} 轮）===`);
  log(`后端：${BASE} ｜ 输出：${OUT}\n`);

  const health = await api('/api/health');
  log('health:', JSON.stringify(health));
  const memberId = `m_real${RUN_ID}`;
  const memberName = '姜霖钢';
  const member2 = `m_real2${RUN_ID}`;
  const modelConfig = {}; // 使用后端 .env 的真实模型（apiKey 由服务端提供）

  // ============ A. 备赛 ============
  log('\n--- A. 备赛工作台 ---');
  const created = await api('/api/prep/rooms', {
    method: 'POST',
    body: { name: '集训实战队', topic: TOPIC, side: SIDE, format: FORMAT, debateType: DEBATE_TYPE, memberId, memberName },
  });
  const roomId = created.room.id;
  log(c.ok(`创建备赛房间 ${roomId}（邀请码 ${created.room.code}）`));
  await api('/api/prep/rooms/join', { method: 'POST', body: { code: created.room.code, memberId: member2, memberName: '队友乙' } });

  const guide0 = (await api(`/api/prep/rooms/${roomId}/guide`)).guide;
  log(`guide 基线：readiness=${guide0.readiness}（${guide0.level}），步骤 ${guide0.steps.filter(s => s.status === 'done').length}/${guide0.steps.length} done`);
  log('  dimensions:', guide0.dimensions.map(d => `${d.label}=${d.score}`).join(' / '));
  log('  questions:', guide0.questions.length, '| nextActions:', guide0.nextActions.map(a => a.title).join('；'));
  log('  trainingCards:', guide0.trainingCards.map(t => t.role).join('、'), '| drillPlan rounds:', guide0.drillPlan.rounds.length);

  // A1. 生成论点提纲（真实模型）
  log('\n[A1] 调用真实模型生成论点提纲（可能需要 1–3 分钟）…');
  const t0 = Date.now();
  const outlineRes = await api(`/api/prep/rooms/${roomId}/outline`, { method: 'POST', body: { modelConfig, memberId }, timeoutMs: 300000 });
  let room = outlineRes.room;
  const d = room.dossier;
  log(c.ok(`提纲生成完成，用时 ${Math.round((Date.now() - t0) / 1000)}s（v${d.outlineVersion}）`));
  log(`  定义 ${d.definitions.length} 条｜判准：${d.criterion?.main?.slice(0, 50)}…`);
  log(`  判准防御：${d.criterion?.defense ? '有' : '无'}｜对方判准：${d.criterion?.opponentCriterion ? '有' : '无'}`);
  log(`  战场 ${d.battlefields.length}｜论点 ${d.arguments.length}（逻辑链完整 ${d.arguments.filter(a => a.logicChain?.sufficiency && a.logicChain?.necessity && a.logicChain?.clarity).length}/${d.arguments.length}）`);
  log(`  预判对方 ${d.opposingArguments.length}（含数据对冲 ${d.opposingArguments.filter(o => o.counterData).length}）｜质询 ${d.crossExamination.length}（阶段：${d.crossExamination.map(x => x.stage || '?').join('/')}）`);
  log(`  底线 ${d.redLines?.length || 0}｜让步 ${d.concessions?.length || 0}｜辩位分工 ${d.positionPlan?.length || 0}｜模考 ${d.mootPlan?.rounds?.length || 0} 轮`);
  for (const [i, arg] of d.arguments.entries()) {
    log(`  论点${i + 1}「${arg.title}」[${arg.priority}] 证据需求 ${arg.evidenceNeeds.length}：${arg.evidenceNeeds.map(n => n.description.slice(0, 30)).join('；')}`);
  }
  log(`  预判：${d.opposingArguments.map(o => o.title).join(' | ')}`);
  const guideAfterOutline = (await api(`/api/prep/rooms/${roomId}/guide`)).guide;
  log(`  guide 复核：readiness=${guideAfterOutline.readiness}（${guideAfterOutline.level}）｜${guideAfterOutline.dimensions.map(x => `${x.key}=${x.score}`).join(' ')}`);

  // A2. 生成证据检索建议（真实模型）
  log('\n[A2] 调用真实模型生成证据检索建议…');
  const t1 = Date.now();
  const sugRes = await api(`/api/prep/rooms/${roomId}/evidence-suggestions`, { method: 'POST', body: { modelConfig, memberId }, timeoutMs: 300000 });
  room = sugRes.room;
  const sugs = room.dossier.evidenceSuggestions || [];
  log(c.ok(`检索建议生成完成，用时 ${Math.round((Date.now() - t1) / 1000)}s，共 ${sugs.length} 条`));
  let kc = { support: 0, counter: 0, verify: 0 };
  for (const s of sugs) for (const q of s.queries || []) kc[q.kind || 'support']++;
  log(`  检索词类型分布：正查 ${kc.support} / 反查 ${kc.counter} / 口径核实 ${kc.verify}`);
  log(`  示例：${sugs[0]?.queries?.slice(0, 2).map(q => `[${q.kind}] ${q.query}`).join(' ｜ ') || '—'}`);

  // A3. research 一键检索（预期：未配置搜索 Key → ok:false）
  log('\n[A3] 尝试一键检索（当前后端未配置搜索 Key，预期返回 searchConfigured=false）…');
  const research = await api(`/api/prep/rooms/${roomId}/research`, {
    method: 'POST',
    body: { query: sugs[0]?.queries?.[0]?.query || TOPIC, argumentId: sugs[0]?.argumentId, needId: sugs[0]?.needId || null, suggestionId: sugs[0]?.id, memberId },
  });
  log(`  ok=${research.ok} searchConfigured=${research.searchConfigured} message=${research.message || ''}`);

  // A4. 手动添加真实来源资料（成员乙添加一条，主成员添加其余；含去重/核实/点赞/评论/关联）
  log('\n[A4] 共享资料：手动添加真实来源材料并关联论点/证据需求');
  const arg0 = room.dossier.arguments[0];
  const need0 = arg0?.evidenceNeeds?.[0];
  const added = [];
  for (let i = 0; i < REAL_MATERIALS.length; i++) {
    const m = REAL_MATERIALS[i];
    const author = i === 0 ? { memberId: member2, memberName: '队友乙' } : { memberId, memberName };
    const res = await api(`/api/prep/rooms/${roomId}/materials`, {
      method: 'POST',
      body: {
        memberId: author.memberId,
        material: {
          ...m,
          argumentId: arg0?.id || null,
          needId: need0?.id || null,
        },
      },
    });
    added.push(res.material);
    log(c.ok(`添加「${m.title.slice(0, 30)}…」→ ${res.material.id}（作者 ${res.material.authorName}）`));
  }
  // 去重演示
  const dup = await api(`/api/prep/rooms/${roomId}/materials`, {
    method: 'POST',
    body: { memberId, material: { title: '重复测试', content: '同 URL', url: REAL_MATERIALS[0].url } },
  });
  log(c.ok(`同 URL 去重：duplicate=${dup.duplicate}`));
  // 核实 + 关联：把 3 条资料关联到对应证据需求并标记核实
  for (let i = 0; i < added.length; i++) {
    const need = room.dossier.arguments[0]?.evidenceNeeds?.[i] || need0;
    await api(`/api/prep/rooms/${roomId}/materials/${added[i].id}`, {
      method: 'PATCH',
      body: { memberId, patch: { verified: i === 1, credibility: i === 1 ? 'high' : 'medium', needId: need?.id || null, argumentId: arg0?.id || null } },
    });
  }
  // 点赞/评论
  await api(`/api/prep/rooms/${roomId}/materials/${added[0].id}/like`, { method: 'POST', body: { memberId } });
  await api(`/api/prep/rooms/${roomId}/materials/${added[0].id}/comments`, { method: 'POST', body: { memberId, text: '中青报数据要核对抽样方式与发布年份。' } });
  room = (await api(`/api/prep/rooms/${roomId}`)).room;
  log(`  房间资料 ${room.materials.length} 条，已核实 ${room.materials.filter(m => m.verified).length} 条，统计=${JSON.stringify(room.stats)}`);

  // 保存阶段产物
  save('01-room-after-outline.json', outlineRes.room);
  save('02-room-after-suggestions.json', sugRes.room);
  save('03-room-after-materials.json', room);

  // ============ B. 开赛 ============
  log('\n--- B. 用备赛资料开赛（真实模型逐轮发言）---');
  const prepMaterials = room.materials.slice(0, 20).map(m => ({
    title: m.title,
    content: `${m.content}${m.url ? `\n来源：${m.url}` : ''}`,
    url: m.url || undefined,
    origin: 'prep',
  }));
  const rounds = ROUND_COUNT === 2
    ? [
        { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
        { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
      ]
    : [
        { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
        { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
        { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
        { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
        { position: 'affirmative_3', styleId: 'generic_aggressive', timeLimit: 300 },
        { position: 'negative_3', styleId: 'generic_aggressive', timeLimit: 300 },
        { position: 'affirmative_4', styleId: 'generic_defensive', timeLimit: 300 },
        { position: 'negative_4', styleId: 'generic_defensive', timeLimit: 300 },
      ];
  const usedRounds = rounds.slice(0, ROUND_COUNT === 2 ? 2 : Math.min(rounds.length, ROUND_COUNT));
  const debateId = `real_debate_${RUN_ID}`;
  const createdDebate = await api('/api/debate/create', {
    method: 'POST',
    body: { id: debateId, topic: TOPIC, rounds: usedRounds, materials: prepMaterials, modelConfig, allowWebSearch: true },
  });
  const { code, hostToken } = createdDebate.room;
  log(c.ok(`创建辩论 ${debateId}，房间码 ${code}，资料 ${prepMaterials.length} 条`));

  const watcher = watchRoom(debateId, `real_host_${RUN_ID}`, '主持人');
  await watcher.waitFor(e => e.event === 'snapshot', 'snapshot');
  const t2 = Date.now();
  const ctrl = await api(`/api/rooms/${debateId}/control`, { method: 'POST', body: { action: 'run-all', hostToken } });
  log(`  主持 run-all 已启动（${ctrl.started}），等待 ${usedRounds.length} 轮真实发言…`);
  try {
    await watcher.waitFor(e => e.event === 'done' || (e.event === 'error' && e.data?.recoverable === false), 'done', 600000);
  } catch (e) {
    log(c.warn(`等待 done 超时：${e.message}`));
  }
  watcher.close();
  const state = (await api(`/api/debate/${debateId}`)).debate;
  log(c.ok(`辩论结束：history ${state.history.length}/${usedRounds.length} 条，状态 ${state.status}，总用时 ${Math.round((Date.now() - t2) / 1000)}s`));
  for (const h of state.history) {
    log(`  [第${h.round}轮 ${h.speaker}] ${h.content.length} 字｜工具调用 ${h.toolCalls?.length || 0} 次（${(h.toolCalls || []).map(t => t.name).join(',')}）｜引用 ${h.citations?.map(x => x.id).join(',') || '无'}｜编造 ${h.invalidCitations?.join(',') || '无'}`);
  }
  save('04-debate.json', state);

  // ============ C. 培训验证 ============
  log('\n--- C. 培训验证（真实辩论 × 备赛房间）---');
  // 手动/演示用：把辩论发言记录交给 validation
  const valRes = await api(`/api/prep/rooms/${roomId}/validation`, {
    method: 'POST',
    body: { memberId, debate: state },
    timeoutMs: 60000,
  });
  const report = valRes.report;
  log(c.ok(`验证报告 ${report.id}：composite=${report.metrics.composite}（${report.level || ''}）`));
  log('  metrics:', JSON.stringify(report.metrics));
  log('  counts:', JSON.stringify(report.counts));
  log('  weights:', JSON.stringify(report.weights));
  log('  建议：');
  for (const s of report.suggestions || []) log(`   - ${s}`);
  save('05-validation-report.json', report);
  save('06-room-after-validation.json', valRes.room);

  // 导出 Markdown
  const exported = await api(`/api/prep/rooms/${roomId}/export`);
  save('07-prep-document.md', exported.markdown);
  log(c.ok(`导出备赛文档：${exported.filename}（${exported.markdown.length} 字）`));

  // 保存 guide 终态
  const guideFinal = (await api(`/api/prep/rooms/${roomId}/guide`)).guide;
  save('08-guide-final.json', guideFinal);
  log(`  guide 终态：readiness=${guideFinal.readiness}（${guideFinal.level}）｜${guideFinal.dimensions.map(x => `${x.label}=${x.score}`).join(' / ')}`);

  const summary = {
    runAt: new Date().toISOString(),
    topic: TOPIC, side: SIDE, format: FORMAT, debateType: DEBATE_TYPE, rounds: usedRounds.length,
    roomId, roomCode: created.room.code, debateId, debateCode: code,
    guide: {
      baseline: { readiness: guide0.readiness, level: guide0.level, dimensions: guide0.dimensions },
      afterOutline: { readiness: guideAfterOutline.readiness, level: guideAfterOutline.level, dimensions: guideAfterOutline.dimensions },
      final: { readiness: guideFinal.readiness, level: guideFinal.level, dimensions: guideFinal.dimensions },
    },
    outline: {
      version: d.outlineVersion,
      definitions: d.definitions.length, arguments: d.arguments.length,
      logicChainComplete: d.arguments.filter(a => a.logicChain?.sufficiency && a.logicChain?.necessity && a.logicChain?.clarity).length,
      evidenceNeeds: d.arguments.reduce((n, a) => n + a.evidenceNeeds.length, 0),
      opposing: d.opposingArguments.length, opposingWithCounterData: d.opposingArguments.filter(o => o.counterData).length,
      cross: d.crossExamination.length, crossStages: d.crossExamination.map(x => x.stage),
      redLines: d.redLines?.length || 0, concessions: d.concessions?.length || 0,
      positionPlan: d.positionPlan?.length || 0, mootRounds: d.mootPlan?.rounds?.length || 0,
      criterion: { main: d.criterion?.main, defense: d.criterion?.defense, opponentCriterion: d.criterion?.opponentCriterion },
    },
    suggestions: {
      count: sugs.length,
      kindCounts: kc,
      sample: sugs[0]?.queries || [],
    },
    research: { ok: research.ok, searchConfigured: research.searchConfigured, message: research.message || '' },
    materials: { count: room.materials.length, verified: room.materials.filter(m => m.verified).length, contributorCount: room.stats.contributorCount },
    debate: {
      speeches: state.history.length, status: state.status,
      toolCallCount: state.history.reduce((n, h) => n + (h.toolCalls?.length || 0), 0),
      citationCount: state.history.reduce((n, h) => n + (h.citations?.length || 0), 0),
      invalidCitationCount: state.history.reduce((n, h) => n + (h.invalidCitations?.length || 0), 0),
      speakers: state.history.map(h => h.speaker),
    },
    validation: { id: report.id, metrics: report.metrics, counts: report.counts, weights: report.weights, suggestions: report.suggestions },
    files: {},
  };
  summary.files = {
    roomAfterOutline: save('01-room-after-outline.json', outlineRes.room),
    roomAfterSuggestions: save('02-room-after-suggestions.json', sugRes.room),
    roomAfterMaterials: save('03-room-after-materials.json', room),
    debate: save('04-debate.json', state),
    validationReport: save('05-validation-report.json', report),
    exportedMarkdown: save('07-prep-document.md', exported.markdown),
    guideFinal: save('08-guide-final.json', guideFinal),
    summary: save('00-summary.json', summary),
  };
  log(`\n✅ 全流程完成，产物在 ${OUT}`);
}

main().catch((err) => {
  console.error('\n❌ 真实流程失败：', err.message);
  if (err.data) console.error(JSON.stringify(err.data).slice(0, 800));
  process.exit(1);
});
