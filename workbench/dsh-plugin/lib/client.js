/**
 * dsh-debate-workbench — 浏览器客户端半包（主面板版，交互参照「画廊」dsh-image-gen）。
 *
 * 注册：
 *   - `sidebar.panellist`：左栏全局导航新增「辩论备赛」图标入口（id = 'debate-workbench'）；
 *   - `main`（key = 'debate-workbench'）：点击左栏入口后 DSH 布局自动把整个中间主区域切为本面板；
 *   - 不再往 `/` 斜杠列表里塞动作项，保留手输 `/wb <参数>`。
 *
 * 数据：通过 DSH 原生同源连接路由 `api/dsh-debate-workbench/overview` 与 `/action`（POST JSON，自带鉴权）
 * 读写工作台，结果直接在本面板渲染，不在聊天里产生大量命令卡片。
 */
(function () {
  const MODULE_ID = 'dsh-debate-workbench';
  const PANEL_ID = 'debate-workbench';

  const CSS = `
.dw-root{box-sizing:border-box;display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary,#1f2937);font-family:inherit;font-size:13px;background:var(--dsw-alias-bg-base,transparent);}
.dw-header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));flex-wrap:wrap}
.dw-title{font-size:17px;font-weight:600;margin:0;display:flex;align-items:center;gap:8px}
.dw-sub{font-size:12px;opacity:.65;margin-top:4px}
.dw-header-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dw-select,.dw-input,.dw-textarea{background:var(--dsw-alias-bg-elevated,transparent);color:inherit;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.28));border-radius:7px;padding:6px 9px;font-size:12px;outline:none;font-family:inherit}
.dw-select{max-width:230px}
.dw-textarea{resize:vertical;min-height:64px;width:100%;box-sizing:border-box}
.dw-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:6px 11px;border-radius:7px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.28));background:var(--dsw-alias-bg-elevated,transparent);color:inherit;font-size:12px;cursor:pointer;white-space:nowrap;font-family:inherit}
.dw-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(59,130,246,.1))}
.dw-btn:disabled{opacity:.45;cursor:not-allowed}
.dw-btn-primary{background:#2563eb;border-color:#2563eb;color:#fff}
.dw-btn-primary:hover{background:#1d4ed8}
.dw-btn-danger{color:#dc2626;border-color:rgba(220,38,38,.35)}
.dw-btn-sm{padding:3px 8px;font-size:11px;border-radius:6px}
.dw-toggle{display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;user-select:none;padding:4px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25))}
.dw-tabs{display:flex;gap:4px;padding:8px 20px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));overflow-x:auto}
.dw-tab{padding:8px 13px;font-size:13px;cursor:pointer;border:none;background:transparent;color:inherit;opacity:.7;border-bottom:2px solid transparent;font-family:inherit}
.dw-tab:hover{opacity:1}
.dw-tab-on{opacity:1;font-weight:600;border-bottom-color:#2563eb;color:#2563eb}
.dw-body{flex:1;min-height:0;overflow-y:auto;padding:16px 20px 28px}
.dw-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:12px 0}
.dw-card{border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));border-radius:10px;padding:12px;background:var(--dsw-alias-bg-elevated,rgba(128,128,128,.03))}
.dw-card-title{font-size:12px;opacity:.72;margin-bottom:6px;display:flex;justify-content:space-between;gap:6px}
.dw-card-val{font-size:20px;font-weight:650}
.dw-bar{height:6px;border-radius:4px;background:rgba(128,128,128,.16);overflow:hidden;margin-top:8px}
.dw-bar-fill{height:100%;border-radius:4px;background:#2563eb;transition:width .25s}
.dw-section-title{font-size:14px;font-weight:600;margin:16px 0 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.dw-pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;background:rgba(59,130,246,.12);color:#2563eb}
.dw-pill-ok{background:rgba(16,185,129,.14);color:#059669}
.dw-pill-warn{background:rgba(245,158,11,.16);color:#b45309}
.dw-pill-err{background:rgba(239,68,68,.14);color:#dc2626}
.dw-action-item{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:11px 12px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16));border-radius:9px;margin-bottom:8px}
.dw-muted{opacity:.68;font-size:12px;line-height:1.55}
.dw-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.dw-form-full{grid-column:1 / -1}
.dw-label{display:block;font-size:12px;margin-bottom:4px;opacity:.8}
.dw-table-wrap{overflow-x:auto;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));border-radius:10px}
table.dw-table{width:100%;border-collapse:collapse;font-size:12px}
table.dw-table th{text-align:left;padding:9px 10px;font-weight:600;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.2));background:rgba(128,128,128,.04);white-space:nowrap}
table.dw-table td{padding:9px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.1));vertical-align:top;line-height:1.5}
.dw-empty{padding:28px 16px;text-align:center;opacity:.65;font-size:13px;line-height:1.8}
.dw-err{padding:10px 12px;border-radius:8px;background:rgba(239,68,68,.1);color:#dc2626;font-size:12px;margin-bottom:12px;white-space:pre-wrap}
.dw-banner{padding:9px 12px;border-radius:8px;background:rgba(59,130,246,.09);font-size:12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px}
.dw-speech{border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));border-radius:10px;padding:12px;margin-bottom:10px;white-space:pre-wrap;line-height:1.65;font-size:12.5px}
.dw-speech-side{font-weight:600;font-size:12px;margin-bottom:6px;display:flex;justify-content:space-between}
.dw-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto;background:rgba(128,128,128,.07);padding:10px;border-radius:8px}
.dw-spin{display:inline-block;width:13px;height:13px;border:2px solid rgba(128,128,128,.3);border-top-color:#2563eb;border-radius:50%;animation:dw-rot .8s linear infinite;vertical-align:middle;margin-right:6px}
@keyframes dw-rot{to{transform:rotate(360deg)}}
@media (max-width:900px){.dw-form-grid{grid-template-columns:1fr}}
`;

  /** 各 5 维 key / 指标 key 的展示名称 */
  const METRIC_LABELS = {
    readiness: '备赛就绪度', evidenceCoverage: '证据覆盖率', searchedSuggestionRate: '检索执行率',
    prepCitationShare: '备赛资料引用占比', citationValidity: '引用有效率', argumentCoverage: '论点覆盖',
    mechanismCoverage: '机制举证覆盖', opponentHitRate: '攻防预判命中率',
  };
  const RATIO_METRICS = new Set(['evidenceCoverage', 'searchedSuggestionRate', 'prepCitationShare', 'citationValidity', 'argumentCoverage', 'mechanismCoverage', 'opponentHitRate']);
  const MATERIAL_TYPES = ['统计数据', '学术研究', '新闻事件', '政策法规', '典型案例', '网页检索', '其他'];

  function fmtMetric(key, val) {
    if (val === undefined || val === null) return '—';
    return RATIO_METRICS.has(key) ? `${Math.round(Number(val) * 100)}%` : `${Math.round(Number(val) * 10) / 10}`;
  }

  function fmtTime(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleString(); } catch { return String(ts); }
  }

  function summarizeForAgent(overview, tab, lastResult) {
    const room = overview?.currentRoom;
    const lines = ['请帮我继续推进辩论备赛：'];
    if (room) {
      lines.push(`- 当前房间：${room.name}（${room.code}），辩题「${room.topic}」，持方 ${room.side}，赛制 ${room.format}`);
    } else {
      lines.push('- 目前尚未选择备赛房间，请先用 debate_workbench 工具（room list / room create）帮我设定。');
    }
    const guide = overview?.status?.guide;
    if (guide) lines.push(`- 就绪度 ${guide.readiness}/100（${guide.level || ''}），下一步建议：${(overview.status.nextActions || []).slice(0, 3).map(a => a.title || a.label || a).join('；')}`);
    lines.push(`- 我正在「${tab}」页签查看工作台面板`);
    if (lastResult?.summaryText) lines.push(`- 最近一次面板操作摘要：${lastResult.summaryText.slice(0, 600)}`);
    lines.push('请用 debate_workbench 工具查看状态并带我走下一步（需要我确认的地方先问我）。');
    return lines.join('\n');
  }

  /** 用 conversation API 把消息发进当前会话；拿不到会话句柄时退回剪贴板并给出提示。 */
  async function sendToAgent(ctx, store, text) {
    const sessionId = store.get().sessionId;
    try {
      const sessions = ctx.get('sessions');
      const conv = ctx.get('conversation');
      if (sessionId && conv && conv.input) {
        const actx = typeof sessions?.scope === 'function' ? sessions.scope(sessionId) : null;
        const inputFace = actx ? conv.input.for(actx) : conv.input;
        if (inputFace && typeof inputFace.setDraft === 'function') {
          inputFace.setDraft(text);
          store.set({ toast: '已把指令填入输入框，点击左栏「对话」即可发送' });
          return;
        }
      }
    } catch { /* 回退剪贴板 */ }
    try {
      await navigator.clipboard.writeText(text);
      store.set({ toast: '已复制指令到剪贴板，可粘贴到对话发送' });
    } catch {
      store.set({ toast: '请复制以下指令发送给 AI：\n' + text.slice(0, 120) + '…' });
    }
  }

  async function postJson(pathname, body) {
    const res = await fetch(pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) throw new Error(`接口返回 HTTP ${res.status}`);
    return res.json();
  }

  function createPanel(React) {
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    function Bar({ value, max = 100, color }) {
      const pct = Math.max(0, Math.min(100, Number(value) || 0) / max * 100);
      return h('div', { className: 'dw-bar' }, h('div', { className: 'dw-bar-fill', style: { width: `${pct}%`, ...(color ? { background: color } : {}) } }));
    }

    function Pill({ tone, children }) {
      return h('span', { className: 'dw-pill' + (tone ? ' dw-pill-' + tone : '') }, children);
    }

    function MainPanel(props) {
      const [overview, setOverview] = useState(null);
      const [tab, setTab] = useState('overview');
      const [busy, setBusy] = useState(''); // 正在执行的操作名
      const [elapsed, setElapsed] = useState(0);
      const [error, setError] = useState(null);
      const [notice, setNotice] = useState('');
      const [mockMode, setMockMode] = useState(false);
      const [outline, setOutline] = useState(null);
      const [suggestions, setSuggestions] = useState(null);
      const [materials, setMaterials] = useState(null);
      const [debates, setDebates] = useState([]);
      const [activeDebate, setActiveDebate] = useState(null);
      const [review, setReview] = useState(null);
      const [doctor, setDoctor] = useState(null);
      const [showRaw, setShowRaw] = useState(false);
      const [lastResult, setLastResult] = useState(null);

      // 表单状态
      const [newRoom, setNewRoom] = useState({ topic: '', name: '', side: 'affirmative', format: '华辩' });
      const [showNewRoom, setShowNewRoom] = useState(false);
      const [matForm, setMatForm] = useState({ title: '', url: '', content: '', type: '统计数据', cred: 'medium', verified: true, need: '' });
      const [confirmDel, setConfirmDel] = useState(null);

      const sessionId = props.sessionId || props.session?.sessionId || null;
      const mountRef = useRef(true);
      const stateRef = useRef({});
      stateRef.current = { overview, tab, mockMode, sessionId };

      useEffect(() => {
        storeSubscribe(props);
        return () => { mountRef.current = false; };
      }, [props.sessionId]);

      function storeSubscribe() { /* 无外部 store，按会话 ID 自管理 */ }

      // 计时器：忙碌时每 500ms 更新已运行秒数
      useEffect(() => {
        if (!busy) { setElapsed(0); return undefined; }
        const start = Date.now();
        const id = setInterval(() => setElapsed((Date.now() - start) / 1000), 500);
        return () => clearInterval(id);
      }, [busy]);

      const refreshOverview = useCallback(async () => {
        const r = await postJson('/api/dsh-debate-workbench/overview', {});
        if (!mountRef.current) return;
        if (r.ok) {
          setOverview(r.overview);
        } else {
          setError(r.error || '加载总览失败');
        }
      }, []);

      // 首次挂载与切换会话时拉总览
      useEffect(() => { refreshOverview().catch(e => mountRef.current && setError(e.message)); }, [refreshOverview, sessionId]);

      const runAction = useCallback(async (action, params = {}, label = action) => {
        setBusy(label);
        setError(null);
        setNotice('');
        try {
          const r = await postJson('/api/dsh-debate-workbench/action', { action, params, mock: stateRef.current.mockMode });
          if (!mountRef.current) return r;
          if (r.ok) {
            setLastResult({ action, label, durationMs: r.durationMs, text: typeof r.text === 'string' ? r.text : '', summaryText: typeof r.text === 'string' ? r.text : JSON.stringify(r.data || {}).slice(0, 500) });
          } else {
            setError(r.error || r.text || '操作失败');
            setLastResult({ action, label, durationMs: r.durationMs, text: r.text || '', summaryText: r.error || '' });
          }
          // 操作后统一刷新总览与相关页签缓存
          await refreshOverview();
          return r;
        } catch (e) {
          if (mountRef.current) setError(e.message || String(e));
          return { ok: false };
        } finally {
          if (mountRef.current) setBusy('');
        }
      }, [refreshOverview]);

      // 页签数据读取用一个独立的非阻塞提示（不与主操作 busy 混用，避免切页签抢掉进行中任务的 loading 状态）
      const switchTab = (next) => {
        setTab(next);
        setError(null);
        setConfirmDel(null);
        const loadData = async () => {
          if (next === 'overview') { await refreshOverview(); return; }
          if (next === 'outline') {
            const o = await postJson('/api/dsh-debate-workbench/action', { action: 'outline.get', params: {}, mock: stateRef.current.mockMode });
            if (o.ok && mountRef.current) {
              setOutline(o.data?.dossier || null);
              const sg = await postJson('/api/dsh-debate-workbench/action', { action: 'suggestions.list', params: {}, mock: stateRef.current.mockMode });
              if (sg.ok && mountRef.current) setSuggestions(sg.data);
            }
            return;
          }
          if (next === 'materials') {
            const m = await postJson('/api/dsh-debate-workbench/action', { action: 'materials.list', params: {}, mock: stateRef.current.mockMode });
            if (m.ok && mountRef.current) setMaterials(m.data?.materials || []);
            return;
          }
          if (next === 'debate') {
            const d = await postJson('/api/dsh-debate-workbench/action', { action: 'debate.list', params: {}, mock: stateRef.current.mockMode });
            const list = d.ok ? (d.data?.debates || []) : [];
            if (mountRef.current) setDebates(list);
            if (list.length > 0) {
              const full = await postJson('/api/dsh-debate-workbench/action', { action: 'debate.show', params: { id: list[0].id }, mock: stateRef.current.mockMode });
              if (full.ok && mountRef.current) setActiveDebate(full.data?.debate || full.data || null);
            } else if (mountRef.current) {
              setActiveDebate(null);
            }
            return;
          }
          if (next === 'review') {
            const r = await postJson('/api/dsh-debate-workbench/action', { action: 'review', params: {}, mock: stateRef.current.mockMode });
            if (r.ok && mountRef.current) setReview(r.data || null);
            const doc = await postJson('/api/dsh-debate-workbench/action', { action: 'doctor', params: {}, mock: stateRef.current.mockMode });
            if (doc.ok && mountRef.current) setDoctor(doc.data || null);
          }
        };
        loadData().catch(e => { if (mountRef.current) setError(e.message || String(e)); });
      };

      const onCreateRoom = async (e) => {
        e.preventDefault();
        if (!newRoom.topic.trim()) { setError('请填写辩题'); return; }
        const r = await runAction('room.create', newRoom, '新建房间');
        if (r.ok) {
          setNewRoom({ topic: '', name: '', side: 'affirmative', format: '华辩' });
          setShowNewRoom(false);
          setNotice('房间已创建并设为当前房间');
        }
      };

      const onAddMaterial = async (e) => {
        e.preventDefault();
        const params = { ...matForm, verified: matForm.verified === true };
        if (!params.cred) delete params.cred;
        const r = await runAction('materials.add', params, '添加资料');
        if (r.ok) {
          setMatForm({ title: '', url: '', content: '', type: '统计数据', cred: 'medium', verified: true, need: '' });
          setNotice('资料已添加');
          const m = await runAction('materials.list', {}, '刷新资料');
          if (m.ok) setMaterials(m.data?.materials || []);
        }
      };

      const room = overview?.currentRoom || null;
      const guide = overview?.status?.guide || null;
      const rooms = overview?.rooms || [];
      const nextActions = overview?.status?.nextActions || guide?.nextActions || [];

      const busyBadge = busy ? h('span', { className: 'dw-muted' }, [h('span', { key: 's', className: 'dw-spin' }), `${busy}（${elapsed.toFixed(1)}s）…`]) : null;

      const header = h('div', { className: 'dw-header' }, [
        h('div', { key: 'l' }, [
          h('h2', { className: 'dw-title' }, ['辩论备赛工作台', mockMode ? h(Pill, { key: 'm', tone: 'warn' }, '离线演示模式') : null]),
          h('div', { className: 'dw-sub' }, [
            '在面板里一步步完成 辩题 → 提纲 → 资料 → 模拟开赛 → 验证 → 复盘（模型工具 debate_workbench 同步可用）',
          ]),
        ]),
        h('div', { className: 'dw-header-right', key: 'r' }, [
          h('label', { className: 'dw-toggle', title: '开启后使用假模型与假搜索（秒回、不花钱，仅用于演示）' }, [
            h('input', {
              type: 'checkbox', checked: mockMode,
              onChange: (e) => { setMockMode(e.target.checked); setNotice(e.target.checked ? '已开启离线演示模式（生成结果为演示草稿）' : '已关闭离线演示，恢复真实模型'); },
            }),
            '离线演示 (--mock)',
          ]),
          rooms.length > 0 ? h('select', {
            className: 'dw-select', value: room?.id || '',
            onChange: async (e) => {
              if (!e.target.value) return;
              const r = await runAction('room.use', { room: e.target.value }, '切换房间');
              if (r.ok) setNotice('已切换房间：' + (r.data?.room?.name || ''));
            },
          }, rooms.map(r => h('option', { key: r.id, value: r.id }, `${r.name || r.topic}（${r.code || r.id.slice(-4)}）`))) : null,
          h('button', { className: 'dw-btn', onClick: () => setShowNewRoom(!showNewRoom) }, '+ 新建房间'),
          h('button', { className: 'dw-btn', onClick: () => { refreshOverview().then(() => switchTab(tab)); } }, '刷新'),
          h('button', {
            className: 'dw-btn dw-btn-primary',
            disabled: Boolean(busy),
            onClick: () => sendToAgent(ctx, { get: () => ({ sessionId }), set: (s) => setNotice(s.toast) }, summarizeForAgent(overview, tab, lastResult)),
          }, '让 AI 帮我推进 →'),
        ]),
      ]);

      const tabs = [
        ['overview', '总览与引导'], ['outline', '论点提纲'], ['materials', `共享资料${Array.isArray(materials) ? '(' + materials.length + ')' : ''}`],
        ['debate', '模拟开赛'], ['review', '验证与复盘'],
      ];
      const tabBar = h('div', { className: 'dw-tabs' }, tabs.map(([id, label]) =>
        h('button', {
          key: id, className: 'dw-tab' + (tab === id ? ' dw-tab-on' : ''),
          onClick: () => switchTab(id),
        }, label)));

      const notices = [];
      if (error) notices.push(h('div', { key: 'err', className: 'dw-err' }, error));
      if (notice) notices.push(h('div', { key: 'notice', className: 'dw-banner' }, [
        h('span', { key: 't' }, notice),
        h('button', { key: 'x', className: 'dw-btn dw-btn-sm', onClick: () => setNotice('') }, '关闭'),
      ]));
      if (showNewRoom) {
        notices.push(h('form', { key: 'newroom', className: 'dw-card', onSubmit: onCreateRoom, style: { marginBottom: 12 } }, [
          h('div', { className: 'dw-section-title', style: { marginTop: 0 } }, '新建备赛房间'),
          h('div', { className: 'dw-form-grid' }, [
            h('div', { className: 'dw-form-full' }, [
              h('label', { className: 'dw-label' }, '辩题 *'),
              h('input', { className: 'dw-input', style: { width: '100%', boxSizing: 'border-box' }, value: newRoom.topic, onChange: e => setNewRoom({ ...newRoom, topic: e.target.value }), placeholder: '例如：AI陪伴能缓解年轻人孤独' }),
            ]),
            h('div', null, [h('label', { className: 'dw-label' }, '队名'), h('input', { className: 'dw-input', style: { width: '100%', boxSizing: 'border-box' }, value: newRoom.name, onChange: e => setNewRoom({ ...newRoom, name: e.target.value }) })]),
            h('div', { className: 'dw-form-grid' }, [
              h('div', null, [h('label', { className: 'dw-label' }, '持方'), h('select', { className: 'dw-select', value: newRoom.side, onChange: e => setNewRoom({ ...newRoom, side: e.target.value }) }, [['affirmative', '正方'], ['negative', '反方'], ['both', '双持方']].map(([v, l]) => h('option', { key: v, value: v }, l)))]),
              h('div', null, [h('label', { className: 'dw-label' }, '赛制'), h('select', { className: 'dw-select', value: newRoom.format, onChange: e => setNewRoom({ ...newRoom, format: e.target.value }) }, ['华辩', '新国辩', '奥瑞冈', '其他'].map(v => h('option', { key: v, value: v }, v)))]),
            ]),
          ]),
          h('div', { style: { marginTop: 10, display: 'flex', gap: 8 } }, [
            h('button', { key: 'ok', type: 'submit', className: 'dw-btn dw-btn-primary', disabled: Boolean(busy) }, '创建'),
            h('button', { key: 'cancel', type: 'button', className: 'dw-btn', onClick: () => setShowNewRoom(false) }, '取消'),
          ]),
        ]));
      }

      // —— 各页签内容 ——
      const renderOverview = () => {
        if (!overview) return h('div', { className: 'dw-empty' }, [h('span', { className: 'dw-spin' }), '正在读取备赛状态…']);
        if (!overview.hasRoom || !room) {
          return h('div', { className: 'dw-card dw-empty' }, [
            '当前还没有选中的备赛房间。',
            h('div', { style: { marginTop: 12 } }, h('button', { className: 'dw-btn dw-btn-primary', onClick: () => setShowNewRoom(true) }, '+ 立即新建第一个辩题房间')),
          ]);
        }
        const dims = guide?.dimensions || [];
        return h('div', null, [
          h('div', { className: 'dw-cards' }, [
            h('div', { key: 'r', className: 'dw-card' }, [
              h('div', { className: 'dw-card-title' }, ['备赛就绪度', h(Pill, { key: 'lv' }, guide?.level || '—')]),
              h('div', { className: 'dw-card-val' }, `${guide?.readiness ?? '—'}/100`),
              h(Bar, { value: guide?.readiness || 0 }),
            ]),
            h('div', { key: 't', className: 'dw-card' }, [
              h('div', { className: 'dw-card-title' }, '辩题与持方'),
              h('div', { style: { fontWeight: 600, lineHeight: 1.4, fontSize: 14 } }, room.topic || '—'),
              h('div', { className: 'dw-muted', style: { marginTop: 6 } }, `${room.side === 'negative' ? '反方' : room.side === 'both' ? '双持方' : '正方'} · ${room.format || '华辩'} · 邀请码 ${room.code || '—'}`),
            ]),
            ...dims.map(d => h('div', { key: d.key, className: 'dw-card' }, [
              h('div', { className: 'dw-card-title' }, [d.label, h('span', { key: 's' }, `${d.score}`)]),
              h(Bar, { value: d.score, color: d.score >= 80 ? '#10b981' : d.score >= 60 ? '#2563eb' : '#f59e0b' }),
              d.hint ? h('div', { className: 'dw-muted', style: { marginTop: 8, fontSize: 11 } }, String(d.hint).slice(0, 90) + (String(d.hint).length > 90 ? '…' : '')) : null,
            ])),
          ]),
          h('div', { className: 'dw-section-title' }, [
            '建议下一步（点击可直接在面板执行对应步骤）',
            busyBadge,
          ]),
          nextActions.length === 0 ? h('div', { className: 'dw-muted' }, '暂无建议，可查看提纲或模拟开赛。') : nextActions.map((a, idx) => {
            const text = typeof a === 'string' ? a : (a.title || a.label || a.text || '');
            const detail = typeof a === 'object' && a !== null ? (a.detail || a.description || '') : '';
            const act = (typeof a === 'object' && a !== null && a.tab) ? a.tab : '';
            const mapTab = { prep: 'materials', evidence: 'materials', research: 'materials', outline: 'outline', framework: 'outline', clash: 'debate', drill: 'debate', debate: 'debate', validate: 'review' };
            const targetTab = mapTab[act] || 'overview';
            return h('div', { key: idx, className: 'dw-action-item' }, [
              h('div', null, [
                h('div', { style: { fontWeight: 500 } }, `${idx + 1}. ${text}`),
                detail ? h('div', { className: 'dw-muted', style: { marginTop: 3 } }, detail) : null,
              ]),
              h('button', {
                className: 'dw-btn dw-btn-sm', disabled: Boolean(busy),
                onClick: () => { if (targetTab !== 'overview') switchTab(targetTab); else switchTab('materials'); },
              }, '前往处理 →'),
            ]);
          }),
          h('div', { className: 'dw-section-title' }, '快捷操作'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, [
            h('button', { key: 'g', className: 'dw-btn', disabled: Boolean(busy), onClick: async () => { const r = await runAction('guide', {}, '智能引导'); if (r.ok) refreshOverview(); } }, '刷新智能引导'),
            h('button', { key: 'm', className: 'dw-btn', onClick: () => switchTab('materials') }, '管理共享资料'),
            h('button', { key: 'd', className: 'dw-btn', onClick: () => switchTab('debate') }, '去模拟开赛'),
          ]),
            lastResult?.text ? h('div', null, [
            h('div', { className: 'dw-section-title' }, `最近输出（${lastResult.label}）`, h('button', { className: 'dw-btn dw-btn-sm', onClick: () => setShowRaw(!showRaw) }, showRaw ? '收起' : '展开')),
            showRaw ? h('div', { className: 'dw-mono' }, lastResult.text) : null,
          ]) : null,
        ]);
      };

      const renderOutline = () => {
        if (!overview?.hasRoom) return h('div', { className: 'dw-empty' }, '请先选择或新建一个备赛房间。');
        const d = outline;
        const args = d?.arguments || [];
        const hasOutline = Boolean(d && args.length > 0);
        const sug = suggestions?.suggestions || suggestions?.items || [];
        return h('div', null, [
          h('div', { className: 'dw-banner' }, [
            h('span', null, hasOutline ? `已生成提纲 v${d.outlineVersion || 1} · 论点 ${args.length} 个 · 生成于 ${fmtTime(d.generatedAt)}` : '尚未生成论点提纲（点击右侧「生成论点提纲」开始）'),
            h('div', { style: { display: 'flex', gap: 8 } }, [
              busyBadge,
              h('button', { className: 'dw-btn dw-btn-sm', disabled: Boolean(busy), onClick: async () => {
                setBusy('加载提纲'); const o = await runAction('outline.get', {}, '加载提纲'); if (o.ok) setOutline(o.data?.dossier || null); setBusy('');
              } }, '刷新'),
              h('button', { className: 'dw-btn dw-btn-primary dw-btn-sm', disabled: Boolean(busy), onClick: async () => {
                setBusy(`正在生成论点提纲（${mockMode ? '离线演示' : '真实模型约 30–120 秒'}）`);
                try { const r = await runAction('outline.generate', {}, '生成提纲'); if (r.ok) setOutline(r.data?.room?.dossier || null); } finally { setBusy(''); }
              } }, hasOutline ? '重新生成提纲' : '生成论点提纲'),
            ]),
          ]),
          !hasOutline ? h('div', { className: 'dw-empty' }, '还没有生成论点。点击右上角「生成论点提纲」，或开启离线演示模式先体验流程。') : h('div', null, [
            (d.criterion || (d.definitions && Object.keys(d.definitions).length)) ? h('div', { className: 'dw-card', style: { marginBottom: 12 } }, [
              h('div', { className: 'dw-card-title', style: { fontWeight: 600, fontSize: 13, opacity: 1 } }, '定义与判准'),
              d.criterion ? h('div', { style: { lineHeight: 1.65, fontSize: 12.5 } },
                typeof d.criterion === 'string' ? d.criterion
                  : (d.criterion.main || d.criterion.text || JSON.stringify(d.criterion)).slice(0, 900)) : null,
              Array.isArray(d.criterion?.alternatives) && d.criterion.alternatives.length ? h('div', { className: 'dw-muted', style: { marginTop: 4 } }, '备选判准：' + d.criterion.alternatives.map(x => typeof x === 'string' ? x : (x.text || JSON.stringify(x))).join('；').slice(0, 400)) : null,
              d.definitions ? h('div', { className: 'dw-muted', style: { marginTop: 6, lineHeight: 1.6 } }, '定义：' + (typeof d.definitions === 'string' ? d.definitions
                : (Array.isArray(d.definitions) ? d.definitions.map(x => typeof x === 'string' ? x : `${x.term || x.keyword || ''}：${x.definition || x.text || ''}`).join('；')
                  : Object.values(d.definitions).map(v => typeof v === 'string' ? v : `${v.term || ''}：${v.definition || ''}`).join('；'))).slice(0, 700)) : null,
            ]) : null,
            h('div', { className: 'dw-section-title' }, `论点树（${args.length} 个论点）`),
            args.length === 0 ? h('div', { className: 'dw-muted' }, '暂无论点树字段（可展开下方原始数据查看）') : args.map((a, i) => h('div', { key: a.id || i, className: 'dw-card', style: { marginBottom: 10 } }, [
              h('div', { style: { fontWeight: 600, fontSize: 13.5, marginBottom: 6 } }, `${i + 1}. ${a.title || a.claim || '论点'}`),
              a.claim && a.title ? h('div', { className: 'dw-muted', style: { marginBottom: 4 } }, `主张：${a.claim}`) : null,
              a.mechanism ? h('div', { style: { lineHeight: 1.6, fontSize: 12.5 } }, `机制：${a.mechanism}`) : null,
              Array.isArray(a.evidenceNeeds) && a.evidenceNeeds.length ? h('div', { style: { marginTop: 8 } },
                a.evidenceNeeds.map((n, ni) => h('div', { key: ni, style: { fontSize: 11.5, marginTop: 3 } }, [
                  h(Pill, { key: 'p', tone: n.covered ? 'ok' : 'warn' }, n.covered ? '已覆盖' : '待补证据'),
                  h('span', { style: { marginLeft: 6 } }, `${ni + 1}. ${typeof n === 'string' ? n : (n.description || n.text || n.label || JSON.stringify(n))}`),
                ]))) : null,
            ])),
            sug.length ? h('div', { className: 'dw-muted', style: { marginTop: 10 } }, `已生成 ${sug.length} 条证据检索建议（在「共享资料」中按建议关联资料）`) : null,
            h('button', { className: 'dw-btn dw-btn-sm', style: { marginTop: 8 }, onClick: () => setShowRaw(!showRaw) }, showRaw ? '收起原始 JSON' : '查看完整提纲原始数据'),
            showRaw ? h('div', { className: 'dw-mono', style: { maxHeight: 420 } }, JSON.stringify(d, null, 2)) : null,
          ]),
        ]);
      };

      const renderMaterials = () => {
        if (!overview?.hasRoom) return h('div', { className: 'dw-empty' }, '请先选择或新建一个备赛房间。');
        const list = materials || [];
        return h('div', null, [
          h('div', { className: 'dw-section-title' }, '添加共享资料（用于模拟开赛时的检索与引用）'),
          h('form', { className: 'dw-card', onSubmit: onAddMaterial }, [
            h('div', { className: 'dw-form-grid' }, [
              h('div', { className: 'dw-form-full' }, [
                h('input', { className: 'dw-input', style: { width: '100%', boxSizing: 'border-box' }, placeholder: '资料标题 *（如：第55次中国互联网络发展状况统计报告）', value: matForm.title, onChange: e => setMatForm({ ...matForm, title: e.target.value }) }),
              ]),
              h('div', { className: 'dw-form-full' }, [
                h('input', { className: 'dw-input', style: { width: '100%', boxSizing: 'border-box' }, placeholder: '来源链接 URL（可选，但与摘录至少填一项）', value: matForm.url, onChange: e => setMatForm({ ...matForm, url: e.target.value }) }),
              ]),
              h('div', { className: 'dw-form-full' }, [
                h('textarea', { className: 'dw-textarea', placeholder: '摘录 / 核心数据要点（建议注明统计口径与出处，便于辩手引用）', value: matForm.content, onChange: e => setMatForm({ ...matForm, content: e.target.value }) }),
              ]),
              h('div', null, [
                h('select', { className: 'dw-select', style: { width: '100%' }, value: matForm.type, onChange: e => setMatForm({ ...matForm, type: e.target.value }) },
                  MATERIAL_TYPES.map(t => h('option', { key: t, value: t }, t))),
              ]),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } }, [
                h('select', { className: 'dw-select', value: matForm.cred, onChange: e => setMatForm({ ...matForm, cred: e.target.value }) }, [
                  ['high', '可信度：高'], ['medium', '可信度：中'], ['low', '可信度：低'],
                ].map(([v, l]) => h('option', { key: v, value: v }, l))),
                h('label', { className: 'dw-toggle' }, [
                  h('input', { type: 'checkbox', checked: matForm.verified, onChange: e => setMatForm({ ...matForm, verified: e.target.checked }) }), '已核实',
                ]),
              ]),
            ]),
            h('div', { style: { marginTop: 10, display: 'flex', gap: 8, alignItems: 'center' } }, [
              h('button', { type: 'submit', className: 'dw-btn dw-btn-primary', disabled: Boolean(busy) }, '添加资料'),
              h('span', { className: 'dw-muted' }, '提示：只填你核实过的真实数据与链接；引用前请核对原文口径'),
            ]),
          ]),
          h('div', { className: 'dw-section-title' }, `共享资料列表（${list.length}）`, busyBadge),
          list.length === 0
            ? h('div', { className: 'dw-empty' }, materials === null ? '加载中…' : '当前房间还没有共享资料，先在上面添加几条吧。')
            : h('div', { className: 'dw-table-wrap' }, h('table', { className: 'dw-table' }, [
              h('thead', null, h('tr', null, ['#', '标题 / 内容摘录', '类型', '可信度 / 状态', '操作'].map(t => h('th', { key: t }, t)))),
              h('tbody', null, list.map((m, idx) => {
                const seq = m.index || m.seq || (idx + 1);
                const matId = m.id || seq;
                return h('tr', { key: m.id || idx }, [
                  h('td', { style: { whiteSpace: 'nowrap' } }, String(seq)),
                  h('td', { style: { minWidth: 220, maxWidth: 480 } }, [
                    h('div', { style: { fontWeight: 600 } }, m.title || '未命名'),
                    m.url ? h('div', { className: 'dw-muted', style: { fontSize: 11, wordBreak: 'break-all' } }, m.url) : null,
                    m.content ? h('div', { className: 'dw-muted', style: { marginTop: 4 } }, String(m.content).slice(0, 160)) : null,
                  ]),
                  h('td', { style: { whiteSpace: 'nowrap' } }, m.type || '—'),
                  h('td', { style: { whiteSpace: 'nowrap' } }, [
                    m.verified ? h(Pill, { key: 'v', tone: 'ok' }, '已核实') : h(Pill, { key: 'u', tone: 'warn' }, '待核实'),
                    m.credibility ? h('div', { className: 'dw-muted', style: { marginTop: 4, fontSize: 11 } }, `cred: ${m.credibility}`) : null,
                  ]),
                  h('td', { style: { whiteSpace: 'nowrap' } }, [
                    !m.verified ? h('button', {
                      className: 'dw-btn dw-btn-sm', style: { marginRight: 6 }, disabled: Boolean(busy),
                      onClick: async () => {
                        const r = await runAction('materials.verify', { ref: matId, cred: 'high' }, '核实资料');
                        if (r.ok) { const res = await runAction('materials.list', {}, '刷新'); if (res.ok) setMaterials(res.data?.materials || []); }
                      },
                    }, '标为核实') : null,
                    confirmDel === matId
                      ? h('span', null, [
                        h('button', {
                          className: 'dw-btn dw-btn-sm dw-btn-danger', disabled: Boolean(busy),
                          onClick: async () => {
                            setConfirmDel(null);
                            const r = await runAction('materials.delete', { ref: matId }, '删除资料');
                            if (r.ok) { const res = await runAction('materials.list', {}, '刷新'); if (res.ok) setMaterials(res.data?.materials || []); }
                          },
                        }, '确认删除'),
                        h('button', { className: 'dw-btn dw-btn-sm', onClick: () => setConfirmDel(null) }, '取消'),
                      ])
                      : h('button', { className: 'dw-btn dw-btn-sm dw-btn-danger', disabled: Boolean(busy), onClick: () => setConfirmDel(matId) }, '删除'),
                  ]),
                ]);
              })),
            ])),
        ]);
      };

      const debateTextOf = (round) => {
        if (!round) return '';
        const content = round.content || round.speech || round.text || round.message || '';
        if (content) return String(content);
        if (Array.isArray(round.messages)) {
          const lastAssistant = [...round.messages].reverse().find(m => m.role === 'assistant' && m.content);
          if (lastAssistant) return String(lastAssistant.content);
        }
        return '';
      };

      const renderDebate = () => {
        if (!overview?.hasRoom) return h('div', { className: 'dw-empty' }, '请先选择或新建一个备赛房间。');
        const history = activeDebate?.history || [];
        return h('div', null, [
          h('div', { className: 'dw-card', style: { marginBottom: 14 } }, [
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } }, [
              h('span', { style: { fontWeight: 600 } }, '模拟开赛预设：'),
              ...[['quick', '快速 2 轮（一辩立论）'], ['standard', '标准 4 轮（一/二辩）'], ['full', '全真 8 轮（完整流程）']].map(([p, label]) =>
                h('button', {
                  key: p, className: 'dw-btn dw-btn-primary', disabled: Boolean(busy),
                  onClick: async () => {
                    setBusy(`模拟开赛（${label}，${mockMode ? '离线演示秒回' : '真实模型可能需 1–3 分钟'}）`);
                    try {
                      const r = await runAction('debate.run', { preset: p }, `模拟开赛 ${p}`);
                      if (r.ok) {
                        setActiveDebate(r.data?.debate || null);
                        const dl = await runAction('debate.list', {}, '刷新辩论列表');
                        if (dl.ok) setDebates(dl.data?.debates || []);
                      }
                    } finally { setBusy(''); }
                  },
                }, label)),
              busyBadge,
            ]),
            h('div', { className: 'dw-muted', style: { marginTop: 8 } },
              `模型辩手会先检索当前房间的共享资料（现有 ${room?.materials?.length ?? '—'} 条）再发言，并用 [S编号] 标注引用。` + (mockMode ? ' 当前为离线演示模式（发言含故意编造的 [S99] 用于展示校验）。' : '')),
          ]),
          debates.length > 0 ? h('div', { style: { marginBottom: 12, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } }, [
            h('span', { className: 'dw-muted' }, '历史场次：'),
            ...debates.slice(0, 8).map(d => h('button', {
              key: d.id, className: 'dw-btn dw-btn-sm',
              disabled: Boolean(busy),
              onClick: async () => {
                const r = await runAction('debate.show', { id: d.id }, '读取辩论详情');
                if (r.ok) setActiveDebate(r.data?.debate || r.data || null);
              },
            }, `${d.id}（${d.rounds || ''}轮 ${d.status === 'finished' ? '完成' : d.status || ''}）`)),
          ]) : null,
          !activeDebate
            ? h('div', { className: 'dw-empty' }, '还没有模拟辩论记录，点击上方预设开始第一场。')
            : h('div', null, [
              h('div', { className: 'dw-section-title' }, `场次 ${activeDebate.id}（共 ${history.length} 轮）`),
              history.map((r, idx) => {
                const sideLabel = String(r.position || r.side || '').startsWith('affirmative') ? '正方' : '反方';
                const posNum = String(r.position || '').split('_')[1] || '';
                const checks = r.citationCheck || r.citations || null;
                const txt = debateTextOf(r);
                return h('div', { key: r.round || idx, className: 'dw-speech' }, [
                  h('div', { className: 'dw-speech-side' }, [
                    h('span', null, `${sideLabel}${posNum ? posNum + '辩' : ''} · ${r.position || ''}`),
                    checks ? h('span', { className: 'dw-muted', style: { fontSize: 11 } },
                      typeof checks === 'object' ? `引用校验：${JSON.stringify(checks).slice(0, 80)}` : String(checks)) : null,
                  ]),
                  txt ? txt.slice(0, 6000) : h('div', { className: 'dw-mono' }, JSON.stringify(r).slice(0, 2500)),
                ]);
              }),
            ]),
        ]);
      };

      const renderReview = () => {
        const m = review?.latest?.metrics || null;
        const targets = { readiness: 80, evidenceCoverage: 60, searchedSuggestionRate: 60, prepCitationShare: 40, citationValidity: 90, argumentCoverage: 80, mechanismCoverage: 60, opponentHitRate: 50 };
        return h('div', null, [
          h('div', { className: 'dw-banner' }, [
            h('span', null, m ? `最新验证报告：综合落地分 ${m.composite}/100（报告数 ${review.reportsCount || 1}）` : '尚无验证报告（需先完成至少一场模拟开赛并点「运行培训验证」）'),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } }, [
              busyBadge,
              h('button', {
                className: 'dw-btn dw-btn-primary dw-btn-sm', disabled: Boolean(busy),
                onClick: async () => {
                  const r = await runAction('validate', {}, '培训验证');
                  if (r.ok) {
                    const rev = await runAction('review', {}, '复盘');
                    if (rev.ok) setReview(rev.data || null);
                  }
                },
              }, '运行培训验证 (validate)'),
              h('button', {
                className: 'dw-btn dw-btn-sm', disabled: Boolean(busy),
                onClick: async () => {
                  const r = await runAction('export.review', {}, '导出复盘');
                  if (r.ok) setNotice('复盘 Markdown 已导出到 workbench/out/');
                },
              }, '导出复盘 Markdown'),
            ]),
          ]),
          m ? h('div', { className: 'dw-cards' }, Object.keys(METRIC_LABELS).map(k => h('div', { key: k, className: 'dw-card' }, [
            h('div', { className: 'dw-card-title' }, [METRIC_LABELS[k], h('span', { key: 't' }, `目标 ≥ ${targets[k]}${RATIO_METRICS.has(k) ? '%' : ''}`)]),
            h('div', { className: 'dw-card-val' }, fmtMetric(k, m[k])),
            h(Bar, { value: RATIO_METRICS.has(k) ? m[k] * 100 : m[k], color: (RATIO_METRICS.has(k) ? m[k] * 100 : m[k]) >= targets[k] ? '#10b981' : '#f59e0b' }),
          ]))) : null,
          review?.actions?.length ? h('div', null, [
            h('div', { className: 'dw-section-title' }, '需要回补（低分项 → 动作）'),
            review.actions.map((a, i) => h('div', { key: i, className: 'dw-action-item' }, [
              h('div', null, [
                h('span', { style: { fontWeight: 600 } }, `${a.label}：${a.value}`),
                h('span', { className: 'dw-muted', style: { marginLeft: 8 } }, `(达标 ${a.target})`),
                h('div', { className: 'dw-muted', style: { marginTop: 4 } }, a.action),
              ]),
            ])),
          ]) : null,
          review?.suggestions?.length ? h('div', { className: 'dw-muted', style: { marginTop: 12 } }, review.suggestions.map((s, i) => h('div', { key: i }, '• ' + s))) : null,
          doctor ? h('div', { className: 'dw-card', style: { marginTop: 16 } }, [
            h('div', { className: 'dw-card-title', style: { fontWeight: 600, opacity: 1 } }, '环境自检 (doctor)'),
            h('div', { className: 'dw-muted' }, `运行模式：${doctor.mock ? '离线演示' : '真实模型'} · 模型：${doctor.model || '—'} · Key 来源：${doctor.keySource || '—'}`),
            h('div', { className: 'dw-muted' }, `数据文件：${doctor.dataFile || ''}`),
          ]) : null,
        ]);
      };

      const content = tab === 'overview' ? renderOverview()
        : tab === 'outline' ? renderOutline()
          : tab === 'materials' ? renderMaterials()
            : tab === 'debate' ? renderDebate()
              : renderReview();

      return h('div', { className: 'dw-root', 'data-plugin': MODULE_ID, 'data-testid': 'dw-panel' }, [
        header,
        tabBar,
        h('div', { className: 'dw-body' }, [...notices, content]),
      ]);
    }

    return MainPanel;
  }

  /** 左栏 16px 图标（SVG）：两个交错的辩论气泡 */
  function createSidebarIcon(React) {
    const h = React.createElement;
    return function SidebarIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, [
        h('path', { key: '1', d: 'M1.8 2.5A1.3 1.3 0 0 1 3.1 1.2h5.8a1.3 1.3 0 0 1 1.3 1.3v3.8a1.3 1.3 0 0 1-1.3 1.3H5l-2.3 1.9c-.4.3-1 .1-1-.4V2.5Z' }),
        h('path', { key: '2', d: 'M8.5 10.5c0-.7.6-1.3 1.3-1.3h2.9c.7 0 1.3.6 1.3 1.3v2.3c0 .5-.5.8-.9.5l-1.3-1h-2c-.7 0-1.3-.6-1.3-1.3v-.5Z' }),
      ]);
    };
  }

  /** 根据当前 locale 状态决定中英标签 */
  function makeLabelGetter(ctx, zhText, enText) {
    let currentZh = true;
    try {
      const loc = ctx.get ? ctx.get('locale') : null;
      if (loc) {
        const snap = loc.getSnapshot?.() || loc.snapshot || {};
        if (snap.active) currentZh = !String(snap.active).toLowerCase().startsWith('en');
      }
    } catch { /* 默认中文 */ }
    return () => {
      // 每次读取时按 document 语言或 locale 服务刷新
      let zh = currentZh;
      try {
        const loc = ctx.get ? ctx.get('locale') : null;
        const active = loc?.getSnapshot?.()?.active;
        if (active) zh = !String(active).toLowerCase().startsWith('en');
      } catch { /* ignore */ }
      return zh ? zhText : enText;
    };
  }

  /** 构造插件主体（React 由 factory 闭包传入，不存全局变量）。 */
  function makePlugin(React) {
    const SidebarIcon = createSidebarIcon(React);
    const MainPanel = createPanel(React);

    function apply(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {};
        const tagId = `${MODULE_ID}/panel.css`;
        if (document.querySelector(`style[data-plugin-css="${tagId}"]`)) return () => {};
        const style = document.createElement('style');
        style.setAttribute('data-plugin', MODULE_ID);
        style.setAttribute('data-plugin-css', tagId);
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => { try { style.remove(); } catch { /* ignore */ } };
      }, 'dsh-debate-workbench: panel styles');

      const getLabel = makeLabelGetter(ctx, '辩论备赛', 'Debate');
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 16,
        label: getLabel,
      }, SidebarIcon));

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        inject: () => ({}),
      }, MainPanel));
    }

    return {
      name: MODULE_ID,
      inject: ['slots'],
      apply,
      _test: { CSS, summarizeForAgent, PANEL_ID, fmtMetric },
    };
  }

  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({
      id: MODULE_ID,
      factory(require) {
        return makePlugin(require('react'));
      },
    });
  }
})();
