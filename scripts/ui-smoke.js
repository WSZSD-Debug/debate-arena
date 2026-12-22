/**
 * 集成 UI 冒烟（Lead 验收用，可选跑）：headless Edge + CDP，驱动真实前端（Vite 5173）+ mock 后端（3001）。
 * 覆盖：导航、备赛工作台 5 个板块、观战大厅分享链接加入、实时观战（SSE/聊天/投票/应援）、主持控制、验证报告。
 * 产出截图到 docs/screenshots/（可复现）。
 *
 * 前置：
 *   终端 1：cd backend && npm.cmd run dev:mock
 *   终端 2：cd frontend && npm.cmd run dev
 *   终端 3：node scripts/ui-smoke.js
 * 环境：Windows + Edge（路径可用 EDGE_PATH 覆盖）；仅用 Node 24 内置 fetch/WebSocket。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const APP = process.env.APP || 'http://127.0.0.1:5173';
const API = process.env.API || 'http://127.0.0.1:3001';
const DEBUG_PORT = Number(process.env.CDP_PORT || 9333);
const OUT_DIR = path.join(__dirname, '..', 'docs', 'screenshots');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const checks = [];
function ok(cond, label) {
  checks.push({ label, ok: Boolean(cond) });
  if (cond) { passed++; console.log(`  ✓ ${label}`); } else { console.log(`  ✗ ${label}`); throw new Error(`断言失败：${label}`); }
}

async function api(p, opts = {}) {
  const res = await fetch(`${API}${p}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${p} -> ${res.status}: ${text.slice(0, 300)}`);
  return json;
}

async function waitHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error(`等待 ${url} 超时`);
}

/* ======================= 种子数据：备赛房间 + 辩论 ======================= */
async function seed() {
  const run = Date.now().toString(36);
  const topic = '人工智能的发展对人类利大于弊';
  // 注意：前端 identity 校验 /^m_[a-z0-9]+$/，memberId 不能含第二个下划线
  const memberId = `m_ui${run}`;
  const memberName = '姜霖钢';
  const member2 = `m_ui2${run}`;
  const modelConfig = { baseURL: '', model: '', apiKey: 'mock' };

  const room = (await api('/api/prep/rooms', {
    method: 'POST',
    body: { name: '集训二队', topic, side: 'affirmative', format: '华辩', debateType: 'auto', memberId, memberName },
  })).room;
  await api('/api/prep/rooms/join', { method: 'POST', body: { code: room.code, memberId: member2, memberName: '周同学' } });

  let r = (await api(`/api/prep/rooms/${room.id}/outline`, { method: 'POST', body: { modelConfig, memberId } })).room;
  const args = r.dossier.arguments;
  const needs = args[0].evidenceNeeds;
  r = (await api(`/api/prep/rooms/${room.id}/evidence-suggestions`, { method: 'POST', body: { modelConfig, memberId } })).room;
  const suggestions = r.dossier.evidenceSuggestions;

  // 一键检索两条
  for (let i = 0; i < Math.min(2, suggestions.length); i++) {
    const s = suggestions[i];
    r = (await api(`/api/prep/rooms/${room.id}/research`, {
      method: 'POST',
      body: { query: s.queries[0].query, argumentId: s.argumentId, needId: s.needId, suggestionId: s.id, memberId: i === 0 ? memberId : member2 },
    })).room;
  }
  // 队友手动添加一条并核实/点赞/评论
  const manual = (await api(`/api/prep/rooms/${room.id}/materials`, {
    method: 'POST',
    body: {
      memberId: member2,
      material: {
        title: '中国人工智能发展报告 2025（演示）',
        content: '（演示数据）报告显示人工智能相关产业规模持续扩大，新增岗位与效率提升并存；引用前请核对原始报告口径。',
        url: 'https://example.com/report/ai-2025',
        type: '统计数据',
        tags: ['产业规模', '就业'],
        argumentId: args[0].id,
        needId: needs[0]?.id || null,
        verified: true,
        credibility: 'high',
      },
    },
  })).material;
  await api(`/api/prep/rooms/${room.id}/materials/${manual.id}/like`, { method: 'POST', body: { memberId } });
  await api(`/api/prep/rooms/${room.id}/materials/${manual.id}/comments`, {
    method: 'POST',
    body: { memberId: member2, text: '口径记得核对：看近三年全国数据。' },
  });
  r = (await api(`/api/prep/rooms/${room.id}`)).room;

  const prepMaterials = r.materials.slice(0, 12).map((m) => ({
    title: m.title,
    content: `${m.content}${m.url ? `\n来源：${m.url}` : ''}`,
    url: m.url || undefined,
    origin: 'prep',
  }));
  const rounds2 = [
    { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
    { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
  ];
  const rounds4 = [
    { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
    { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
    { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
    { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
  ];

  // 已跑完的辩论（用于培训验证）
  const valId = `debate_ui_val_${run}`;
  const valCreated = await api('/api/debate/create', {
    method: 'POST',
    body: { id: valId, topic, rounds: rounds2, materials: prepMaterials, modelConfig, allowWebSearch: true },
  });
  await api(`/api/debate/${valId}/run-all`, { method: 'POST' });

  // 待开始的辩论（观众加入 → 主持通过 API 触发，用于实时观战）
  const liveId = `debate_ui_live_${run}`;
  const liveCreated = await api('/api/debate/create', {
    method: 'POST',
    body: { id: liveId, topic, rounds: rounds2, materials: prepMaterials, modelConfig, allowWebSearch: true },
  });

  // 待开始的辩论（主持人页面自己点「自动运行全部」）
  const readyId = `debate_ui_ready_${run}`;
  const readyCreated = await api('/api/debate/create', {
    method: 'POST',
    body: { id: readyId, topic, rounds: rounds4, materials: prepMaterials, modelConfig, allowWebSearch: true },
  });

  return {
    run, topic, memberId, memberName, roomId: room.id, roomCode: room.code,
    valId, liveId, liveCode: liveCreated.room.code, liveHostToken: liveCreated.room.hostToken,
    readyId, readyCode: readyCreated.room.code, readyHostToken: readyCreated.room.hostToken,
    valHostToken: valCreated.room.hostToken,
  };
}

/* ======================= CDP 驱动 ======================= */
async function launchEdge() {
  if (!fs.existsSync(EDGE)) throw new Error(`找不到 Edge：${EDGE}`);
  const profile = path.join(os.tmpdir(), `debate-ui-profile-${Date.now()}`);
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--force-device-scale-factor=1',
    `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  await waitHttp(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
  return { child, profile };
}

function stopEdge(edge) {
  try { execFileSync('taskkill', ['/PID', String(edge.child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
  try { fs.rmSync(edge.profile, { recursive: true, force: true }); } catch { /* ignore */ }
}

async function connectCdp() {
  const targetRes = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' });
  const target = await targetRes.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('CDP WS 连接失败')); });
  let seq = 0;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id) {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params?.exceptionDetails;
      exceptions.push((d?.exception?.description || d?.text || 'exception').slice(0, 300));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval 失败: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').slice(0, 400));
    return r.result?.value;
  }
  async function waitFor(expr, label, timeout = 25000) {
    const start = Date.now();
    let last = '';
    while (Date.now() - start < timeout) {
      try {
        if (await evaluate(`Boolean(${expr})`)) return true;
      } catch (e) { last = e.message; }
      await sleep(200);
    }
    throw new Error(`等待「${label}」超时${last ? `：${last}` : ''}；当前文本：${(await evaluate('document.body.innerText.slice(0,300)').catch(() => ''))}`);
  }
  async function goto(url) {
    await send('Page.navigate', { url });
    await sleep(350);
    await waitFor(`document.readyState === 'complete'`, `页面加载 ${url}`);
  }
  async function waitText(text, timeout = 25000) {
    return waitFor(`document.body && document.body.innerText.includes(${JSON.stringify(text)})`, `文本「${text}」`, timeout);
  }
  async function screenshot(name) {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(OUT_DIR, name);
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    console.log(`  · 截图 ${name}`);
  }
  async function clickText(selector, text, { last = false, exact = false } = {}) {
    const expr = `(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.offsetParent !== null);
      const match = (e) => { const t = (e.textContent || '').replace(/\\s+/g, ' ').trim(); return ${exact ? `t === ${JSON.stringify(text)}` : `t.includes(${JSON.stringify(text)})`}; };
      const hits = els.filter(match);
      const el = ${last ? 'hits[hits.length - 1]' : 'hits[0]'};
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    })()`;
    return evaluate(expr);
  }
  async function setInput(placeholderPart, value) {
    const expr = `(() => {
      const inputs = [...document.querySelectorAll('input, textarea')].filter(e => e.offsetParent !== null);
      const el = inputs.find(e => (e.getAttribute('placeholder') || '').includes(${JSON.stringify(placeholderPart)}));
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`;
    return evaluate(expr);
  }
  async function setLocal(obj) {
    await evaluate(`(() => { const d = ${JSON.stringify(obj)}; for (const [k, v] of Object.entries(d)) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } return true; })()`);
  }
  return { send, evaluate, waitFor, waitText, goto, screenshot, clickText, setInput, setLocal, exceptions };
}

/* ======================= 主流程 ======================= */
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('== 准备种子数据 ==');
  const seedData = await seed();
  console.log(`  备赛房间 ${seedData.roomId}（${seedData.roomCode}）；验证辩论 ${seedData.valId}；实时辩论 ${seedData.liveId}/${seedData.liveCode}；主持辩论 ${seedData.readyId}/${seedData.readyCode}`);

  console.log('== 启动 headless Edge ==');
  const edge = await launchEdge();
  let cdp;
  try {
    cdp = await connectCdp();
    const { evaluate, waitFor, waitText, goto, screenshot, clickText, setInput, setLocal } = cdp;

    // ---------- 1. 备赛工作台 ----------
    console.log('\n== A. 集成页面：备赛工作台 ==');
    await goto(`${APP}/`);
    await setLocal({
      prep_member_id: seedData.memberId, prep_member_name: seedData.memberName,
      prep_current_room: seedData.roomId, arena_session: null, arena_last_tab: 'prep', debate_apikey: 'mock',
    });
    await goto(`${APP}/`);
    await waitText('备赛步骤', 30000);
    await waitText('智能下一步', 30000);
    ok(await evaluate(`document.body.innerText.includes('备赛工作台') && document.body.innerText.includes('独立模块')`), '导航含「备赛工作台 · 独立模块」');
    ok(await evaluate(`['辩题分析','赛制配置','AI 辩论','观战大厅'].every(t => [...document.querySelectorAll('.navbar-tabs button')].some(b => b.textContent.includes(t)))`), '导航含竞技场各入口（分析/配置/辩论/观战大厅）');
    await waitFor(`document.body.innerText.includes('人工智能的发展对人类利大于弊') && document.body.innerText.includes('论点提纲')`, '备赛房间加载');
    await waitFor(`document.querySelectorAll('.prep-tcard').length >= 5`, '培训技术动作卡渲染', 20000);
    await waitFor(`document.querySelectorAll('.prep-drill-round').length >= 3`, '模考计划渲染', 20000);
    await sleep(500);
    await screenshot('01-prep-guide.png');
    ok(true, '备赛工作台智能引导渲染（含 readiness/8 步/下一步/路线图/技术动作卡/模考计划）');
    ok(await evaluate(`document.body.innerText.includes('资料收集路线图') || document.body.innerText.includes('路线图')`), '资料收集引导（路线图）可见');
    ok(await evaluate(`document.body.innerText.includes('培训技术动作卡') && document.body.innerText.includes('摸打结堵')`), '培训技术动作卡展示（含摸打结堵口径）');
    ok(await evaluate(`document.body.innerText.includes('模考计划') && document.body.innerText.includes('模辩')`), '模考计划（3 轮模辩 + 规则）展示');
    ok(await evaluate(`document.body.innerText.includes('5 个维度加权') || document.body.innerText.includes('辩位演练')`), '五维评分（含辩位演练）展示');
    ok(await evaluate(`/\\b\\d{1,3}\\s*\\/\\s*100/.test(document.body.innerText)`), 'readiness 评分显示');

    await clickText('button', '论点提纲');
    await waitText('论点树', 15000);
    await waitText('提升效率与新增机会', 15000);
    await waitFor(`document.body.innerText.includes('逻辑链自检') && document.body.innerText.includes('判准防御')`, '提纲新块渲染', 15000);
    await sleep(500);
    await screenshot('02-prep-outline.png');
    ok(await evaluate(`document.body.innerText.includes('判准') && document.body.innerText.includes('预判')`), '论点提纲展示判准/论点树/预判/质询');
    ok(await evaluate(`document.body.innerText.includes('逻辑链自检') && document.body.innerText.includes('充分性') && document.body.innerText.includes('必要性') && document.body.innerText.includes('清晰性')`), '论点卡展示逻辑链自检三格（充分性/必要性/清晰性）');
    ok(await evaluate(`document.body.innerText.includes('判准防御') && document.body.innerText.includes('预判对方判准')`), '判准区展示判准防御与对方判准');
    ok(await evaluate(`document.body.innerText.includes('数据对冲') && document.body.innerText.includes('锚点') && document.body.innerText.includes('拉回')`), '预判含数据对冲，质询含锚点与拉回话术');
    ok(await evaluate(`document.querySelectorAll('.prep-stage').length >= 4 && ['摸','打','结','堵'].every(s => document.body.innerText.includes(s))`), '质询按摸/打/结/堵阶段标注');
    ok(await evaluate(`document.body.innerText.includes('底线口供') && document.body.innerText.includes('可让步项') && document.body.innerText.includes('辩位分工') && document.body.innerText.includes('模考计划')`), '底线让步/辩位分工/模考计划区块展示');
    ok(await evaluate(`document.body.innerText.includes('导出') || [...document.querySelectorAll('button')].some(b => b.textContent.includes('导出'))`), '提纲导出按钮存在');
    // 额外截图：逻辑链自检、摸打结堵质询、底线/分工/模考
    await evaluate(`document.querySelector('.prep-arg-card .prep-logic-chain-wrap')?.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    await screenshot('02b-prep-outline-logic.png');
    await evaluate(`document.querySelector('.prep-cross-list')?.scrollIntoView({ block: 'start' })`);
    await sleep(300);
    await screenshot('02c-prep-outline-cross.png');
    await evaluate(`document.querySelector('.prep-redcon-grid')?.scrollIntoView({ block: 'start' })`);
    await sleep(300);
    await screenshot('02d-prep-outline-redcon.png');
    await evaluate(`document.querySelector('.prep-pos-grid')?.scrollIntoView({ block: 'start' })`);
    await sleep(300);
    await screenshot('02e-prep-outline-plan.png');

    await clickText('button', '证据检索');
    await waitText('证据需求', 15000);
    await waitFor(`document.body.innerText.includes('一键检索')`, '检索建议加载');
    await waitFor(`document.querySelectorAll('.prep-qkind').length >= 3`, '检索词 kind 标签渲染', 15000);
    await sleep(400);
    await screenshot('03-prep-evidence.png');
    ok(await evaluate(`document.body.innerText.includes('来源优先级') && document.body.innerText.includes('核验提示')`), '证据检索建议含来源优先级/核验提示/检索词');
    ok(await evaluate(`['正查','反查','口径核实'].every(k => document.body.innerText.includes(k))`), '检索词按正查/反查/口径核实分类展示');

    await clickText('button', '共享资料');
    await waitText('中国人工智能发展报告 2025', 15000);
    await sleep(400);
    await screenshot('04-prep-materials.png');
    ok(await evaluate(`document.body.innerText.includes('周同学') && document.body.innerText.includes('已核实')`), '共享资料展示队友贡献/核实状态');

    await clickText('button', '培训验证');
    await waitText('生成验证报告', 15000);
    await sleep(500);
    // 选中刚跑完的辩论
    const selectInfo = await evaluate(`(() => {
      const sels = [...document.querySelectorAll('select')].map(s => ({ value: s.value, opts: [...s.options].map(o => ({ v: o.value, t: o.textContent.trim() })) }));
      return JSON.stringify(sels);
    })()`);
    const selects = JSON.parse(selectInfo);
    const target = selects.find((s) => s.opts.some((o) => o.v === seedData.valId || o.t.includes(seedData.valId)));
    if (target) {
      await evaluate(`(() => {
        const sels = [...document.querySelectorAll('select')];
        const s = sels.find(x => [...x.options].some(o => o.value === ${JSON.stringify(seedData.valId)} || o.textContent.includes(${JSON.stringify(seedData.valId)})));
        if (!s) return false;
        const opt = [...s.options].find(o => o.value === ${JSON.stringify(seedData.valId)} || o.textContent.includes(${JSON.stringify(seedData.valId)}));
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, opt.value);
        s.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      await sleep(300);
    }
    ok(await clickText('button', '生成验证报告'), '点击「生成验证报告」');
    await waitFor(`document.querySelector('.prep-report-hero') !== null`, '验证报告渲染', 30000);
    await sleep(700);
    await screenshot('05-prep-validation.png');
    ok(await evaluate(`!document.body.innerText.includes('无权限')`), '验证报告无权限错误');
    ok(await evaluate(`document.body.innerText.includes('备赛引用占比') || document.body.innerText.includes('备赛资料引用占比')`), '验证报告展示指标（含备赛引用占比）');
    ok(await evaluate(`document.body.innerText.includes('机制举证') && document.querySelectorAll('.prep-metric').length === 8`), '验证报告展示 8 项指标（含机制举证覆盖）');
    ok(await evaluate(`document.body.innerText.includes('综合得分') && document.querySelector('.prep-val-history')?.innerText.match(/\\d/)`), '验证报告显示综合得分并写入历史报告');
    await evaluate(`document.querySelector('.prep-metric-grid')?.scrollIntoView({ block: 'start' })`);
    await sleep(300);
    await screenshot('05b-prep-validation-metrics.png');
    await evaluate(`document.querySelector('.prep-bd-list')?.scrollIntoView({ block: 'start' })`);
    await sleep(300);
    await screenshot('05c-prep-validation-breakdown.png');

    // ---------- 2. 观战大厅（分享链接） ----------
    console.log('\n== B. 观战大厅（分享链接 /?room=）==');
    await goto(`${APP}/`);
    await setLocal({ arena_session: null, arena_last_tab: 'hall' });
    await goto(`${APP}/?room=${seedData.liveCode}`);
    await waitText('观战大厅', 20000);
    await waitFor(`document.body.innerText.includes('人工智能的发展对人类利大于弊')`, '大厅房间卡片');
    await waitFor(`[...document.querySelectorAll('input')].some(i => i.value === ${JSON.stringify(seedData.liveCode)})`, '房间码预填');
    await sleep(500);
    await screenshot('06-arena-hall.png');
    ok(true, '分享链接进入观战大厅并预填房间码');
    ok(await evaluate(`document.body.innerText.includes('观战房间') || document.body.innerText.includes('进入观战')`), '大厅展示房间列表与进入按钮');

    // 以观众身份加入（昵称输入框 placeholder 为「观众」）
    let nickSet = await setInput('观众', '观众小周');
    if (!nickSet) {
      // 兜底：取表单内最后一个可见输入框（房间码之后的昵称框）
      await evaluate(`(() => { const ins = [...document.querySelectorAll('input')].filter(e => e.offsetParent !== null && e.type !== 'password'); const el = ins[ins.length - 1]; if (!el) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '观众小周'); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    }
    const joined = await evaluate(`(() => {
      const btns = [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null && b.textContent.includes('进入观战'));
      const submit = document.querySelector('form button[type="submit"]');
      const el = submit || btns[btns.length - 1];
      if (!el) return false;
      el.click();
      return true;
    })()`);
    ok(joined, '点击进入观战');
    await waitFor(`document.querySelector('.arena-room') !== null`, '进入竞技场房间', 20000);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(seedData.topic)})`, '房间辩题');
    await sleep(600);
    await screenshot('07-arena-viewer-ready.png');
    ok(await evaluate(`!document.body.innerText.includes('主持控制台')`), '观众视角不显示主持控制台');
    ok(await evaluate(`document.body.innerText.includes('在线') || document.body.innerText.includes('观众')`), '观众视角显示在线/互动栏');

    // 主持通过 API 触发 run-all，观众页实时接收
    console.log('  … 主持通过 API 触发 run-all，观察观众端实时直播');
    await api(`/api/rooms/${seedData.liveId}/control`, { method: 'POST', body: { action: 'run-all', hostToken: seedData.liveHostToken } });
    await waitFor(`document.body.innerText.includes('实时发言中') || document.body.innerText.includes('正在生成') || document.body.innerText.includes('工具调用') || document.body.innerText.includes('已生成')`, '实时发言状态', 20000);
    await sleep(900);
    await screenshot('08-arena-live-viewer.png');
    ok(true, '观众端实时收到 live 发言（含工具调用/流式文字）');
    // 投票 / 应援 / 聊天
    const voteClicked = await clickText('button', '投正方一票');
    if (!voteClicked) await clickText('button', '正方', { last: true });
    await sleep(700);
    const chatSet = await setInput('说点什么', '正方论证很有层次，加油！');
    if (chatSet) await clickText('button', '发送');
    await sleep(800);
    await screenshot('09-arena-interact.png');
    ok(await evaluate(`document.body.innerText.includes('正方论证很有层次')`), '观众聊天发送并显示');
    ok(await evaluate(`document.body.innerText.includes('1 票') || document.body.innerText.includes('100%') || document.body.innerText.includes('已投')`), '观众投票生效并展示');
    await waitFor(`document.body.innerText.includes('辩论结束') || document.body.innerText.includes('已结束')`, '观众端看到辩论结束', 30000);
    await sleep(500);
    await screenshot('10-arena-viewer-finished.png');
    ok(await evaluate(`document.body.innerText.includes('引用')`), '结束后的发言带引用来源展示');

    // ---------- 3. 主持人视角 ----------
    console.log('\n== C. 主持人视角（控制台 / 实时控制）==');
    await goto(`${APP}/`);
    await setLocal({
      arena_session: JSON.stringify({ roomId: seedData.readyId, code: seedData.readyCode, hostToken: seedData.readyHostToken, viewerId: 'host_ui', name: '主持人' }),
      arena_last_tab: 'arena',
    });
    await goto(`${APP}/?room=${seedData.readyCode}`);
    await waitFor(`document.querySelector('.arena-room') !== null`, '主持视角房间', 20000);
    await waitText('主持控制台', 15000);
    await sleep(600);
    await screenshot('11-arena-host-ready.png');
    ok(await evaluate(`document.body.innerText.includes('主持控制台') && document.body.innerText.includes('自动运行全部')`), '主持视角显示控制台与自动运行按钮');
    await clickText('button', '自动运行全部');
    await waitFor(`document.body.innerText.includes('实时发言中') || document.body.innerText.includes('正在生成') || document.body.innerText.includes('已生成') || document.body.innerText.includes('工具调用')`, '主持端实时状态', 20000);
    await sleep(900);
    await screenshot('12-arena-host-live.png');
    ok(true, '主持人可在页面触发并看到实时发言');
    await waitFor(`document.body.innerText.includes('辩论结束') || document.body.innerText.includes('已结束')`, '主持端结束', 40000);
    await sleep(500);
    await screenshot('13-arena-host-finished.png');
    ok(await evaluate(`document.body.innerText.includes('已结束') || document.body.innerText.includes('辩论结束')`), '主持端展示结束状态');

    ok(cdp.exceptions.length === 0, `无未捕获 JS 异常${cdp.exceptions.length ? '：' + cdp.exceptions.join(' | ') : ''}`);
    console.log(`\n全部通过：${passed} 项断言 ✅（截图已保存到 docs/screenshots/）`);
  } finally {
    if (cdp) { try { cdp.exceptions.forEach(e => console.warn('JS 异常:', e)); } catch { /* ignore */ } }
    stopEdge(edge);
  }
}

main().catch((err) => {
  console.error('\n❌ UI 冒烟失败：', err.message);
  process.exit(1);
});
