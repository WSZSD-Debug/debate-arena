# 终端备赛工作台（debate-arena workbench）

在终端里从辩题出发，一步步走完备赛：**设定辩题 → 生成/打磨提纲 → 证据检索建议与共享资料 → 模拟开赛 → 培训验证 → 复盘与导出**。

- 不启动网站、不需要浏览器：一个 Node CLI，直接在 DSH 终端 / 任意 PowerShell / bash 里运行。
- 复用现有模块，不重写业务：`backend/src/prep`（房间、智能引导、提纲、检索建议、共享资料、验证、导出）与 `backend/src/services/debateEngine`（模型辩手逐轮发言、检索资料库、引用校验）。
- 备赛域与竞技场域保持解耦：工作台是编排层（`workbench/`），`prep/**` 不反向依赖辩论引擎、实时观战或工作台；两者只通过「共享资料带入模拟开赛」和「验证报告」桥接。
- 模拟开赛的辩手是真实模型 Agent：先 `search_library` 检索本场资料库（= 当前房间的共享资料），需要时联网搜索，发言用 `[S编号]` 标来源，系统校验每个引用是否真实存在。

> 之前的 Web 版（实时观战 + 网页备赛工作台）保持不变、停在这里；本目录是新增的终端入口，不影响现有前后端。

## 快速开始

在仓库根目录（`debate-arena/`）执行：

```powershell
# 0) 环境自检：看模型 / Key 来源 / 搜索 / 数据文件
node workbench/cli.js doctor

# 1) 建房间（也可先 room list 选已有房间 / room use <序号|ID|邀请码> 切换）
node workbench/cli.js room create "年轻人热衷于找搭子是一种社交降级" --side affirmative --format 华辩 --name "集训实战队"

# 2) 看智能引导：5 维得分、8 步进度、建议下一步、路线图、技术动作卡、模考计划
node workbench/cli.js guide

# 3) 生成论点提纲（真实模型约 30–120 秒；完整培训口径：定义/判准防御/战场/论点树+逻辑链/证据需求/预判+数据对冲/摸打结堵质询/底线让步/辩位分工/模考）
node workbench/cli.js outline generate

# 4) 生成证据检索建议（正查 support / 反查 counter / 口径核实 verify）
node workbench/cli.js suggestions generate

# 5) 检索或手动共享资料
node workbench/cli.js research --suggestion 1            # 需配置搜索 Key；未配置会明确提示
node workbench/cli.js materials add --title "中国互联网络发展状况统计报告（第55次）" --content "摘录/要点（引用前核对原文）" --url "https://www.cnnic.net.cn/" --type 统计数据 --need 1 --verified --cred high
node workbench/cli.js materials link 1 --suggestion 2    # 关联检索建议 → 建议置为已检索
node workbench/cli.js materials verify 1 --cred high
node workbench/cli.js materials list --verbose

# 6) 用共享资料模拟开赛（标准 4 轮 / 快速 2 轮 / 全真 8 轮）
node workbench/cli.js debate run --preset standard

# 7) 培训验证：生成 8 指标报告 + 综合落地分
node workbench/cli.js validate

# 8) 复盘：指标明细、低分项回补动作、系统建议、与上一份报告环比
node workbench/cli.js review
node workbench/cli.js note "对方用数量增长反驳质量下降，下一场要先追问深度关系占比。"
node workbench/cli.js review --export      # 导出复盘 Markdown 到 workbench/out/
node workbench/cli.js export               # 导出完整备赛文档 Markdown
```

### 交互式菜单（推荐首次使用）

```powershell
node workbench/cli.js            # 无参数 = 交互菜单
node workbench/cli.js repl       # 显式进入
```

菜单按流程给出数字选项：`1) 新建房间 2) 选择/查看房间 3) 智能引导 4) 生成/查看提纲 5) 证据检索建议 6) 管理共享资料 7) 模拟开赛 8) 培训验证 9) 复盘与导出 0) 跟随引导走下一步`。
`0) 跟随引导走下一步` 会读取当前房间的 `guide.nextActions`，只列出此刻最值得做的 1–5 件事，选一个自动执行——不知道下一步做什么时就用它。

### 离线演示（不联网、不花钱）

```powershell
node workbench/cli.js --mock room create "AI陪伴能缓解年轻人孤独"
node workbench/cli.js --mock outline generate
node workbench/cli.js --mock suggestions generate
node workbench/cli.js --mock debate run --preset quick
node workbench/cli.js --mock validate
node workbench/cli.js --mock review
```

