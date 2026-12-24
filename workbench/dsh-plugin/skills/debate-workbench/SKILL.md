---
name: debate-workbench
description: "在终端/DSH 里使用 AI 辩论竞技场的「终端备赛工作台」：从辩题出发，一步步完成设定辩题 → 生成/打磨论点提纲 → 证据检索建议与共享资料管理 → 用共享资料模拟开赛（模型辩手逐轮发言、引用校验） → 培训验证（8 指标报告） → 复盘与导出。用户提到「终端备赛」「备赛工作台」「模拟开赛」「培训验证」「复盘」「debate-arena 工作台」或在 DSH 里想一步步备赛时使用。run the debate-arena terminal workbench step by step: topic → outline → evidence/materials → simulated debate → validation → review."
---

# 终端备赛工作台（debate-arena workbench）

在 DSH 终端里用 `debate-arena` 仓库自带的 Node CLI 完成一场备赛闭环。不启动网站、不需要浏览器。

- 仓库根目录：`debate-arena/`（含 `workbench/cli.js`）。
- 详细命令与数据位置见 `workbench/README.md`。
- 你（Agent）负责：先看当前状态，再按流程一步步调用 CLI，把关键输出解释给用户；涉及生成/检索/开赛的耗时操作先提醒；不要把模型 Key 打印出来；不要编造证据或数据（工作台生成的提纲/检索词也只是待核实草稿）。

## 在 DSH 里怎么调用

- 安装了 `dsh-debate-workbench` 插件时（本仓库 `workbench/dsh-plugin/`），优先用模型工具 `debate_workbench`：参数 `args` 就是工作台 CLI 参数数组（不要带 `node workbench/cli.js`），例如 `["status"]`、`["guide"]`、`["outline","generate"]`、`["materials","add","--title","…","--content","…","--url","https://…","--need","1","--verified","--cred","high"]`、`["debate","run","--preset","quick"]`、`["validate"]`、`["review"]`。可选 `mock:true`（离线演示，秒回）、`room:"<房间ID|邀请码>"`（临时指定房间，不改当前房间）。工具返回工作台文本输出；拿不到工具时再用下面的 shell 命令。
- 用户有两种可视/指令入口：
  1. 点击 DSH **左侧栏的「辩论备赛」图标**打开备赛主面板（可新建/切换房间、查看五维得分与建议下一步、生成提纲、管理资料、模拟开赛、验证复盘，以及「让 AI 帮我推进」把状态发给当前会话）；
  2. 手动输入 `/wb [参数]`（默认 `status`）直接执行单条工作台命令并在会话里出命令卡片，如 `/wb guide`、`/wb --mock debate run --preset quick`；
  3. 输入 `/debate-workbench` 把本技能说明注入当前对话，由你（Agent）用 `debate_workbench` 工具一步步带用户完成。
- 没装插件、或在普通终端里：在 `debate-arena` 仓库根目录运行下面的 `node workbench/cli.js ...` 命令。
- 无论走哪种入口，命令都在仓库根目录执行（判定依据：存在 `workbench/cli.js`）；工具默认 10 分钟超时，生成/开赛超过 2 分钟时提醒用户可以等待或改用 `--mock` 先走通流程。

## 第 0 步：定位仓库与环境自检

命令必须在 `debate-arena` 仓库根目录执行（判断依据：存在 `workbench/cli.js`）。若当前目录不是，先 `cd` 到该仓库（或向用户确认路径）。

```powershell
node workbench/cli.js doctor
node workbench/cli.js status
```

`doctor` 会显示：运行模式（真实模型 / 离线演示）、模型名与地址、Key 来源（不显示 Key）、联网搜索是否配置、备赛数据文件、状态与导出路径、房间数。若没有可用 Key，只能运行确定性命令（`doctor` / `room` / `guide` / `outline show` / `materials` / `review` / `export` 等），或使用 `--mock` 离线演示；生成类命令会明确报错。联网搜索未配置时，`research` 会提示改用 `materials add` 手动补资料——这是正常的，不是故障。

