# AI 辩论竞技场 · 实时观战 + 独立备赛工作台

多个 LLM 辩手按华语辩论赛制轮流发言。每个辩手是一个**工具调用 Agent**：发言前自己决定是否检索资料库、是否联网搜索，发言中的事实用 `[S编号]` 标注来源，系统再校验引用是否真实存在。

在此基础上，本版本加入两块能力：

1. **实时对战与观战**：房间码 + 分享链接、SSE 实时直播、快照重连、主持控制、观众聊天/应援/投票、观战大厅。
2. **辅助辩手备赛（独立模块，v2 按六场培训逐字稿校准）**：5 维智能引导（含培训技术动作卡与模考计划）、自动生成论点提纲（判准防御/逻辑链/数据对冲/摸打结堵/底线让步/辩位分工/模考）、证据检索建议（正查/反查/口径核实）、房间/队伍维度共享资料、8 指标培训验证报告。备赛模块与竞技场解耦，互不干扰；通过「用备赛资料开赛」和「培训验证」两条显式单向链路衔接。
3. **终端备赛工作台（`workbench/`，新增，2026-12）**：不启动网站，在终端 / DSH 里从辩题出发一步步走完备赛——新建/选择房间 → 智能引导 → 生成/打磨提纲 → 证据检索建议与共享资料管理 → 用共享资料模拟开赛（模型辩手逐轮发言、引用校验）→ 培训验证 → 复盘（指标环比、低分项回补动作、笔记）与 Markdown 导出。复用同一套备赛模块与辩论引擎；`--mock` 可离线走通全流程。详见 [`workbench/README.md`](workbench/README.md)。
4. **DSH 插件 `dsh-debate-workbench`（`workbench/dsh-plugin/`，新增，2026-12）**：把工作台封装成 DeepSeek-Harness 插件/bundle——模型工具 `debate_workbench`、斜杠命令 `/workbench`、内嵌技能 `debate-workbench`（`/debate-workbench` 注入本轮对话）和插件详情页。在 DSH 里安装后即可一步步备赛，不用记 shell 命令。详见 [`workbench/dsh-plugin/README.md`](workbench/dsh-plugin/README.md)。

> 2026-12：Web 版（实时观战 + 网页备赛工作台）停在这里不再扩展；新需求转向终端工作台。
>
> **终端快速开始**（仓库根目录）：
> ```powershell
> node workbench/cli.js                  # 交互菜单：按数字一步步走
> node workbench/cli.js doctor           # 环境自检（模型/Key 来源/搜索/数据文件）
> node workbench/cli.js --mock repl      # 离线演示：不联网、不花钱
> ```
> 完整命令速查、数据位置与模拟开赛说明见 [`workbench/README.md`](workbench/README.md)。
>
> **在 DSH 里用（推荐）**：把 `workbench/dsh-plugin/` 用 DSH 的 **插件 → 添加插件** 安装（或让 Agent 调 `plugin_manager` 的 `install_bundle`），然后在会话输入框用 `/workbench` 动作菜单、`/wb` 参数命令、`/debate-workbench` 技能或工具 `debate_workbench`。安装与边界见 [`workbench/dsh-plugin/README.md`](workbench/dsh-plugin/README.md)，插件独立仓库见 `https://github.com/WSZSD-Debug/dsh-debate-workbench`。

技术栈：Node.js · Express · React · Vite · OpenAI 兼容 API（默认 DeepSeek）· SSE（Web 版）；终端工作台仅需 Node.js

> 文档：架构与解耦见 [`docs/architecture.md`](docs/architecture.md)；培训思路 → 能力 → 验证指标/评估方式（v2）见 [`docs/training-validation.md`](docs/training-validation.md)；六场逐字稿要点见 [`docs/training-transcript-digest.md`](docs/training-transcript-digest.md)；校准规格见 [`docs/calibration-spec.md`](docs/calibration-spec.md)；会议录像/逐字稿来源见 [`docs/meeting-training-notes.md`](docs/meeting-training-notes.md)。

## 界面预览

![备赛工作台入口](docs/screenshots/00-prep-entry.png)

| 备赛智能引导（独立模块） | 论点提纲自动生成 | 证据检索建议 |
|---|---|---|
| ![备赛智能引导](docs/screenshots/01-prep-guide.png) | ![论点提纲](docs/screenshots/02-prep-outline.png) | ![证据检索建议](docs/screenshots/03-prep-evidence.png) |
| **共享备赛资料（房间/队伍）** | **培训验证报告（竞技赛验收）** | **观战大厅（分享链接加入）** |
| ![共享资料](docs/screenshots/04-prep-materials.png) | ![培训验证](docs/screenshots/05-prep-validation.png) | ![观战大厅](docs/screenshots/06-arena-hall.png) |

