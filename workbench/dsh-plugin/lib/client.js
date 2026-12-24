/**
 * dsh-debate-workbench — 浏览器客户端半包（简化稳定版，不依赖自定义弹窗）。
 *
 * 目标：让 `/workbench` 在输入框斜杠列表里像 `/context` 一样可见好用，同时保证点选后 100% 能执行。
 * 做法：注册一个 `/` 触发源 `workbench`（source 名 = `workbench`，在菜单里单独一组「辩论备赛」），
 * 候选列表直接列出常用备赛动作；用户点选某个动作时，把对应的 `/wb <参数>` 文本填入输入框
 * （`onPick` 返回 `{ text: '/wb … ' }`，走 DSH 原生 `slash/input-insert-text` 管道），
 * 用户再按一次回车即由 Host 全局命令 `/wb` 执行并在会话里显示「命令」结果卡片。
 *
 * 为什么这样最稳：
 *   - 不依赖 overlay 弹窗挂载/组件初始状态；
 *   - 不依赖从 props 里猜 sessionId、也不依赖客户端 remote 服务注入；
 *   - 执行完全交给 Host `/wb` 命令（根 `ctx.commands.register` 全局注册），由 DSH 原生执行并渲染结果。
 * 手动传任意参数：直接输入 `/wb <参数>` 回车即可。
 */
(function () {
  const MODULE_ID = 'dsh-debate-workbench';

  /** 斜杠列表里直接展示的动作（点击后填入 `/wb <args>` 到输入框）。 */
  const ENTRIES = [
    { id: 'workbench', label: '辩论备赛 · 总览', desc: '查看当前房间、就绪度与下一步（status）', args: 'status' },
    { id: 'workbench-guide', label: '辩论备赛 · 智能引导', desc: '5 维得分、8 步进度与建议下一步（guide）', args: 'guide --compact' },
    { id: 'workbench-rooms', label: '辩论备赛 · 房间列表', desc: '列出本机全部备赛房间（room list）', args: 'room list' },
    { id: 'workbench-outline', label: '辩论备赛 · 生成论点提纲', desc: '真实模型约 30–120 秒（outline generate，草稿需核实）', args: 'outline generate' },
    { id: 'workbench-suggestions', label: '辩论备赛 · 生成检索建议', desc: '正查 / 反查 / 口径核实检索词（suggestions generate）', args: 'suggestions generate' },
    { id: 'workbench-materials', label: '辩论备赛 · 共享资料列表', desc: '查看已收集资料与核实状态（materials list）', args: 'materials list' },
    { id: 'workbench-debate-quick', label: '辩论备赛 · 模拟开赛（快速 2 轮）', desc: '快速检验备赛（debate run --preset quick）', args: 'debate run --preset quick' },
    { id: 'workbench-debate-std', label: '辩论备赛 · 模拟开赛（标准 4 轮）', desc: '一/二辩立论与驳论（debate run --preset standard）', args: 'debate run --preset standard' },
    { id: 'workbench-validate', label: '辩论备赛 · 培训验证', desc: '8 指标报告与综合落地分（validate）', args: 'validate' },
    { id: 'workbench-review', label: '辩论备赛 · 复盘', desc: '指标明细与低分项回补动作（review --short）', args: 'review --short' },
    { id: 'workbench-export', label: '辩论备赛 · 导出 Markdown', desc: '导出完整备赛文档（export）', args: 'export' },
    { id: 'workbench-doctor', label: '辩论备赛 · 环境自检', desc: '模型 / Key 来源 / 搜索配置（doctor）', args: 'doctor' },
  ];

  /** 根据输入的 query 过滤候选：支持匹配命令名、中文 label、args。 */
  function filterEntries(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return ENTRIES;
    // 输入 wb 时也允许匹配（方便输入 /wb 时看到动作列表，但纯 /wb 由 Host 命令处理）
    if ('wb'.startsWith(q) || 'workbench'.startsWith(q)) return ENTRIES;
    return ENTRIES.filter(e =>
      e.label.toLowerCase().includes(q)
      || e.desc.toLowerCase().includes(q)
      || e.args.toLowerCase().includes(q));
  }

  function apply(ctx) {
    ctx.inject(['inputTriggers'], (ictx) => {
      try {
        const inputTriggers = ictx.get ? ictx.get('inputTriggers') : ictx.inputTriggers;
        if (!inputTriggers || typeof inputTriggers.registerSource !== 'function') return;
        const lang = typeof document !== 'undefined' ? (document.documentElement.lang || '') : '';
        const zh = !lang || lang.toLowerCase().startsWith('zh');
        ictx.effect(() => inputTriggers.registerSource({
          trigger: '/',
          name: 'workbench',
          order: 1,
          showGroupTitle: false,
          candidates: (session, req) => {
            if (req.position !== 'leading') return Promise.resolve([]);
            const items = filterEntries(req.query).map(e => ({
              name: e.id,
              label: zh ? e.label : e.id,
              description: zh ? e.desc : e.args,
            }));
            return Promise.resolve(items);
          },
          onPick: (pick) => {
            const cand = pick && pick.candidate;
            const entry = ENTRIES.find(e => e.id === (cand && cand.name));
            if (!entry) return 'handled';
            // 把 `/wb <args>` 写进输入框（替换掉当前的 /workbench 片段），用户回车即可由 Host /wb 执行
            return { text: '/wb ' + entry.args + ' ' };
          },
          // 不接管 matchEnter：让 /wb ... 以及带参数输入走 DSH 原生 Host 命令裁决
        }), 'debate-workbench: /workbench slash menu');
      } catch (e) {
        console.error('[dsh-debate-workbench] register slash source failed:', e);
      }
    });
  }

  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({
      id: MODULE_ID,
      factory(require) {
        return { name: MODULE_ID, inject: [], apply };
      },
    });
  }
})();
