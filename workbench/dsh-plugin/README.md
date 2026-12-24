# 辩论备赛工作台（dsh-debate-workbench）

把工作台接入 DeepSeek-Harness：**像「画廊」一样，在左侧栏点开「辩论备赛」图标，中间主区域直接变成备赛面板**，一步步走完 辩题 → 提纲 → 资料 → 模拟开赛 → 培训验证 → 复盘 导出。不启动网站，不在输入框塞命令。

![辩论备赛工作台：两个交错的辩论气泡与备赛笔记](docs/preview.svg)

## 实机运行截图（DSH 桌面版实测）

| 总览与引导（5 维得分与建议下一步） | 验证与复盘（8 指标与回补建议） |
|---|---|
| ![总览与引导](docs/panel-overview.png) | ![验证与复盘](docs/panel-review.png) |

> 提示：如果左侧栏默认把「辩论备赛」收在「更多 (N)」折叠菜单里（与「画廊」默认行为一致），展开「更多」点一下「辩论备赛」右侧的图钉即可固定在左栏常驻。

## 入口一览

| 入口 | 用法 |
|---|---|
| **左栏主面板（推荐）** | 安装后左栏会出现「辩论备赛」图标（和「画廊」并排），点击后整个中间区域切换为备赛工作台面板（再点「对话」回到聊天）。 |
| **模型工具 `debate_workbench`** | 跟 Agent 对话时，模型直接调用该工具推进备赛；参数 `args` 为工作台 CLI 参数数组，支持 `mock:true` 与 `room`。 |
| **参数命令 `/wb`** | 想在聊天框里手输命令时用：`/wb`（默认 `status`）、`/wb guide`、`/wb outline generate`、`/wb --mock debate run --preset quick`，结果以「命令」卡片展示。 |
| **技能 `/debate-workbench`** | 注入第 0–8 步备赛说明，让 Agent 按步骤带着你走。 |

## 主面板功能

1. **顶部**：当前房间下拉切换器、`+ 新建房间`、**离线演示（`--mock`）开关**、刷新、`让 AI 帮我推进 →`（自动整理当前房间状态与最近操作，发给当前会话 Agent）。
2. **总览与引导**：辩题、持方/赛制、就绪度进度条、5 维得分卡片与建议下一步（点卡片直接跳转到对应处理页签）。
3. **论点提纲**：生成 / 重新生成提纲、查看定义判准与论点树（主张、机制、证据需求覆盖状态），支持展开原始 JSON。
4. **共享资料**：资料列表（标题、类型、可信度、核实状态），支持表单添加资料、一键标为核实、二次确认删除。
5. **模拟开赛**：一键跑快速 2 轮 / 标准 4 轮 / 全真 8 轮，按辩位展示模型发言；历史场次可回看。
6. **验证与复盘**：运行 `validate` 后展示 8 项指标横向得分条（对比达标线标色）、低分项回补建议，一键导出复盘 Markdown；附带 `doctor` 环境信息。

- 离线演示开关打开时，所有生成/开赛动作在**子进程**里以 `--mock` 执行（假模型 + 假搜索，秒回、不花钱、不污染 Host 主进程里的真实模型）。演示发言故意带一个编造的 `[S99]`，方便查看引用校验效果。

## 安装与配置

> 本插件是 DSH 接入层，实际业务逻辑在 [`debate-arena`](https://github.com/WSZSD-Debug/debate-arena) 仓库里（需本机已有该仓库，路径含 `workbench/cli.js`）。Node.js 22+。

1. **安装**
   - 若在 `debate-arena` 内使用：DSH **插件** → **添加插件** → 选 `<debate-arena>/workbench/dsh-plugin` 目录；或让 Agent 调 `plugin_manager`（`action=install_bundle`，`target` 为该目录绝对路径）。
   - 从 GitHub 独立仓库安装：填 `https://github.com/WSZSD-Debug/dsh-debate-workbench`。
2. **指定 debate-arena 仓库位置**（插件目录不在 `debate-arena/workbench/dsh-plugin/` 时必配）
   - 在 profile 的 `cordis.patch.yml` 设置：

     ```yaml
     - id: debate-workbench
       name: dsh-debate-workbench
       config:
         repoRoot: 'E:/你的路径/debate-arena'
     ```

   - 或设置环境变量 `DEBATE_ARENA_ROOT` 为该路径。
   - 注意：如果显式配置了 `repoRoot` 或 `DEBATE_ARENA_ROOT` 但路径无效，插件会报错提示修正，**不会静默去跑别的仓库**。
3. **重启 DSH 生效**
   因为插件声明了 `dsh.client`（浏览器模块图在启动时扫描）并注册了左栏插槽，**安装或更新后请完全退出并重新打开 DSH**，左栏就会出现「辩论备赛」。

## 数据与边界

- 数据文件在 `debate-arena/backend/data/`（`prep-state.json`、模拟辩论记录、验证报告），导出在 `workbench/out/`。面板和手输 `/wb` 操作的是同一份数据（面板每次读最新磁盘状态，写操作经串行队列与子进程原子替换落盘）。
- 模型 Key 由工作台自己从环境变量 / `backend/.env` / 本机配置读取；插件子进程默认剔除 GitHub/飞书等无关第三方 Token 环境变量，不打印 Key。
- 面板只调用白名单动作（建房间、切房间、生成提纲/检索建议、资料增删核实、模拟开赛、验证、复盘、导出、自检），不接受任意外部命令字符串；接口走 DSH 原生 `connection.fetch` 鉴权路由。
- 红线：提纲、检索建议与模拟发言都是模型草稿，数据与出处必须人工核实；验证报告是自动体检，不替代人工评委 rubric。

## 测试

```bash
npm test
# 插件不在 debate-arena 目录里时，设置 DEBATE_ARENA_ROOT 指向仓库可跑全部子进程用例；
# 不设该变量时自动跳过 2 个需要真实 CLI 的用例，其余照常通过。
```

本仓库中，`debate-arena` 的 `workbench/dsh-plugin/` 是**唯一开发源**；同步到独立插件仓库使用 `node scripts/sync-plugin.mjs <目标仓库路径>`（保留独立仓库 README）。