| 实时观战（观众视角：直播/投票/应援/聊天） | 主持人控制台（准备中） | 主持人控制台（实时进行中） |
|---|---|---|
| ![实时观战](docs/screenshots/08-arena-live-viewer.png) | ![主持控制台](docs/screenshots/11-arena-host-ready.png) | ![主持实时](docs/screenshots/12-arena-host-live.png) |

> 截图由 `scripts/ui-smoke.js`（headless Edge + 真实前后端）自动生成，可复现。

## 功能

### 竞技场（实时对战 / 观战）
- **实时房间**：创建辩论即生成 6 位房间码与主持令牌（`hostToken` 只返回给创建者）。发言、工具调用、流式文字、引用校验通过 SSE 广播给所有观众；每轮结束广播 `state`，全程结束广播 `done`。
- **快照重连 / 中途加入**：任意时刻连接房间 SSE 都先收到完整 `snapshot`（历史发言 + 当前正在生成的发言片段 + 聊天/应援/投票/在线观众），刷新或断线重连不丢进度。
- **主持控制**：`下一轮` / `自动运行全部`；`hostToken` 鉴权；运行中重复控制返回 409；执行失败广播错误并恢复可重试。
- **观众互动**：实时聊天（最近 100 条、200 字、节流）、应援（正方/反方/精彩）、每轮投票（可改票，换轮重置）、在线观众数。
- **观战大厅**：房间列表（辩题/状态/轮次/在线人数/房间码）、输入昵称与房间码加入、`/?room=CODE` 分享链接直达；结束后仍可进入回看历史。
- **交互与韧性**：对战头图、轮次进度、当前发言方高亮、实时气泡（打字光标/已生成字数/工具步骤）、自动滚动与「回到最新」、移动端单列布局、断线提示与自动重连。
- 旧接口 `POST /api/debate/:id/next-round`、`/run-all` 的 SSE 输出保持兼容，并同时广播给房间订阅者。

### 备赛工作台（独立模块，按六场队内培训逐字稿校准 v2）
> 培训口径来自队内六场逐字稿（第一次集训 2–5、实战赛「薄暮流云 VS 长堤驳浪」）。要点摘要见 [`docs/training-transcript-digest.md`](docs/training-transcript-digest.md)，校准规格见 [`docs/calibration-spec.md`](docs/calibration-spec.md)。
- **智能引导（5 维 · 8 步）**：确定性诊断（不依赖模型），按「辩题设定 10% / 拆题立论 30% / 资料证据 20% / 攻防质询 25% / 辩位演练 15%」评分给出 readiness 与等级、8 步流程（设定→提纲→检索建议→检索覆盖→攻防质询→辩位演练→共享→验证）、智能下一步、针对缺失项的引导问题，以及按培训顺序（拆题定标→找一手资料→数据对冲与反面检索→攻防设计与底线→辩位分工与模考）的「资料收集路线图」。
- **培训技术动作卡 & 模考计划**：按逐字稿展示 5 类辩位卡——一辩「定义 + 判标 + 陈词」、二辩「质询 / 阐释 / 铺垫（攻击纰漏→摸底线→建共识→确认战场→留线索）」、三辩「摸打结堵」、四辩「打扫战场 + 逻辑总结 + 价值升华」、自由辩「弹药库 + 站起/让位规则」，每张含关键动作与常见坑；模考计划给 3 轮（定义判准共识 → 数据对冲与攻防预判 → 全真流程与计时）与规则（正赛前 ≥3 场、换对手/持方、记录问题回补、数据亲自核实）。
- **论点提纲自动生成**：模型按培训口径输出——定义（取位/边界）、判准（主/备选 + **判准防御** + **对方可能判准与拆法**）、战场、论点树（主张 + 机制 + **逻辑链自检：充分性/必要性/清晰性** + 证据需求）、预判对方（可能论据 + **数据对冲/口径拆解 counterData** + 回应）、**摸打结堵质询**（stage + 锚点 anchor + 预期回答/追问 + 拉回话术 pullBack + 建议盘问对象 target）、**底线口供 redLines** 与 **可让步项 concessions**、**辩位分工 positionPlan**、**模考计划 mootPlan**；价值辩/政策辩（需根解损）分叉；可重新生成，失败保留旧值；支持 Markdown 导出（含以上所有小节）。
- **证据检索建议（正查 / 反查 / 口径核实）**：按证据需求生成三类检索词——`support` 正查、`counter` 反查/数据对冲/反例、`verify` 口径核实（一手来源/年份/样本/指标）——并给出具体 query（含年份/机构/指标/地域）、来源优先级（官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论）、反面检索与核验提示；可一键调用后端搜索（博查 / Tavily）把结果写入共享资料并自动关联论点/需求/建议；未配置搜索时保留建议并提示手动添加；强调**数据须亲自核实，AI 不编数据**。
- **共享备赛资料（房间/队伍维度）**：邀请码加入同一备赛房间；共享资料池支持作者、来源链接、类型、标签、核实状态、点赞、评论、置顶、关联论点与证据需求；同 URL 去重；成员可共同维护。
- **培训验证（8 项指标）**：选择一场竞技场辩论，自动生成「培训落地」报告：readiness（5 维）、证据需求覆盖率、检索建议执行率、备赛资料引用占比、引用有效率、论点覆盖率、**机制举证覆盖率（mechanismCoverage，新增）**、攻防预判命中率与综合落地分（composite，权重 20/15/10/20/15/5/5/10）；附论点/需求/对方命中明细、口径说明与改进建议；历史报告留存；备注评委述票口径与人工 rubric。
- **一键开赛**：把共享资料作为普通材料带入竞技场（`origin: 'prep'`），不改变竞技场逻辑；备赛模块全程不参与实时对战。

