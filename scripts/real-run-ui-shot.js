/**
 * 用 headless Edge 打开真实演练房间（docs/real-run 对应的 prep 房间），验证 UI 渲染并截图。
 * 用法（后端 dev 或真实 start 已启动、前端 dev 已启动）：
 *   node scripts/real-run-ui-shot.js <roomId> [memberId]
 * 默认 roomId 从 docs/real-run/00-summary.json 读。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const APP = process.env.APP || 'http://127.0.0.1:5173';
const OUT = path.resolve(__dirname, '..', 'docs', 'real-run');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9341);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const summary = JSON.parse(fs.readFileSync(path.join(OUT, '00-summary.json'), 'utf8'));
  const roomId = process.argv[2] || summary.roomId;
  const memberId = process.argv[3] || `m_real${String(summary.runAt || '').length}`;
  console.log('room:', roomId, 'member:', memberId);

  const profile = path.join(os.tmpdir(), `realroom-${Date.now()}`);
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile, '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:' + PORT + '/json/version'); if (r.ok) break; } catch { /* retry */ }
    await sleep(250);
  }
  const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws fail')); });
  let seq = 0; const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: APP + '/' });
  await sleep(1500);
  await ev(`(() => {
    localStorage.setItem('prep_member_id', ${JSON.stringify(memberId)});
    localStorage.setItem('prep_member_name', '姜霖钢');
    localStorage.setItem('prep_current_room', ${JSON.stringify(roomId)});
    localStorage.setItem('arena_last_tab', 'prep');
    localStorage.setItem('debate_apikey', 'x');
    return true;
  })()`);
  await send('Page.navigate', { url: APP + '/' });
  await sleep(4000);
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
    console.log('shot', name);
  };
  const clickTab = (label) => ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.offsetParent !== null && x.textContent.includes(${JSON.stringify(label)})); if (b) { b.click(); return true; } return false; })()`);

  let t = await ev('document.body.innerText');
  console.log('GUIDE:', { topic: t.includes('年轻人热衷于找搭子'), cards: t.includes('培训技术动作卡'), drill: t.includes('模考计划'), ready: /\d+\s*\/\s*100/.test(t) });
  await shot('ui-guide.png');

  await clickTab('论点提纲'); await sleep(2000);
  t = await ev('document.body.innerText');
  console.log('OUTLINE:', { logic: t.includes('逻辑链自检'), cross: t.includes('质询问题（摸'), red: t.includes('底线与让步'), pos: t.includes('辩位分工'), moot: t.includes('模考计划'), defense: t.includes('判准防御'), counter: t.includes('数据对冲') });
  await shot('ui-outline.png');

  await ev(`(() => { const el = [...document.querySelectorAll('.prep-cross-list, .prep-outline-section')].find(x => x.textContent.includes('质询问题（摸')); if (el) { el.scrollIntoView({ block: 'start' }); return true; } return false; })()`);
  await sleep(500);
  await shot('ui-outline-cross.png');

  await clickTab('证据检索'); await sleep(1800);
  t = await ev('document.body.innerText');
  console.log('EVIDENCE:', { kind: t.includes('正查') && t.includes('反查') && t.includes('口径核实'), q: t.includes('一键检索') });
  await shot('ui-evidence.png');

  await clickTab('培训验证'); await sleep(1800);
  t = await ev('document.body.innerText');
  console.log('VALIDATION:', { composite: t.includes('综合得分'), mech: t.includes('机制举证覆盖'), metrics8: (await ev(`document.querySelectorAll('.prep-metric').length`)) });
  await shot('ui-validation.png');

  try { execFileSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}

main().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