## 第 1 步：选房间或建房间

```powershell
node workbench/cli.js room list
node workbench/cli.js room create "辩题" --side affirmative --format 华辩 --name "队名"
node workbench/cli.js room use <列表序号|房间ID|邀请码>
node workbench/cli.js room show
```

- `room create` 会自动把新房间设为当前房间。`--side` 取 `affirmative|negative|both`，`--format` 取 `华辩|新国辩|奥瑞冈|其他`，`--type` 取 `auto|value|policy`。
- 已有房间直接 `room use <序号>` 或 `room use <邀请码>`。默认身份为工作台成员 `m_workbench`；可用 `WORKBENCH_MEMBER_ID` / `WORKBENCH_MEMBER_NAME` 环境变量覆盖。旧 Web 版房间若成员 ID 不同，工作台会自动取房间首位成员作为当前身份。
- 需要临时在别的房间操作而不改当前房间：全局 `--room <房间ID|邀请码>`（放在命令前后均可）。

## 第 2 步：看智能引导，决定下一步

```powershell
node workbench/cli.js guide
node workbench/cli.js guide --compact
```

输出：就绪度（0–100）与等级（起步/成形/扎实/可上场）、5 维得分（辩题设定 10% / 拆题立论 30% / 资料证据 20% / 攻防质询 25% / 辩位演练 15%）、8 步进度（setup / outline / suggestions / research / clash / drill / share / validate）、建议下一步（`nextActions`）、待回答的引导问题、资料收集路线图（5 阶段）、培训技术动作卡（5 类辩位）、模考计划（3 轮 + 规则）。这是确定性计算，不调用模型，随时可看。

优先按 `nextActions` 的顺序推进；也可以直接说「跟随引导走下一步」让工作台在交互模式下自动列出建议项。

## 第 3 步：生成或打磨论点提纲

```powershell
node workbench/cli.js outline generate        # 真实模型，约 30–120 秒，会流式显示进度
node workbench/cli.js outline                 # 查看完整提纲
node workbench/cli.js outline arguments       # 只看论点树与证据需求覆盖
node workbench/cli.js outline opposing        # 只看预判对方与质询
```

提纲包含：定义与取位、主/备选判准 + 判准防御 + 对方判准与拆法、战场、论点树（主张/机制/逻辑链充分-必要-清晰/证据需求）、预判对方（论据/数据对冲与口径拆解/我方回应/优先级）、摸打结堵质询（stage/anchor/预期回答/追问/拉回/盘问对象）、底线口供 redLines、可让步项 concessions、辩位分工、模考计划。

- 生成失败（无 Key、网络、截断）时保留旧提纲并给出中文错误；可重试。`--mock` 使用离线假模型（秒回、演示内容）。
- 手工打磨：准备一个 JSON 补丁文件（字段同备赛 dossier：`definitions` / `criterion` / `arguments` / `opposingArguments` / `crossExamination` / `redLines` / `concessions` / `positionPlan` / `mootPlan` 等），运行 `outline patch --file patch.json`。
- 生成后记得回到 `guide` 看就绪度变化，再继续下一步。
- 提醒用户：提纲是模型草稿，数据与出处必须亲自核实，不能直接当作事实引用。

## 第 4 步：证据检索建议

```powershell
node workbench/cli.js suggestions generate    # 需先生成提纲；真实模型约 10–60 秒
node workbench/cli.js suggestions             # 列表：序号/状态/论点/需求/检索词数/关联资料数
node workbench/cli.js suggestions show 1      # 查看某条的全部检索词（正查 support / 反查 counter / 口径核实 verify）
```

每条建议包含三类检索词、来源优先级（官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论）、反面检索提示与核验提示。检索建议是「去哪找」的草稿，不是证据本身。

## 第 5 步：检索与共享资料管理