### 原有核心能力（保留）
- **辩手 Agent**：Function Calling ReAct 循环，可调用 `search_library` / `web_search`；每轮最多搜索 2 次、最多 4 步，最后一步强制 `tool_choice: "none"`。
- **资料研究 Agent**：规划搜索词 → 联网搜索 → 只根据搜索结果整理材料，丢弃无真实来源的材料。
- **BM25 检索**：中文 bigram 分词 + 按来源限额检索；同 URL 只入库一次。
- **引用校验**：识别 `[S1]`、`[S1, S3]`、`【S2】` 等，对照资料库区分真实来源与编造编号。
- **上下文控制**：最近 6 条发言保留全文，更早的只保留开头。
- 8 个辩位、7 种风格模板、4v4/2v2 等赛制，支持单轮或自动跑完。

## 目录

```
backend/src
  realtime/roomHub.js      房间状态 / SSE 广播 / 快照 / 聊天 / 应援 / 投票 / 主持控制
  routes/rooms.js          房间公开 API、SSE、互动、控制
  routes/debate.js         创建（返回房间码）、旧 SSE 兼容 + 广播、DELETE 清理
  prep/                    备赛模块：房间/共享资料/引导（5 维+技术动作卡+模考计划）/提纲/检索建议/验证（8 指标）/导出/持久化
  routes/prep.js           /api/prep/*
  agent/ runAgent.js       工具调用循环（流式 tool_calls 拼接、错误回传、步数上限）
  agent/tools.js           search_library / web_search 工具定义与执行
  agent/citations.js       引用提取与校验
  rag/                     BM25 与资料库
  search/webSearch.js      博查 / Tavily 搜索 + 缓存
  services/                辩论引擎、辩题分析、资料研究 Agent
backend/test               node:test 测试（假模型；realtime.test.js / prep.test.js / 原有测试）
backend/scripts/dev-mock.js  离线演示：假模型 + 假搜索 + 后端
frontend/src
  arena/                   ArenaRoom / ArenaHall / 组件与样式（实时观战）
  prep/                    PrepWorkbench 及子组件（PrepCalibBlocks：技术动作卡/模考/逻辑链/质询阶段）、prepApi
  services/api.js          竞技场 API 封装
  App.jsx                  导航、会话/分享链接、备赛→开赛桥接
scripts/e2e-smoke.js        后端全链路冒烟（备赛 → 竞技场 SSE → 验证）
scripts/ui-smoke.js         集成 UI 冒烟（headless Edge + CDP；同时产出 docs/screenshots）
workbench/                  终端备赛工作台（不依赖 Web 服务）
  cli.js                    入口：交互菜单 / 单条命令；--mock 离线演示；--json 机器可读
  lib/runtime.js            编排：备赛服务 + 辩论引擎 + 本地状态/模拟辩论/复盘笔记
  lib/render.js             终端渲染（引导/提纲/资料/开赛/验证/复盘）
  lib/commands.js           命令实现（CLI 与交互菜单共用）
  lib/repl.js               数字菜单（跟随引导走下一步）
  dsh-plugin/               DSH 插件/bundle `dsh-debate-workbench`（模型工具 + /workbench 命令 + 内嵌技能 + 详情页）
    index.js                插件入口：注册 debate_workbench 工具、/workbench 命令、技能与系统提示段
    lib/workbench.js        仓库定位、参数校验、子进程执行、超时/取消、输出截断、工具/命令定义
    skills/debate-workbench/SKILL.md  内嵌技能（插件内唯一技能源；`/debate-workbench` 注入）
    locale/、docs/、icon.svg        插件页展示（中英文标题/描述、详情插图、图标）
    cordis.patch.yml        bundle patch：插入 debate-workbench 行
    test/                   node:test 测试（清单/元数据/参数/仓库定位/超时取消/mock 全流程）
    README.md               安装、用法、依赖与边界
  test/                     node:test 测试（mock 全流程、CLI 参数、边界、解耦）
  README.md                 命令速查、模拟开赛说明、数据位置、与 Web 版关系
docs/                       架构、培训验证、会议元数据+逐字稿摘要、校准规格、开发契约、界面截图
```