`--mock` 使用 `backend/scripts/dev-mock.js` 的假模型与假搜索：步伐与真实模式一致（可走完整个闭环、产出报告与导出），但发言与提纲是演示内容，仅用于熟悉流程 / 无 Key 试跑 / 自动化测试。演示发言会故意带一个编造的 `[S99]`，用于展示引用校验与「引用有效率」扣分。

## 在 DSH（DeepSeek-Harness）中使用

工作台是普通 Node CLI，DSH 的终端 / shell 工具可直接运行 `node workbench/cli.js ...`（在 `debate-arena` 目录下）。
另外仓库自带 DSH 插件 **`dsh-debate-workbench`**（[`workbench/dsh-plugin/`](dsh-plugin/README.md)，独立仓库 [`WSZSD-Debug/dsh-debate-workbench`](https://github.com/WSZSD-Debug/dsh-debate-workbench)），把工作台接进 DSH：

| 入口 | 用法 |
|---|---|
| 斜杠菜单 `/workbench` | 在输入框输入 `/` 选「辩论备赛」（或输入 `/workbench` 回车），弹出备赛动作面板（总览 / 引导 / 提纲 / 检索建议 / 资料 / 模拟开赛 / 验证 / 复盘 / 导出），点选即在会话里出结果卡片 |
| 参数命令 `/wb` | Host 全局命令，传任意参数：`/wb`（默认 `status`）、`/wb guide`、`/wb materials list`、`/wb --mock debate run --preset quick` |
| 技能 `/debate-workbench` | 在 `/` 列表里选择（或输入 `/debate-workbench`），注入第 0–8 步备赛说明，Agent 一步步带你做 |
| 模型工具 `debate_workbench` | Agent 在对话里直接调用，参数 `args` 是工作台 CLI 参数数组（如 `["status"]`、`["guide"]`、`["outline","generate"]`、`["debate","run","--preset","quick"]`）；`mock:true` 离线演示，`room` 临时指定房间 |

安装（二选一，装到正在用的 profile，通常是 desktop）：

- 打开 DSH **插件** 页 → **添加插件** → 选择本仓库 `workbench/dsh-plugin/` 目录；或
- 在 DSH 会话里让 Agent 调 `plugin_manager`：`action=install_bundle`，`target` 填 `workbench/dsh-plugin` 的**绝对路径**（或独立仓库 URL，配 `repoRoot` 指向 `debate-arena`）。

本地目录按链接方式安装，插件通过相对位置找到仓库（无需复制）；安装后无需手动复制技能到 `~/.agents/skills/`。若未立即看到 `/workbench` 菜单，在 **插件** 页把 `dsh-debate-workbench` 关闭再开启一次（或重启 DSH）即可热加载。
`--mock`（工具 `mock:true`）仍可离线走通全流程；不启动任何 Web 服务。

> 不装插件也能用：在 DSH 会话里直接说「用终端备赛工作台帮我从辩题 X 走完备赛」，Agent 会按 `workbench/cli.js` 命令执行；`doctor` / `room list` / `guide` / `materials` / `review` 等不调用模型的命令随时可运行。插件只有桌面/Web 这类带 Host 与技能服务的 profile 才生效；headless profile 需自行安装。
> 插件安装、权限、依赖与限制详见 [`dsh-plugin/README.md`](dsh-plugin/README.md)。

## 命令速查

| 命令 | 作用 |
|---|---|
| `doctor` / `env` | 环境自检：运行模式、模型、Key 来源（不显示 Key）、搜索配置、数据/状态/导出路径、房间数 |
| `status` | 一屏总览：当前房间、就绪度、提纲/资料/检索/模拟辩论/验证报告状态、建议下一步 |
| `room list` / `room show` | 列出本机全部房间 / 查看当前房间 |
| `room create "辩题" [--name 队名] [--side affirmative\|negative\|both] [--format 华辩\|新国辩\|奥瑞冈\|其他] [--type auto\|value\|policy]` | 新建房间并设为当前房间 |
| `room use <序号\|房间ID\|邀请码>` | 切换当前房间（也可用全局 `--room <ID\|邀请码>` 临时指定，不写入状态） |
| `room join <邀请码> [--name 昵称]` | 以工作台成员身份加入房间 |
| `room set [--name ...] [--topic ...] [--side ...] [--format ...] [--type ...]` | 修改当前房间设定 |
| `guide [--compact]` | 5 维评分 + 8 步进度 + 下一步建议 + 引导问题 + 资料收集路线图 + 培训技术动作卡 + 模考计划（确定性计算，不调用模型） |
| `outline [show [--section 名称]]` | 查看提纲；`--section definitions\|criterion\|battlefields\|arguments\|opposing\|cross\|redlines\|plan\|suggestions` 只看某一节 |
| `outline generate` | 调用模型生成/重新生成完整提纲（失败保留旧提纲） |
| `outline patch --file <json>` | 用 JSON 补丁手工打磨提纲（字段同备赛 dossier：definitions/criterion/arguments/opposingArguments/crossExamination/redLines/concessions/positionPlan/mootPlan 等） |
| `suggestions [list]` | 列出检索建议（状态：待检索/已检索、检索词数、关联资料数） |
| `suggestions show <序号>` | 查看某条建议的全部检索词（正查/反查/核实）、来源优先级、反面检索与核验提示 |
| `suggestions generate` | 调用模型生成/重新生成检索建议（需先生成提纲） |
| `research [<检索词>] [--suggestion <序号>] [--argument <序号>] [--need <序号>] [--title <标题>]` | 联网检索并把结果写入共享资料；未配置搜索 Key 时明确提示改用手动添加 |
| `materials [list] [--verbose]` | 列出资料（核实状态/类型/可信度/关联需求/互动），`--verbose` 显示详情 |
| `materials show <序号>` | 查看单条资料详情（正文/链接/标签/关联/评论） |
| `materials add --title "..." --content "..." [--url "https://..."] [--type 统计数据\|学术研究\|新闻事件\|政策法规\|典型案例\|网页检索\|其他] [--tags "a,b"] [--need <需求序号>] [--argument <论点序号>] [--suggestion <建议序号>] [--verified] [--cred high\|medium\|low\|unverified]` | 添加共享资料并关联论点/证据需求/检索建议；同 URL 去重只补齐关联；资料类型别名（报告/政策/案例/数据…）自动归一并提示 |
| `materials verify <序号> [--cred ...]` | 标记已核实并设置可信度（`--unverify` 取消核实） |
| `materials link <序号> [--need <需求序号>] [--suggestion <建议序号>] [--argument <论点序号>]` | 把已有资料关联到论点/证据需求；关联检索建议会将其置为「已检索」 |
| `materials like <序号>` / `materials comment <序号> "内容"` / `materials delete <序号>` | 点赞 / 评论 / 删除（作者或队长） |
| `debate list` | 列出已保存的模拟辩论 |
| `debate run [--preset quick\|standard\|full] [--rounds N] [--time-limit 秒数] [--id ID]` | 用共享资料模拟开赛：`quick` 2 轮（一辩立论）、`standard` 4 轮（一/二辩）、`full` 8 轮（一至四辩）；流式显示发言、工具调用、引用校验；每轮结束保存，可中断续看 |
| `debate show [<ID>] [--full]` | 查看最近/指定模拟辩论的发言与引用 |
| `debate use <ID>` | 把指定模拟辩论设为当前房间最近辩论 |
| `validate [--debate <ID>]` | 生成培训验证报告（8 指标 + 综合落地分 + 逐项明细 + 建议），并展示复盘 |
| `review [--short] [--export]` | 复盘：指标环比、论点/需求/预判/引用明细、低分项回补动作、报告原文建议、下一步、笔记；`--export` 导出复盘 Markdown |
| `note "内容"` | 追加复盘笔记 |
| `export [--review]` | 导出完整备赛文档 Markdown（默认）或复盘 Markdown（`--review`） |
| `repl` | 交互式菜单（等同无参数运行） |
| `help [命令]` | 帮助（`help room` / `help materials` / `help debate` / `help outline` / `help review`） |

全局选项：`--mock` 离线演示、`--json` 机器可读、`--no-color` 关颜色、`--room <ID|邀请码>` 临时指定房间、`-h/--help`。

### 序号引用规则

命令行里凡是接受「资料 / 论点 / 证据需求 / 检索建议」的地方，都可以写**列表序号**（从 1 开始，按 `materials` / `outline` / `suggestions` 显示的顺序）或 **ID / 唯一前缀**（如 `mat_b34e46b4b6`、`arg_59bd729d`、`need_75d2bf8f`、`sug_b918ac20`）。`outline` 里的论点序号与 `suggestions` 序号都可直接用。

## 模拟开赛说明

- **资料库**：把当前房间的共享资料（最多 20 条）作为辩论资料库带入，`origin: 'prep'`，因此发言中的 `[S1]`… 引用可直接对应备赛资料，验证报告的「备赛资料引用占比」才有意义。
- **辩手**：按预设逐轮运行 `debateEngine`，每轮一个辩位（`affirmative_1`…`negative_4`）；模型先 `search_library` 检索资料库，未命中且联网搜索可用时再 `web_search`（每轮最多 2 次），最后给出正式发言并用 `[S编号]` 标注来源。
- **引用校验**：系统解析发言里的 `[S1]` / `[S1, S3]` / `【S2】`，对照资料库区分有效引用与编造/越界引用（演示模式故意出现 `[S99]`）。
- **记录**：保存至 `backend/data/workbench/debates/<ID>.json`（可用 `WORKBENCH_HOME` 覆盖）；中断时已完成的轮次保留，状态可能为 `partial`。
- **模型配置**：真实模式使用 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `DEFAULT_MODEL`（环境变量或 `backend/.env`）；若都未配置，会兜底读取本机 hermes 的 `DEEPSEEK_API_KEY`（`%LOCALAPPDATA%\hermes\.env`，只读、不打印、不落盘）。`--model` / `--baseURL` 可临时覆盖模型名/地址。
- **联网搜索**：沿用现有 `webSearch.js`（`SEARCH_PROVIDER=bocha|tavily` + 对应 Key）；未配置时 `research` 明确返回「未配置」并提示手动添加，模拟开赛的辩手只检索资料库。
- **耗时参考**（真实 DeepSeek，2026-12）：提纲约 33 秒、检索建议约 22 秒、8 轮全真模拟开赛约 27 秒、验证 <1 秒。

## 数据与文件位置

| 内容 | 默认位置 | 覆盖方式 |
|---|---|---|
| 备赛房间/资料/提纲/验证报告 | `backend/data/prep-state.json`（与 Web 版共享） | `PREP_DATA_FILE`（`:memory:` 为纯内存） |
| 工作台状态（当前房间、身份、最近辩论、复盘笔记） | `backend/data/workbench/state.json` | `WORKBENCH_STATE_FILE` / `WORKBENCH_HOME` |
| 模拟辩论记录 | `backend/data/workbench/debates/<ID>.json` | `WORKBENCH_DEBATES_DIR` / `WORKBENCH_HOME` |
| 导出 Markdown | `workbench/out/` | `WORKBENCH_OUT_DIR` |
| 工作台成员身份 | 默认 `m_workbench` / 姜霖钢 | `WORKBENCH_MEMBER_ID` / `WORKBENCH_MEMBER_NAME` |

`backend/data/` 在 `.gitignore` 中，房间、状态、辩论记录与导出都不进版本库。真实 Key 永远不写入上述文件或日志。

## 与 Web 版的关系

- **相同**：同一套房间数据（`prep-state.json`）、同一套引导/提纲/检索建议/资料/验证逻辑、同一份验证报告口径（8 指标 + composite + 权重 20/15/10/20/15/5/5/10）。
- **不同**：终端工作台不启动 Express/Vite，不涉及实时观战房间（SSE、观战大厅、投票/应援）；「模拟开赛」直接在进程内调用 `DebateEngine`，不需要后端 HTTP 服务，也不产生观战房间。
- 终端工作台与 Web 版可同时使用同一份备赛数据；但如果同时写入，以最后一次保存为准（未做跨进程锁）。

## 测试

```powershell
node --test workbench/test/workbench.test.js
node --test workbench/dsh-plugin/test/plugin.test.js   # DSH 插件（清单/元数据/参数/仓库定位/超时取消/mock 全流程）
cd workbench/dsh-plugin && npm test                    # 等价于上一行（在插件目录内）
```

覆盖：mock 全流程闭环（建房间→提纲→检索建议→检索/资料/去重/核实/关联/点赞/评论→模拟开赛→验证→复盘/环比/笔记→导出）、轮次预设解析、CLI 帮助/JSON/参数解析（布尔开关不吞值）、房间序号/ID/邀请码切换与 `--room` 临时覆盖、各类边界错误提示、解耦检查（`prep/**` 不引用 debateEngine/realtime/workbench）；插件测试另覆盖 bundle patch/导出/元数据/图标/详情图、技能解析、参数拆分与规范化、仓库定位、输出截断、`apply` 注册与释放、子进程 mock 全流程、超时/取消与 `/workbench` handler。

## 设计约定

- **单一实现**：所有逻辑在 `workbench/lib/runtime.js`（编排 + 持久化）与 `workbench/lib/render.js`（渲染）；`commands.js` 是 CLI 命令层；`repl.js` 是数字菜单；`cli.js` 是入口。交互菜单的每个动作都调用 `runCli`，与单条命令行为完全一致。
- **不重复业务规则**：就绪度、评分、需求覆盖、验证指标全部来自 `backend/src/prep`；模拟开赛的 Agent 循环、检索与引用校验全部来自 `backend/src/services/debateEngine` 与 `backend/src/agent/*`。
- **失败可恢复**：模型生成失败保留旧提纲/旧建议；模拟开赛失败保留已完成轮次；所有错误统一中文消息与可执行提示（如缺 Key、未配置搜索、缺房间/提纲/辩论）。
- **不打印/不落盘 Key**：`doctor` 只显示 Key 来源；`--json` 输出也不包含 Key。