```powershell
# A. 有搜索 Key 时：按建议一键检索（结果写入共享资料并关联建议/需求）
node workbench/cli.js research --suggestion 1
# 或自由检索词
node workbench/cli.js research "2025 年中国人工智能 就业 报告"

# B. 无搜索 Key 或需要精确控制时：手动添加（同 URL 自动去重并补齐关联）
node workbench/cli.js materials add --title "标题" --content "摘录/要点（注明口径与引用限制）" --url "https://..." --type 统计数据 --tags "标签1,标签2" --need 1 --suggestion 1 --verified --cred high
node workbench/cli.js materials add --title "标题" --content "摘录/要点" --url "https://..." --need 1 --verified

# C. 关联、核实、查看与互动
node workbench/cli.js materials list --verbose
node workbench/cli.js materials show 1
node workbench/cli.js materials verify 2 --cred high
node workbench/cli.js materials link 2 --need 2 --suggestion 2
node workbench/cli.js materials like 2
node workbench/cli.js materials comment 2 "引用前核对原文与统计口径"
node workbench/cli.js materials delete 3
```

- 资料先「核实」再关联：`--verified --cred high|medium|low|unverified`；核实与关联会提升 `research` 维度与验证报告的相关指标。
- `--need <序号>` 关联证据需求（覆盖后 `outline` 中显示 `✓已覆盖`）；`--suggestion <序号>` 关联检索建议并把它置为「已检索」；`--argument <论点序号>` 关联论点。
- `--type` 合法值：`统计数据|学术研究|新闻事件|政策法规|典型案例|网页检索|其他`；别名（报告/政策/案例/数据/论文/新闻/网页…）会自动归一并提示。找不到分类时用「其他」。
- 同一 URL 重复添加不会新建，只会补齐关联并提示 duplicate。
- 检索词与资料必须真实、可追溯；不要编造 URL、数据或报告名。若用户给不出处，提醒「标注待核实，谨慎使用」。

## 第 6 步：模拟开赛（用共享资料）

```powershell
node workbench/cli.js debate run --preset quick      # 2 轮：正方一辩 → 反方一辩
node workbench/cli.js debate run --preset standard   # 4 轮：一/二辩立论与驳论（默认）
node workbench/cli.js debate run --preset full       # 8 轮：一至四辩完整流程
node workbench/cli.js debate list
node workbench/cli.js debate show [<ID>] [--full]
```

- 辩手是真实模型 Agent：每轮先 `search_library` 检索资料库（= 当前房间的共享资料，最多 20 条），未命中且联网可用时再 `web_search`（每轮最多 2 次），随后正式发言并用 `[S编号]` 标注来源；系统校验有效引用与编造/越界引用。
- 开赛过程流式输出：轮次/辩位标题、工具调用与摘要、发言文字（`chunk`）、轮末统计（字数/引用/工具次数）；完整记录保存到 `backend/data/workbench/debates/<ID>.json`。
- 开赛前若共享资料为空会提示；仍可开赛，但资料库为空意味着备赛资料引用占比等指标会很低——建议先补至少几条资料。
- 可中断：已完成的轮次会保留（状态 `partial`），之后可 `debate show` 查看；重新开赛会生成新 ID。
- 真实模型 8 轮全真约 27 秒（参考）；`--mock` 离线演示秒回，但内容为演示发言（并故意带 `[S99]` 展示校验）。
- 报告中提到的 `weak`/失败可重试；若模型调用报错，保留已完成轮次并给出 ID。

## 第 7 步：培训验证

```powershell
node workbench/cli.js validate                 # 用当前房间最近一场模拟辩论
node workbench/cli.js validate --debate <ID>   # 指定某场模拟辩论
```

输出验证报告（同时保存在房间的 `validationReports`，最多 20 份）：8 项指标（备赛就绪度、证据覆盖率、检索执行率、备赛资料引用占比、引用有效率、论点覆盖、机制举证覆盖、攻防预判命中率）、综合落地分（权重 20/15/10/20/15/5/5/10）、计数、论点/需求/预判命中/引用异常明细、系统建议。`validate` 会紧接着展示复盘视图。