## 运行

需要 Node.js 22+。

```bash
cd backend && npm install
cd ../frontend && npm install
```

**离线演示（不需要任何 Key）**：

```bash
cd backend && npm run dev:mock     # 假模型和假搜索 + 后端，端口 3001
cd frontend && npm run dev         # http://localhost:5173
```

页面顶部模型选「自定义」，Base URL 和 Model ID 留空，API Key 随便填，请求就会走假模型。

演示路径：
1. 打开「备赛工作台」→ 创建备赛房间（可再开一个窗口用邀请码加入队友）→ 看智能引导（5 维评分 / 8 步 / 培训技术动作卡 / 模考计划 / 资料路线图）→ 生成论点提纲（判准防御、逻辑链自检、数据对冲、摸打结堵质询、底线让步、辩位分工、模考计划）→ 生成证据检索建议（正查/反查/口径核实）→ 一键检索/添加共享资料；
2. 点「用备赛资料开赛」进入竞技场房间 → 主持点「开始第一轮 / 自动运行全部」；另开标签页打开分享链接（`/?room=房间码`）或从「观战大厅」加入，体验实时发言、聊天、应援、投票；
3. 回备赛工作台「培训验证」选择该场辩论生成报告（8 项指标含机制举证覆盖；离线 mock 下备赛资料会作为 `[S1]` 被引用）。

