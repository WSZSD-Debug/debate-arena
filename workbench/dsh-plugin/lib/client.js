/**
 * dsh-debate-workbench — 浏览器客户端半包。
 *
 * 让 `/workbench` 像 `/context`（上下文洞察）一样出现在输入框的斜杠列表里：
 *   - 用 `inputTriggers.registerSource` 注册 `/` 源 `workbench`（中文标题「辩论备赛」、说明、图标）；
 *   - 点选或输入 `/workbench` 回车时，在输入框上方打开动作菜单（纯 React，不依赖额外组件库）；
 *   - 选中动作后通过 `remote.commands.execute(sessionId, '/wb …')` 执行 Host 命令 `/wb`，
 *     结果以聊天里的「命令」卡片展示（命令生命周期写入会话记录，不消耗模型 token）；
 *   - 手输 `/wb <任意参数>` 由 Host 命令直接执行。
 *
 * 注意：本文件是手写浏览器产物，不使用 ESM import，直接走 `window.__ModuleLoader__.load`。
 * 图标使用内联 SVG（React createElement），避免依赖非 baseline 的图标包。
 */
(function () {
  const MODULE_ID = 'dsh-debate-workbench';

  /** 常用备赛动作（args 会拼接为 `/wb <args>` 执行）。 */
  const ACTIONS = [
    { id: 'status', label: '查看总览 status', desc: '当前房间、就绪度、资料与报告状态', args: 'status' },
    { id: 'guide', label: '智能引导 guide', desc: '5 维得分、8 步进度与建议下一步', args: 'guide --compact' },
    { id: 'room-list', label: '房间列表 room list', desc: '查看本机全部备赛房间', args: 'room list' },
    { id: 'outline-gen', label: '生成论点提纲', desc: '真实模型约 30–120 秒（草稿需核实）', args: 'outline generate' },
    { id: 'sug-gen', label: '生成检索建议', desc: '正查 / 反查 / 口径核实三类检索词', args: 'suggestions generate' },
    { id: 'mat-list', label: '共享资料列表', desc: '查看已收集资料与核实状态', args: 'materials list' },
    { id: 'debate-quick', label: '模拟开赛 · 快速 2 轮', desc: '一辩立论对辩，快速检验备赛', args: 'debate run --preset quick' },
    { id: 'debate-std', label: '模拟开赛 · 标准 4 轮', desc: '一/二辩立论与驳论（推荐演练）', args: 'debate run --preset standard' },
    { id: 'debate-full', label: '模拟开赛 · 全真 8 轮', desc: '一至四辩完整流程', args: 'debate run --preset full' },
    { id: 'validate', label: '培训验证 validate', desc: '8 指标报告与综合落地分', args: 'validate' },
    { id: 'review', label: '复盘 review', desc: '指标明细、低分项回补动作与下一步', args: 'review --short' },
    { id: 'export', label: '导出备赛文档 Markdown', desc: '导出完整备赛文档到 workbench/out/', args: 'export' },
    { id: 'doctor', label: '环境自检 doctor', desc: '模型 / Key 来源 / 搜索配置（不显示 Key）', args: 'doctor' },
  ];

  function IconProps(svgProps, ...children) {
    return Object.assign({
      width: 14,
      height: 14,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
    }, svgProps || {}, { children: children });
  }

  function createDebateIcon(React) {
    const h = React.createElement;
    return function DebateIcon() {
      return h('svg', IconProps({}, [
        h('path', { key: 'p1', d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3h7A2.5 2.5 0 0 1 16 5.5v5a2.5 2.5 0 0 1-2.5 2.5H8l-3.2 2.6c-.6.5-1.3.1-1.3-.6V5.5Z' }),
        h('path', { key: 'p2', d: 'M13 13.5A2.5 2.5 0 0 1 15.5 11H18a2.5 2.5 0 0 1 2.5 2.5v5c0 .7-.7 1.1-1.3.6L17 17.5h-2.5A2.5 2.5 0 0 1 12 15v-1.5Z' }),
      ]));
    };
  }

  /** 动作过滤（纯函数，供菜单与测试共用）。 */
  function filterActions(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return ACTIONS;
    return ACTIONS.filter(a => (a.label + ' ' + a.desc + ' ' + a.args).toLowerCase().includes(q));
  }

  /** 输入框上方动作面板：列出动作，支持搜索、↑/↓、Enter、Esc、点击外部关闭。 */
  function createOverlay(React, store, getLocale) {
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    return function WorkbenchOverlay(props) {
      const [open, setOpen] = useState(false);
      const [openSessionId, setOpenSessionId] = useState(null);
      const [query, setQuery] = useState('');
      const [active, setActive] = useState(0);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const cardRef = useRef(null);
      const inputRef = useRef(null);
      const propsRef = useRef(props);
      propsRef.current = props;

      useEffect(() => store.subscribe((next) => {
        setOpen(next.open);
        setOpenSessionId(next.sessionId || null);
        if (next.open) {
          setQuery('');
          setActive(0);
          setBusy(false);
          setError(null);
        }
      }), []);

      useEffect(() => {
        if (!open) return undefined;
        const t = setTimeout(() => { if (inputRef.current) inputRef.current.focus(); }, 20);
        return () => clearTimeout(t);
      }, [open]);

      useEffect(() => {
        if (!open) return undefined;
        const onDown = (ev) => {
          if (cardRef.current && ev.target instanceof Node && cardRef.current.contains(ev.target)) return;
          store.close();
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
      }, [open]);

      if (!open) return null;
      const currentSessionId = props.sessionId || (props.session && props.session.sessionId) || null;
      if (openSessionId && currentSessionId && openSessionId !== currentSessionId) return null;
      const lang = typeof document !== 'undefined' ? (document.documentElement.lang || '') : '';
      const zh = !lang || lang.toLowerCase().startsWith('zh');
      const copy = zh ? {
        title: '辩论备赛 · 选择一步执行',
        hint: '执行结果会显示为会话里的命令卡片',
        placeholder: '筛选动作，如 提纲 / 开赛 / 复盘…',
        empty: '没有匹配的动作',
        running: '正在运行，真实模型步骤请耐心等待…',
      } : {
        title: 'Debate Workbench · Choose an action',
        hint: 'Results appear as a command card in the session',
        placeholder: 'Filter actions, e.g. outline / debate / review…',
        empty: 'No matching actions',
        running: 'Running… real-model steps can take a minute.',
      };

      const rows = filterActions(query);
      const cur = Math.min(active, Math.max(0, rows.length - 1));

      const runAction = async (item) => {
        if (busy || !item) return;
        setBusy(true);
        setError(null);
        try {
          const p = propsRef.current || {};
          const sessionId = typeof p.sessionId === 'string' ? p.sessionId : (p.session && p.session.sessionId);
          const remote = store.getRemote();
          if (!sessionId || !remote || !remote.commands || typeof remote.commands.execute !== 'function') {
            throw new Error(zh ? '命令服务尚未就绪，请直接输入 /wb ' + item.args : 'Command service not ready; run /wb ' + item.args);
          }
          const line = '/wb ' + item.args;
          const res = await remote.commands.execute(currentSessionId, line, []);
          store.close();
          // command/execute 已写入会话命令事件；若执行失败则补一条可见提示
          if (res && res.ok === false) {
            const msg = res.error && (res.error.message || res.error.code);
            throw new Error(msg || 'command.execute failed');
          }
        } catch (e) {
          setBusy(false);
          setError(e && e.message ? e.message : String(e));
        }
      };

      const onKeyDown = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); store.close(); return; }
        if (ev.key === 'ArrowDown') { ev.preventDefault(); setActive((cur + 1) % Math.max(1, rows.length)); return; }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); setActive((cur - 1 + Math.max(1, rows.length)) % Math.max(1, rows.length)); return; }
        if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); void runAction(rows[cur]); return; }
      };

      const itemStyle = (isActive) => ({
        display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 6,
        cursor: 'pointer', fontSize: 13, lineHeight: '20px',
        background: isActive ? 'var(--dsw-alias-interactive-bg-hover, rgba(59,130,246,0.12))' : 'transparent',
        color: 'var(--dsw-alias-label-primary, inherit)',
      });

      return h('div', {
        ref: cardRef,
        'data-plugin': MODULE_ID,
        onKeyDown: onKeyDown,
        style: {
          position: 'absolute', bottom: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 50,
          maxWidth: 560, maxHeight: 360, display: 'flex', flexDirection: 'column',
          borderRadius: 10, overflow: 'hidden',
          background: 'var(--dsw-alias-bg-overlay, #ffffff)',
          boxShadow: 'var(--dsw-elevation-prominent, 0 8px 28px rgba(0,0,0,0.16))',
          border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.2))',
          color: 'var(--dsw-alias-label-primary, inherit)',
        },
      }, [
        h('div', { key: 'head', style: { padding: '8px 10px 2px', fontSize: 12, fontWeight: 600, opacity: 0.85 } }, copy.title),
        h('input', {
          key: 'search',
          ref: inputRef,
          type: 'text',
          value: query,
          disabled: busy,
          placeholder: copy.placeholder,
          onChange: (ev) => { setQuery(ev.target.value); setActive(0); },
          style: {
            margin: '6px 8px', padding: '6px 8px', fontSize: 12, borderRadius: 6, outline: 'none',
            border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.25))',
            background: 'transparent', color: 'inherit',
          },
        }),
        busy && h('div', { key: 'busy', style: { padding: '6px 12px', fontSize: 12, opacity: 0.75 } }, copy.running),
        error && h('div', { key: 'err', role: 'alert', style: { padding: '6px 12px', fontSize: 12, color: 'var(--dsw-alias-state-error-primary, #dc2626)' } }, error),
        h('div', { key: 'list', role: 'listbox', style: { overflowY: 'auto', padding: '0 4px 6px' } },
          rows.length === 0
            ? h('div', { style: { padding: '8px 10px', fontSize: 12, opacity: 0.6 } }, copy.empty)
            : rows.map((a, idx) => h('div', {
              key: a.id, role: 'option', 'aria-selected': idx === cur,
              onMouseEnter: () => setActive(idx),
              onMouseDown: (ev) => { ev.preventDefault(); void runAction(a); },
              style: itemStyle(idx === cur),
            }, [
              h('div', { key: 'l', style: { flex: '0 0 auto', fontWeight: 500 } }, a.label),
              h('div', { key: 'd', style: { flex: '1 1 auto', fontSize: 11, opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, a.desc),
            ]))),
        h('div', { key: 'foot', style: { padding: '4px 10px 6px', fontSize: 11, opacity: 0.5 } }, copy.hint),
      ]);
    };
  }

  const store = (() => {
    let state = { open: false, sessionId: null };
    const listeners = new Set();
    let remoteRef = null;
    return {
      get() { return state; },
      set(next) { state = next; for (const fn of Array.from(listeners)) fn(state); },
      openMenu(sessionId) { this.set({ open: true, sessionId: sessionId || null }); },
      close() { this.set({ open: false, sessionId: null }); },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      setRemote(r) { remoteRef = r; },
      getRemote() { return remoteRef; },
    };
  })();

  function createPlugin(React, locale) {
    function t(zh, en) {
      const l = typeof document !== 'undefined' ? (document.documentElement.lang || '') : '';
      return (!l || l.toLowerCase().startsWith('zh')) ? zh : en;
    }

    const apply = (ctx) => {
      // 1) 绑定 remote.commands（用于动作面板执行 /wb）
      ctx.inject(['remote'], (rctx) => {
        try {
          rctx.effect(() => {
            store.setRemote(rctx.remote);
            return () => { store.setRemote(null); };
          }, 'debate-workbench: remote binding');
        } catch (e) { /* 部分无 UI 载体无 remote */ }
      });

      const icon = createDebateIcon(React);

      // 2) `/` 源：和 dsh-context 一样，注册在 inputTriggers 上，名字为 workbench
      ctx.inject(['inputTriggers'], (ictx) => {
        try {
          const inputTriggers = ictx.get ? ictx.get('inputTriggers') : ictx.inputTriggers;
          if (!inputTriggers || typeof inputTriggers.registerSource !== 'function') return;
          ictx.effect(() => inputTriggers.registerSource({
            trigger: '/',
            name: 'workbench',
            order: 1,
            candidates: (session, req) => {
              if (req.position !== 'leading') return Promise.resolve([]);
              const q = String(req.query || '').trim().toLowerCase();
              if (q !== '' && !'workbench'.startsWith(q)) return Promise.resolve([]);
              return Promise.resolve([{
                name: 'workbench',
                label: t('辩论备赛', 'Debate Workbench'),
                icon,
                description: t('打开备赛动作菜单（提纲/资料/开赛/验证/复盘）', 'Open debate prep action menu'),
              }]);
            },
            onPick: (pick) => {
              const sid = pick && pick.session && pick.session.sessionId;
              store.openMenu(sid);
              // 消费掉输入框里的 /workbench token：用空串替换选中区间
              return { text: '' };
            },
            matchEnter: (session, line) => {
              if (String(line || '').trim() !== '/workbench') return Promise.resolve(undefined);
              store.openMenu(session && session.sessionId);
              return Promise.resolve('handled');
            },
          }), 'debate-workbench: /workbench slash source');
        } catch (e) {
          console.error('[dsh-debate-workbench] register slash source failed:', e);
        }
      });

      // 3) 输入框上方动作面板（inject 回调注入 sessionId）
      try {
        const Overlay = createOverlay(React, store, locale);
        if (ctx.slots && typeof ctx.slots.inject === 'function') {
          ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
            name: 'conversation.input.overlay',
            id: 'workbench-menu',
            order: 12,
            inject: (sessionId) => ({ sessionId }),
          }, Overlay));
        }
      } catch (e) {
        console.error('[dsh-debate-workbench] register overlay failed:', e);
      }
    };

    return { name: MODULE_ID, inject: ['slots'], apply };
  }

  // 浏览器/DSH 客户端模块加载器
  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({
      id: MODULE_ID,
      factory(require) {
        const React = require('react');
        const mod = { exports: {} };
        const built = createPlugin(React, null);
        mod.exports.apply = built.apply;
        mod.exports.inject = built.inject;
        mod.exports.name = built.name;
        mod.exports.ACTIONS = ACTIONS;
        mod.exports.filterActions = filterActions;
        mod.exports.store = store;
        return mod.exports;
      },
    });
  }
})();

