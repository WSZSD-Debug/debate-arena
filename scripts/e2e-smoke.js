/**
 * 端到端冒烟测试（无需浏览器）：针对 `npm run dev:mock` 启动的后端（默认 http://127.0.0.1:3001）。
 * 覆盖：
 *   A. 备赛模块：创建房间 → 加入 → guide → outline → evidence-suggestions → research → 共享资料 → validation → export
 *   B. 竞技场：创建辩论（带备赛资料）→ 观众加入/SSE → 主持控制 run-all → 聊天/应援/投票 → 重连快照
 *
 * 用法：
 *   终端 1：cd backend && npm.cmd run dev:mock
 *   终端 2：node scripts/e2e-smoke.js
 * 可用 BASE 环境变量覆盖后端地址（默认 http://127.0.0.1:3001）。
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3001';
const runId = Date.now().toString(36);

let passed = 0;
function ok(cond, label) {
  if (!cond) throw new Error(`断言失败：${label}`);
  passed++;
  console.log(`  ✓ ${label}`);
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) {
    throw new Error(`${options.method || 'GET'} ${path} -> HTTP ${res.status}: ${text.slice(0, 400)}`);
  }
  return json;
}

/** 极简 SSE 读取器：收集 { event, data, id }，支持等待某事件 */
function openSSE(path) {
  const controller = new AbortController();
  const events = [];
  const waiters = [];
  let closed = false;
  let error = null;
  const ready = (async () => {
    const res = await fetch(`${BASE}${path}`, { signal: controller.signal, headers: { Accept: 'text/event-stream' } });
    if (!res.ok || !res.body) throw new Error(`SSE ${path} -> HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let sep;
          while ((sep = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            let event = 'message';
            let data = '';
            let id = null;
            for (const line of block.split('\n')) {
              if (line.startsWith('event: ')) event = line.slice(7).trim();
              else if (line.startsWith('data: ')) data += line.slice(6);
              else if (line.startsWith('id: ')) id = line.slice(4).trim();
            }
            if (!data) continue;
            let parsed;
            try { parsed = JSON.parse(data); } catch { continue; }
            const item = { event, data: parsed, id };
            events.push(item);
            for (const w of [...waiters]) {
              if (w.pred(item)) {
                waiters.splice(waiters.indexOf(w), 1);
                clearTimeout(w.timer);
                w.resolve(item);
              }
            }
          }
        }
      } catch (e) {
        if (!closed && e.name !== 'AbortError') error = e;
      }
    })();
  })();
  function waitFor(pred, label = 'event', timeoutMs = 30000) {
    const existing = events.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters.findIndex(w => w.timer === timer);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error(`等待 ${label} 超时（已收到事件：${events.map(e => e.event).join(',')}）${error ? `；流错误：${error.message}` : ''}`));
      }, timeoutMs);
      waiters.push({ pred, resolve, timer });
    });
  }
  function close() {
    closed = true;
    controller.abort();
  }
  return { events, ready, waitFor, close };
}

async function main() {
  const health = await api('/api/health');
  ok(health.status === 'ok', `后端健康检查（webSearch=${health.webSearch}）`);

  const memberId = `m_smoke_${runId}`;
  const memberName = '冒烟测试辩手';
  const topic = '人工智能的发展对人类利大于弊';
  const side = 'affirmative';
  const modelConfig = { baseURL: '', model: '', apiKey: 'mock' };

  // ================= A. 备赛模块 =================
  section('A. 备赛工作台（独立模块）');
  const created = await api('/api/prep/rooms', {
    method: 'POST',
    body: { name: `冒烟队_${runId}`, topic, side, format: '华辩', debateType: 'auto', memberId, memberName },
  });
  let room = created.room;
  ok(room && room.id && room.code && room.topic === topic, '创建备赛房间（返回 id/code/topic）');
  ok(room.members.some(m => m.id === memberId && m.role === 'owner'), '创建者成为 owner 成员');

  // 第二名成员加入（共享维度）
  const member2 = `m_smoke2_${runId}`;
  const joined = await api('/api/prep/rooms/join', { method: 'POST', body: { code: room.code, memberId: member2, memberName: '队友乙' } });
  room = joined.room;
  ok(room.members.length === 2, '队友通过邀请码加入同一备赛房间');

  const guide0 = (await api(`/api/prep/rooms/${room.id}/guide`)).guide;
  ok(typeof guide0.readiness === 'number' && Array.isArray(guide0.steps) && guide0.steps.length === 8, 'guide 返回 readiness 与 8 步流程（含 clash/drill）');
  ok(Array.isArray(guide0.dimensions) && guide0.dimensions.length === 5
    && guide0.dimensions.map(x => x.key).join(',') === 'setup,framework,research,clash,drill', 'guide 返回校准后的 5 维（setup/framework/research/clash/drill）');
  ok(Array.isArray(guide0.trainingCards) && guide0.trainingCards.length === 5
    && ['一辩', '二辩', '三辩', '四辩', '自由辩'].every(r => guide0.trainingCards.some(c => c.role === r)), 'guide 返回培训技术动作卡（5 个辩位角色）');
  ok(Array.isArray(guide0.drillPlan?.rounds) && guide0.drillPlan.rounds.length >= 3 && Array.isArray(guide0.drillPlan.rules), 'guide 返回模考计划（≥3 轮 + 规则）');
  ok(Array.isArray(guide0.researchPlan) && guide0.researchPlan.length >= 4, 'guide 返回资料收集路线图（researchPlan）');
  ok(JSON.stringify(guide0.researchPlan).includes('摸') && JSON.stringify(guide0.researchPlan).includes('逻辑链'), '资料路线图按培训顺序（逻辑链/摸打结堵等）');
  ok(Array.isArray(guide0.questions) && guide0.questions.length > 0, 'guide 针对缺失项给出引导问题');

  console.log('  … 调用模型生成论点提纲（mock）');
  const outlined = await api(`/api/prep/rooms/${room.id}/outline`, { method: 'POST', body: { modelConfig, memberId } });
  room = outlined.room;
  const d = room.dossier;
  ok(d && Array.isArray(d.arguments) && d.arguments.length >= 1, `自动生成论点提纲（${d.arguments.length} 个论点）`);
  ok(d.arguments.every(a => a.id && a.title && a.mechanism), '论点包含 id/title/mechanism');
  ok(d.arguments.every(a => a.logicChain && a.logicChain.sufficiency && a.logicChain.necessity && a.logicChain.clarity), '每个论点含逻辑链三要求（充分性/必要性/清晰性）');
  ok(d.criterion && d.criterion.main && d.criterion.defense && d.criterion.opponentCriterion, '提纲含判准 main + 判准防御 + 对方判准');
  ok(d.opposingArguments && d.opposingArguments.length >= 1 && d.opposingArguments.every(o => o.counterData), '提纲含预判对方论点与数据对冲（counterData）');
  const stages = new Set((d.crossExamination || []).map(c => c.stage));
  ok(['摸', '打', '结', '堵'].every(s => stages.has(s)), `质询按摸/打/结/堵分阶段（${[...stages].join('/')}）`);
  ok(d.crossExamination.every(c => c.anchor && c.pullBack), '质询含锚点 anchor 与拉回话术 pullBack');
  ok(Array.isArray(d.redLines) && d.redLines.length >= 1 && d.redLines.every(r => r.statement && r.pushBack), '提纲含底线口供 redLines');
  ok(Array.isArray(d.concessions) && d.concessions.length >= 1 && d.concessions.every(c => c.item && c.exchangeFor), '提纲含可让步项 concessions');
  ok(Array.isArray(d.positionPlan) && ['一辩', '二辩', '三辩', '四辩'].every(p => d.positionPlan.some(x => x.position === p && x.actions?.length)), '提纲含辩位分工（一/二/三/四辩 actions）');
  ok(Array.isArray(d.mootPlan?.rounds) && d.mootPlan.rounds.length >= 3 && Array.isArray(d.mootPlan.rules), '提纲含模考计划（≥3 轮 + 规则）');
  ok(room.dossier.outlineVersion >= 1, '提纲版本号递增');

  const guideAfterOutline = (await api(`/api/prep/rooms/${room.id}/guide`)).guide;
  ok(guideAfterOutline.readiness > guide0.readiness, `提纲生成后 readiness 提升（${guide0.readiness} → ${guideAfterOutline.readiness}）`);
  ok(guideAfterOutline.dimensions.find(x => x.key === 'drill').score >= 80, '辩位分工 + 模考计划使 drill 维度达标');

  console.log('  … 调用模型生成证据检索建议（mock）');
  const suggested = await api(`/api/prep/rooms/${room.id}/evidence-suggestions`, { method: 'POST', body: { modelConfig, memberId } });
  room = suggested.room;
  const suggestions = room.dossier.evidenceSuggestions || [];
  ok(suggestions.length >= 1, `生成证据检索建议（${suggestions.length} 条）`);
  const firstSug = suggestions[0];
  ok(Array.isArray(firstSug.queries) && firstSug.queries.length >= 1 && firstSug.queries[0].query, '建议含具体检索词 queries');
  const kinds = new Set(suggestions.flatMap(s => (s.queries || []).map(q => q.kind)));
  ok(['support', 'counter', 'verify'].every(k => kinds.has(k)), `检索词按正查/反查/口径核实分类（${[...kinds].join('/')}）`);
  ok(Array.isArray(firstSug.sourcePriority) && firstSug.sourcePriority.length >= 1, '建议含来源优先级');

  console.log('  … 一键检索（mock 搜索）');
  const researched = await api(`/api/prep/rooms/${room.id}/research`, {
    method: 'POST',
    body: {
      query: firstSug.queries[0].query,
      argumentId: firstSug.argumentId,
      needId: firstSug.needId || null,
      suggestionId: firstSug.id,
      memberId,
    },
  });
  room = researched.room;
  ok(researched.searchConfigured === true, '后端搜索已配置（mock 博查）');
  ok(researched.added && researched.added.length >= 1, `一键检索新增 ${researched.added?.length || 0} 条共享资料`);
  ok(researched.added.every(m => m.source === 'search' && m.verified === true && m.url), '检索资料标记 source=search / verified / url');
  const searchedSug = room.dossier.evidenceSuggestions.find(s => s.id === firstSug.id);
  ok(searchedSug && searchedSug.status === 'searched', '检索建议状态更新为 searched');

  console.log('  … 共享资料：手动添加/去重/核实/点赞/评论/权限');
  const manual = await api(`/api/prep/rooms/${room.id}/materials`, {
    method: 'POST',
    body: {
      memberId: member2,
      material: {
        title: '国家统计局：人工智能相关产业数据（示例）',
        content: '（演示数据）用于验证共享资料的去重与核实链路。',
        url: 'https://example.com/smoke/manual',
        type: '统计数据',
        tags: ['就业', '宏观'],
        argumentId: room.dossier.arguments[0]?.id || null,
        needId: room.dossier.arguments[0]?.evidenceNeeds?.[0]?.id || null,
      },
    },
  });
  ok(manual.material && manual.material.authorName === '队友乙', '队友乙添加共享资料并记录作者');
  ok(room.members.length === 2, '成员列表含 2 人');
  const dup = await api(`/api/prep/rooms/${room.id}/materials`, {
    method: 'POST',
    body: { memberId, material: { title: '重复标题', content: '重复内容', url: 'https://example.com/smoke/manual' } },
  });
  ok(dup.duplicate === true && dup.material.id === manual.material.id, '同 URL 资料去重（返回已有项）');
  const patched = await api(`/api/prep/rooms/${room.id}/materials/${manual.material.id}`, {
    method: 'PATCH',
    body: { memberId, patch: { verified: true, credibility: 'medium', pinned: true } },
  });
  ok(patched.material.verified === true && patched.material.pinned === true, '成员可标记共享资料已核实/置顶');
  const liked = await api(`/api/prep/rooms/${room.id}/materials/${manual.material.id}/like`, { method: 'POST', body: { memberId } });
  ok(liked.material.likes.includes(memberId), '共享资料点赞');
  const commented = await api(`/api/prep/rooms/${room.id}/materials/${manual.material.id}/comments`, {
    method: 'POST',
    body: { memberId: member2, text: '这条数据口径需要注意年份。' },
  });
  ok(commented.material.comments.length === 1, '共享资料评论');
  room = commented.room;

  const guide1 = (await api(`/api/prep/rooms/${room.id}/guide`)).guide;
  ok(guide1.readiness > guide0.readiness, `备赛后 readiness 提升（${guide0.readiness} → ${guide1.readiness}）`);
  console.log(`  · guide level=${guide1.level}；stats=${JSON.stringify(room.stats || {})}`);

  // 构造一场与备赛资料对应的辩论记录，验证指标链路
  const arg0 = room.dossier.arguments[0];
  const mat = room.materials.find(m => m.url === 'https://example.com/smoke/manual') || room.materials[0];
  const debateForValidation = {
    id: `smoke_debate_${runId}`,
    topic,
    rounds: [
      { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
      { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
    ],
    history: [
      {
        round: 1,
        position: 'affirmative_1',
        speaker: '正方一辩',
        content: `${arg0.title}：${arg0.claim}。根据资料 [S1]，${mat.title} 可以支持我方论证。`,
        citations: [{ id: 'S1', title: mat.title, url: mat.url }],
        invalidCitations: [],
        toolCalls: [],
      },
      {
        round: 2,
        position: 'negative_1',
        speaker: '反方一辩',
        content: `${(room.dossier.opposingArguments[0] || {}).title || '对方论点'}，对方可能会这样进攻。`,
        citations: [],
        invalidCitations: ['S99'],
        toolCalls: [],
      },
    ],
    library: room.materials.map((m, i) => ({ id: `S${i + 1}`, title: m.title, url: m.url, origin: m.source === 'search' ? 'research' : 'prep', preview: m.content.slice(0, 40) })),
  };
  const validated = await api(`/api/prep/rooms/${room.id}/validation`, {
    method: 'POST',
    body: { memberId, debate: debateForValidation },
  });
  const report = validated.report;
  ok(report && typeof report.metrics.composite === 'number', `生成培训验证报告（composite=${report.metrics.composite}）`);
  ok(typeof report.metrics.mechanismCoverage === 'number', `报告含新增指标 mechanismCoverage（${report.metrics.mechanismCoverage}）`);
  ok(report.weights.readiness === 0.2 && report.weights.argumentCoverage === 0.05 && report.weights.mechanismCoverage === 0.05 && report.weights.opponentHitRate === 0.1, '验证权重按培训口径调整（readiness .20/机制 .05/论点 .05/攻防 .10）');
  ok(report.metrics.citationValidity === 0.5, `引用有效率口径正确（1 有效 + 1 编造 → 0.5；实际 ${report.metrics.citationValidity}）`);
  ok(report.metrics.prepCitationShare > 0, `备赛资料引用占比 > 0（${report.metrics.prepCitationShare}）`);
  ok(Array.isArray(report.breakdown?.arguments) && report.breakdown.arguments.length >= 1, '报告含论点覆盖明细');
  ok(report.breakdown.arguments.every(a => typeof a.mechanismMatched === 'boolean'), '论点明细含 mechanismMatched');
  ok(typeof report.counts.mechanismMatched === 'number', '报告 counts 含 mechanismMatched');
  ok(Array.isArray(report.breakdown?.dimensions) && report.breakdown.dimensions.some(d => d.key === 'mechanismCoverage'), '报告维度包含机制举证覆盖');
  ok(Array.isArray(report.notes) && report.notes.length >= 1, '报告含口径说明 notes');
  console.log('  · metrics=', JSON.stringify(report.metrics));

  const exported = await api(`/api/prep/rooms/${room.id}/export`);
  ok(exported.markdown && exported.markdown.includes(topic) && exported.markdown.includes('论点'), '导出 Markdown 含辩题与提纲');
  ok(exported.markdown.includes('逻辑链') && exported.markdown.includes('摸') && exported.markdown.includes('数据对冲'), '导出 Markdown 含逻辑链/摸打结堵/数据对冲');
  ok(exported.markdown.includes('底线') && exported.markdown.includes('辩位分工') && exported.markdown.includes('模考计划'), '导出 Markdown 含底线让步/辩位分工/模考计划');
  ok(typeof exported.filename === 'string' && exported.filename.endsWith('.md'), '导出文件名 .md');

  // ================= B. 竞技场实时 =================
  section('B. 竞技场实时对战与观战（SSE 房间）');
  const debateId = `smoke_debate_${runId}`;
  const rounds = [
    { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 200 },
    { position: 'negative_1', styleId: 'generic_pro', timeLimit: 200 },
  ];
  const prepMaterials = room.materials.slice(0, 10).map(m => ({
    title: m.title,
    content: `${m.content}${m.url ? `\n来源：${m.url}` : ''}`,
    url: m.url || undefined,
    origin: 'prep',
  }));
  const createdDebate = await api('/api/debate/create', {
    method: 'POST',
    body: { id: debateId, topic, rounds, materials: prepMaterials, modelConfig, allowWebSearch: true },
  });
  ok(createdDebate.success === true && createdDebate.room?.code && createdDebate.room?.hostToken, '创建辩论并返回房间码/hostToken');
  ok(!JSON.stringify(createdDebate).includes('"apiKey"'), '创建响应不泄露 apiKey');
  const { code, hostToken } = createdDebate.room;

  const spectator = await api('/api/rooms/join', { method: 'POST', body: { code, name: '观众甲' } });
  ok(spectator.session?.viewerId && spectator.session.roomId === debateId, '观众通过房间码加入');
  ok(typeof spectator.snapshot?.viewerCount === 'number' && Array.isArray(spectator.snapshot?.chat) && spectator.snapshot?.room?.id === debateId, 'join 返回快照（含房间/聊天/在线人数字段）');

  const hostStream = openSSE(`/api/rooms/${debateId}/stream?viewerId=host_smoke&name=${encodeURIComponent('主持人')}`);
  const guestStream = openSSE(`/api/rooms/${debateId}/stream?viewerId=${spectator.session.viewerId}&name=${encodeURIComponent('观众甲')}`);
  const hostSnap = await hostStream.waitFor(e => e.event === 'snapshot', '主持人 snapshot');
  const guestSnap = await guestStream.waitFor(e => e.event === 'snapshot', '观众 snapshot');
  ok(hostSnap.data.room?.id === debateId && guestSnap.data.room?.topic === topic, '主持人/观众均收到 snapshot');
  ok(guestSnap.data.viewerCount >= 2, `在线人数统计（主持人+观众，共 ${guestSnap.data.viewerCount} 人）`);

  // 控制鉴权
  let badControl = false;
  try {
    await api(`/api/rooms/${debateId}/control`, { method: 'POST', body: { action: 'next', hostToken: 'bad-token' } });
  } catch (e) { badControl = /HTTP 403/.test(e.message); }
  ok(badControl, '错误 hostToken 控制被拒绝（403）');

  // 聊天/应援/投票
  await api(`/api/rooms/${debateId}/chat`, { method: 'POST', body: { viewerId: spectator.session.viewerId, name: '观众甲', text: '正方加油！' } });
  const chatEvt = await guestStream.waitFor(e => e.event === 'chat', 'chat 广播');
  ok(chatEvt.data.text === '正方加油！' && chatEvt.data.name === '观众甲', '聊天广播到观众');
  await api(`/api/rooms/${debateId}/reaction`, { method: 'POST', body: { viewerId: spectator.session.viewerId, type: 'affirmative' } });
  const reactEvt = await guestStream.waitFor(e => e.event === 'reaction', 'reaction 广播');
  ok(reactEvt.data.reactions.affirmative >= 1, '应援计数广播');
  await api(`/api/rooms/${debateId}/vote`, { method: 'POST', body: { viewerId: spectator.session.viewerId, choice: 'affirmative' } });
  const pollEvt = await guestStream.waitFor(e => e.event === 'poll', 'poll 广播');
  ok(pollEvt.data.total === 1 && pollEvt.data.affirmative === 1, '投票广播（1 票支持正方）');
  await api(`/api/rooms/${debateId}/vote`, { method: 'POST', body: { viewerId: spectator.session.viewerId, choice: 'negative' } });
  const pollEvt2 = await guestStream.waitFor(e => e.event === 'poll' && e.data.negative === 1, '改票后的 poll 广播');
  ok(pollEvt2.data.affirmative === 0 && pollEvt2.data.negative === 1, '同一观众改票生效');

  // 主持控制：后台跑完两轮，观众端实时收到事件
  console.log('  … 主持触发 run-all，等待两轮发言与工具调用广播');
  const started = await api(`/api/rooms/${debateId}/control`, { method: 'POST', body: { action: 'run-all', hostToken } });
  ok(started.started === true, '主持控制 run-all 已启动（202）');
  const roundEnds = [];
  for (let i = 0; i < 2; i++) {
    const end = await guestStream.waitFor(e => e.event === 'round_end' && e.data.round === i + 1, `round_end ${i + 1}`, 60000);
    roundEnds.push(end.data);
  }
  ok(roundEnds[0].speaker === '正方一辩' && roundEnds[1].speaker === '反方一辩', '两轮发言按辩位完成并广播');
  ok(roundEnds.every(r => Array.isArray(r.citations) && Array.isArray(r.invalidCitations)), 'round_end 含引用校验结果');
  const toolCalls = guestStream.events.filter(e => e.event === 'tool_call');
  ok(toolCalls.length >= 1, `观众端收到 Agent 工具调用过程（${toolCalls.length} 次）`);
  const chunks = guestStream.events.filter(e => e.event === 'chunk');
  ok(chunks.length >= 2, `观众端收到流式文字片段（${chunks.length} 段）`);
  await guestStream.waitFor(e => e.event === 'done', 'done', 20000).catch(() => null);

  // 结束后快照 + 重连
  const stateAfter = await api(`/api/rooms/${debateId}`);
  ok(stateAfter.snapshot.debate.history.length === 2, '结束后房间快照含 2 条历史发言');
  ok(stateAfter.snapshot.debate.status === 'finished', '辩论状态为 finished');
  ok(!JSON.stringify(stateAfter).includes(hostToken), '公共快照不含 hostToken');

  // 闭环：把这场真实跑完的竞技赛交给备赛模块生成验证报告（备赛资料 → 实战引用 → 报告）
  const liveReport = (await api(`/api/prep/rooms/${room.id}/validation`, {
    method: 'POST',
    body: { memberId, debate: stateAfter.snapshot.debate },
  })).report;
  ok(liveReport.counts.validCitations >= 1, `实战发言产生有效引用（${liveReport.counts.validCitations} 条）`);
  ok(liveReport.metrics.prepCitationShare > 0, `实战有效引用可追溯到备赛资料（prepCitationShare=${liveReport.metrics.prepCitationShare}）`);
  ok(liveReport.metrics.citationValidity > 0 && liveReport.metrics.citationValidity < 1, `引用有效率反映 mock 的故意编造引用（${liveReport.metrics.citationValidity}）`);
  console.log(`  · 实战验证报告：composite=${liveReport.metrics.composite}，备赛引用占比=${liveReport.metrics.prepCitationShare}`);
  const lateStream = openSSE(`/api/rooms/${debateId}/stream?viewerId=late_smoke&name=${encodeURIComponent('迟到观众')}`);
  const lateSnap = await lateStream.waitFor(e => e.event === 'snapshot', '迟到观众 snapshot');
  ok(lateSnap.data.debate.history.length === 2 && lateSnap.data.live === null, '迟到/重连观众通过 snapshot 恢复完整历史');
  lateStream.close();

  // 重复控制应 409
  let conflict = false;
  try {
    await api(`/api/rooms/${debateId}/control`, { method: 'POST', body: { action: 'next', hostToken } });
  } catch (e) { conflict = /HTTP 409/.test(e.message); }
  ok(conflict, '已结束房间再次控制被拒绝（409）');

  // 旧接口兼容（新开一场，走 /api/debate/:id/next-round SSE，同时房间能收到广播）
  const oldId = `smoke_old_${runId}`;
  await api('/api/debate/create', {
    method: 'POST',
    body: { id: oldId, topic, rounds: [rounds[0]], materials: prepMaterials, modelConfig, allowWebSearch: false },
  });
  const oldWatch = openSSE(`/api/rooms/${oldId}/stream?viewerId=old_watch&name=${encodeURIComponent('旧接口观众')}`);
  await oldWatch.waitFor(e => e.event === 'snapshot', '旧接口场景 snapshot');
  const oldBody = await fetch(`${BASE}/api/debate/${oldId}/next-round`, { method: 'POST' }).then(r => r.text());
  ok(/event: round_end/.test(oldBody) && /event: done/.test(oldBody), '旧 next-round SSE 响应保持兼容');
  await oldWatch.waitFor(e => e.event === 'round_end', '旧接口广播 round_end', 30000);
  ok(true, '旧接口执行时房间观众也收到 round_end');
  oldWatch.close();

  hostStream.close();
  guestStream.close();

  console.log(`\n全部通过：${passed} 项断言 ✅`);
  console.log(`房间码：${code}；备赛房间：${room.id}（${room.code}）`);
}

main().catch(err => {
  console.error('\n❌ 冒烟测试失败：', err.message);
  console.error(err.stack);
  process.exit(1);
});