**真实运行**：把 `backend/.env.example` 复制为 `backend/.env`，填入搜索 Key（[博查](https://open.bochaai.com) 或 Tavily），然后 `npm start`。大模型 Key 在页面顶部填写（或写进 `backend/.env` 的 `OPENAI_API_KEY`）。不填搜索 Key 时辩手只用资料库，材料由模型直接生成并标记为"未验证"。

**真实模型全流程演练（已执行）**：用真实 DeepSeek 与真实辩题「年轻人热衷于找搭子是一种社交降级」跑通「建房间 → 提纲 → 检索建议 → 共享资料 → 开赛（4 轮真实发言）→ 培训验证 → 导出」，结果与质量抽样见 [`docs/real-run/README.md`](docs/real-run/README.md)（报告、逐轮发言、验证报告、备赛手册均在 `docs/real-run/`）。复跑：`node scripts/real-run.js && node scripts/real-run-report.js`。

**数据**：备赛房间与共享资料默认落盘到 `backend/data/prep-state.json`（已 gitignore；`PREP_DATA_FILE` 可覆盖）；竞技场房间保存在内存，重启即清空。

## 测试

```bash
cd backend && npm test        # 55 个测试
node --test workbench/test/workbench.test.js   # 终端工作台测试（mock 全流程/CLI/边界/解耦；不联网）
node --test workbench/dsh-plugin/test/plugin.test.js   # DSH 插件测试（清单/元数据/参数/仓库定位/超时取消/mock 全流程）
node scripts/e2e-smoke.js     # 需先启动 npm run dev:mock；80 项断言（备赛→开赛→SSE→验证闭环）
node scripts/ui-smoke.js      # 需先启动 dev:mock + 前端 dev；headless Edge + CDP；36 项断言 + 截图
node scripts/real-run.js      # 需带真实 Key 启动后端；真实模型全流程演练（产出 docs/real-run/）
cd frontend && npm run build  # 生产构建
```

测试覆盖：
- 实时房间：创建/鉴权/SSE 快照与重连（含发言中途 live 恢复）、聊天/应援/投票、主持控制与冲突、出错恢复、旧 SSE 兼容、惰性建房、清理；
- 备赛模块（v2 校准）：房间/邀请码/权限、共享资料去重/核实/点赞/评论/删除、5 维 guide 精确评分、8 步与培训新字段（逻辑链/数据对冲/摸打结堵/底线让步/辩位分工/模考）对 framework/clash/drill 的精确影响、提纲生成与失败保留、**模型输出被截断（finish_reason=length）的自动重试与明确报错**、检索建议三类 query、一键检索（注入假搜索）、验证 8 指标精确断言（含 mechanismCoverage 与新权重）、**匹配时剔除辩题词与虚词 bigram**、导出新小节、旧数据兼容、持久化与损坏容错、mock 分支、解耦红线；
- 原有：流式 tool_calls 拼接、工具结果回传、步数限制、容错、搜索次数上限、BM25、引用校验、研究 Agent 丢弃无来源材料、旧接口端到端。
- 终端工作台（`workbench/test/workbench.test.js`）：mock 全流程闭环（建房间→提纲→检索建议→检索/手动资料/去重/核实/关联/点赞/评论→模拟开赛 2/4/8 轮→培训验证→复盘/环比/笔记→导出）、轮次预设解析、CLI 帮助/JSON/参数解析（布尔开关不吞值）、房间序号/ID/邀请码切换与 `--room` 临时覆盖、边界错误提示、解耦检查（`prep/**` 不引用 debateEngine/realtime/workbench）。
- DSH 插件（`workbench/dsh-plugin/test/plugin.test.js`）：bundle patch/导出/`files`、中英文 locale 与详情图、图标与预览 SVG 约束、技能 frontmatter 与正文、参数拆分/规范化、仓库定位回退、输出截断、`apply` 注册与释放（工具/技能/命令/系统提示段）、真实子进程 mock 全流程、超时与取消、`/workbench` handler 成功/失败路径。

## 已知局限

- 竞技场房间与事件只在内存：重启后端会丢失；无录像回放/归档；重连靠 snapshot，不做历史事件回放。
- 房间无账号体系：`hostToken` 与邀请码是演示级安全边界，不适合多租户公网部署。
- 备赛模块为单机 JSON 持久化；成员身份是本地生成的轻量 ID，无真实登录。
- 完整培训口径提纲的真实模型输出约 6000–7000 tokens，后端已把预算调到 8000（检索建议 6000）并在截断时自动重试一次；更小的模型或更长的共享资料仍可能触顶，届时会给出明确「被截断」提示并保留旧提纲。
- 验证指标（备赛资料引用占比、论点覆盖、机制举证覆盖、攻防预判命中）为关键词/来源匹配的启发式，需结合人工/评委 rubric；`mechanismCoverage` 只判机制关键词是否说出、不判机制正确；匹配已剔除辩题词与虚词 bigram，但同义改写仍可能漏判、个别关键词偶合仍可能误判。真实演练中 `argumentCoverage` 与 `mechanismCoverage` 仍可能偏高（正反方确实都在打这些点）。详见 [`docs/training-validation.md`](docs/training-validation.md)。
- 培训材料基于六场语音转写逐字稿（含转写噪点与未录制段），按语义提炼；讲义/修订版到位后可再校准（见 [`docs/meeting-training-notes.md`](docs/meeting-training-notes.md)、[`docs/training-transcript-digest.md`](docs/training-transcript-digest.md)）。
- 联网搜索只用引擎摘要，不抓网页全文；BM25 是词面匹配；引用校验只确认编号存在，不确认语义一致。
- 实时延迟与观看时长未做系统埋点；聊天不持久化（仅当前房间最近 100 条）。
- 模考计划为清单/检查点，不含自动计时与录音复盘。
- 终端工作台：单进程本地读写，无跨进程锁（与 Web 版同时写同一份 `prep-state.json` 时以最后一次保存为准）；模拟开赛为顺序发言，不含真实计时/自由辩抢麦与人工评委打分（仍用验证报告 + 人工 rubric）；DSH 插件默认链接安装本仓库 `workbench/dsh-plugin/`（改动插件代码后需重启 DSH 或重装才生效），工具/命令依赖本机有 Node.js 22+，不启动网站；真实模型 Key 兜底读取本机 hermes 配置（只读、不落盘），换机器需自行配置 `OPENAI_API_KEY` 或 `backend/.env`。
