# 辩论备赛工作台（dsh-debate-workbench）

在 DeepSeek-Harness 里接入 debate-arena 的终端备赛工作台：输入框斜杠菜单 `/workbench`（常用动作列表）与 `/wb`（参数命令）、模型工具、内嵌技能以及插件详情页。

![辩论备赛工作台：两个交错的辩论气泡与备赛笔记](preview.svg)

它在 DSH 里提供这些入口，共用同一个工作台 CLI（`debate-arena/workbench/cli.js`）：

- **斜杠菜单 `/workbench`**（和 `/context` 一样，在输入框输入 `/` 就能看到中文标题「辩论备赛」+ 图标）：会在斜杠列表里展开常用备赛动作（总览 / 智能引导 / 生成提纲 / 生成检索建议 / 模拟开赛 / 培训验证 / 复盘 / 导出 / 环境自检），点选一项后会把对应的 `/wb …` 命令填入输入框，再按一次回车即执行并显示「命令」结果卡片。
- **参数斜杠命令 `/wb`**：Host 全局命令，用于传入任意工作台参数，例如 `/wb guide`、`/wb outline generate`、`/wb materials list`、`/wb --mock debate run --preset quick`（不带参数默认 `status`）。
- **技能入口 `/debate-workbench`**：在斜杠列表里选择或手动输入 `/debate-workbench`，会把一步步备赛的完整说明注入本轮对话，Agent 会跟着带你走。
- **模型工具 `debate_workbench`**：Agent 在对话里直接调用。参数 `args` 是工作台 CLI 参数数组，`mock:true` 追加 `--mock` 离线演示，`room` 追加 `--room` 临时指定房间。返回工作台文本输出（超长截断并提示）。

数据保存在 `debate-arena/backend/data/`（房间/资料/状态/模拟辩论/验证报告），导出在 `workbench/out/`；执行命令本身不消耗模型 token（只有生成提纲/检索建议/模拟开赛会调用模型）。

## 安装

> 注意：本插件是 **debate-arena 终端工作台的 DSH 接入壳**，业务逻辑与数据都在 `debate-arena` 仓库里。独立使用或从 GitHub 安装时，必须先在电脑上 clone 好 `debate-arena` 仓库，并通过配置 `repoRoot`（或环境变量 `DEBATE_ARENA_ROOT`）指向它。

1. 克隆 `debate-arena` 仓库（里面有 `workbench/cli.js`），需要 Node.js 22+（DSH 自带运行时也会自动适配）。
2. 在 DSH 里安装本插件（三选一）：
   - **插件页安装**：DSH **插件** 页 → **添加插件** → 选择本插件目录（或填写 GitHub 仓库地址 `https://github.com/WSZSD-Debug/dsh-debate-workbench`）；
   - **在会话里让 Agent 装**：调用 `plugin_manager` 工具，`action=install_bundle`，`target` 填插件目录绝对路径或 GitHub 仓库地址；
   - **终端命令**：`dsh plugin --profile desktop add https://github.com/WSZSD-Debug/dsh-debate-workbench`（桌面版建议在完全退出 DSH 后执行，或直接用前两种方式）。
3. 如果插件目录不在 `debate-arena/workbench/dsh-plugin/` 里面，必须告诉插件 `debate-arena` 仓库在哪：
   - 方法 A：在 profile 的 `cordis.patch.yml` 中给插件行加 `config.repoRoot`：

     ```yaml
     - id: debate-workbench
       name: dsh-debate-workbench
       config:
         repoRoot: 'E:/你的路径/debate-arena'
     ```

   - 方法 B：设置环境变量 `DEBATE_ARENA_ROOT` 指向仓库根目录。
4. 安装/更新后，在 **插件** 页把 `dsh-debate-workbench` **关闭再开启一次**（或重启 DSH），即可热加载 Host 命令、客户端斜杠菜单和技能，无需复制技能到 `~/.agents/skills/`。

## 常见使用方式

1. 在输入框输入 `/workbench`（或输入 `/wb guide`）并按回车，即可查看当前房间与下一步；也可以在斜杠列表里直接选「辩论备赛 · 智能引导」等动作。
2. 常用固定操作直接在面板里点；临时想加资料、换房间、切持方等需要带参数的操作，用 `/wb`：

   ```text
   /wb status
   /wb guide
   /wb room create "AI陪伴能缓解年轻人孤独" --side affirmative --format 华辩
   /wb materials add --title "第55次CNNIC报告" --content "摘录（引用前核对原文）" --url "https://www.cnnic.net.cn/" --type 统计数据 --need 1 --verified --cred high
   /wb debate run --preset quick
   /wb validate
   /wb review
   ```

3. 想一步步聊下来（例如让 AI 帮你打磨提纲、解释报告），直接输入 `/debate-workbench` 注入技能说明，或直接跟 Agent 说「用终端备赛工作台带我走一遍流程」。

- 没有模型 Key、或想先熟悉流程：命令加 `--mock`（如 `/wb --mock debate run --preset quick`），或让 Agent 调用工具时传 `mock:true`（离线演示，假模型+假搜索，秒回；演示发言故意带一个编造引用用于展示校验）。
- 真实模型生成提纲/开赛需要 30–120 秒；默认超时 10 分钟，超时会终止并把原因写进输出。
- 房间：`room list` 查看，`room use <序号|ID|邀请码>` 切换；`/wb --room <ID|邀请码> <子命令>` 只临时指定，不改当前房间。

## 依赖与边界

- 运行需要本机有 Node.js 22+（DSH 自带 Electron 以 `ELECTRON_RUN_AS_NODE=1` 方式运行子进程，无需额外 Node 安装）以及可用的 `debate-arena` 仓库（含 `workbench/cli.js`）。
- 工作台会读写 `debate-arena/backend/data/` 下的本地数据，并在调用真实模型/搜索时消耗相应 API 额度；`--mock` 不联网。
- 模型 Key 由工作台 CLI 自己读取（环境变量 / `backend/.env` / 本机 hermes 配置兜底），插件不读取、不缓存、不打印 Key；请勿在命令或对话里粘贴 Key。
- 不会启动 Web 服务或浏览器；不修改 `backend/src/prep/**`、`backend/src/realtime/**` 的既有职责。
- 限制：提纲、检索建议与模拟辩论发言都是模型草稿，数据和出处必须由用户核实；验证报告的 8 项指标是自动体检，不替代人工评委 rubric；模拟开赛为顺序发言，不含真实计时与自由辩抢麦。