把结果解释给用户时注意：这是「备赛 → 实战」的自动体检，不是裁判评分；启发式指标要结合教练/评委 rubric 人工复盘（见 `docs/training-validation.md`）。低分项对应可执行的备赛动作，而不是「刷分」。

## 第 8 步：复盘与导出

```powershell
node workbench/cli.js review                  # 完整复盘：指标环比、明细、低分项回补动作、系统建议、下一步、笔记
node workbench/cli.js review --short          # 精简（只看指标 + 回补动作，不展开明细）
node workbench/cli.js note "这一场暴露的问题：…"
node workbench/cli.js review --export         # 导出复盘 Markdown 到 workbench/out/
node workbench/cli.js export                  # 导出完整备赛文档 Markdown
```

- 有两份以上报告时 `review` 会显示与上一份的环比（如 `+8pt` / `（持平）`）。
- `review` 的「需要回补（低分项 → 动作）」把低分指标映射成下一步动作（补证据需求、核实资料、执行检索、重开赛等）；`review` 的「工作台下一步」来自 `guide.nextActions` 并附建议命令。
- 复盘笔记存在工作台状态里，按房间保存；每次复盘都会列出。
- 导出文件在 `workbench/out/`，文件名带时间戳与辩题/房间信息。

## 交互式菜单（用户想「一步步」时）

```powershell
node workbench/cli.js          # 无参数 → 交互菜单（推荐给用户直接操作）
node workbench/cli.js repl
```

菜单：`1 新建房间 / 2 选择或查看房间 / 3 智能引导 / 4 提纲 / 5 检索建议 / 6 共享资料 / 7 模拟开赛 / 8 培训验证 / 9 复盘与导出 / 0 跟随引导走下一步 / q 退出`。每一步操作完成后回到菜单，房间摘要行显示就绪度/资料数/报告数。你可以建议用户直接用交互菜单；在 DSH 里也可以由你代为逐条执行命令。

## 常见问题与恢复

| 现象 | 原因与处理 |
|---|---|
| `还没有选择备赛房间` | 先 `room create "辩题"` 或 `room use <序号|ID|邀请码>`；也可全局 `--room` |
| 生成报「模型调用出错 / 没有可用 API Key」 | 运行 `doctor` 看 Key 状态；可 `--mock` 离线演示，或在环境变量 / `backend/.env` 配置 `OPENAI_API_KEY` / `DEEPSEEK_API_KEY` |
| 提纲生成超时/截断 | 重试 `outline generate`；失败保留旧提纲。真实模型完整提纲约 30–120 秒 |
| `research` 返回未检索/`searchConfigured:false` | 未配置搜索 Key：用 `materials add` 手动补资料；不要因此卡住流程 |
| 验证报告分数很低 | 看 `review` 的「需要回补」：补资料 + 关联 `needId` + 核实 + 关联检索建议，再重开赛重验证；不要为了分数编造资料 |
| 模拟开赛中断/失败 | 已完成轮次会保留；`debate list` / `debate show <ID>` 查看；重新 `debate run` 生成新记录；`validate --debate <ID>` 可验证部分完成的辩论（无发言会被拒绝） |
| `--json` 输出 | 适合自动化：`node workbench/cli.js --json status` / `--json debate run --preset quick` 等；错误也以 JSON 对象输出（`{ error }`） |
| 数据/导出在哪里 | 见 `workbench/README.md` 的「数据与文件位置」；`backend/data/` 不进版本库 |

## 红线

- 不编造证据、数据、来源编号或链接；提纲/检索建议是待核实草稿，必须提醒用户亲自核实原始出处与口径。
- 不打印、不写入模型 Key 或搜索 Key；`doctor` 只显示来源。
- 不启动 Web 服务/浏览器（本工作台不需要；网站已停在这里，不做新网站）。
- 不修改 `backend/src/prep/**` 与 `backend/src/realtime/**` 的既有职责与解耦关系；工作台只做编排。
- 真实模型开销：`outline generate` / `suggestions generate` 会消耗 token（完整提纲约 6000–7000 tokens 输出），执行前可提醒用户；离线演示用 `--mock`。
