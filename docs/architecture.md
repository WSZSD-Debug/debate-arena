# 架构说明：实时竞技场 + 独立备赛工作台

## 1. 总览

```
┌──────────────────────────── 浏览器（React + Vite） ────────────────────────────┐
│  App 壳（导航 / 模型配置 / 房间会话 / 分享链接 / 备赛→开赛桥接）                 │
│   ├─ 备赛工作台 PrepWorkbench（独立模块）                                      │
│   │     └─ /api/prep/*  ──→ 备赛域：房间 / 共享资料 / 引导 / 提纲 / 检索 / 验证   │
│   ├─ 辩题分析 / 赛制配置（原有能力）                                            │
│   ├─ 竞技场 ArenaRoom（主持 / 观众）  ─┐                                        │
│   └─ 观战大厅 ArenaHall              ─┼─→ /api/rooms/*（SSE 快照+广播）          │
│                                        └→ /api/debate/*（创建/旧 SSE/状态）      │
└────────────────────────────────────────────────────────────────────────────────┘

后端（Node.js + Express，内存房间 + JSON 持久化备赛数据）
  realtime/   房间 Hub：SSE 订阅、snapshot 重连、live 状态、聊天/应援/投票、主持控制
  prep/       备赛服务：房间/成员/共享资料/Dossier/引导/提纲/检索建议/验证/导出
  routes/debate.js + debateEngine + agent + rag + search   —— 原有辩论引擎与 Agent
```

**两条主链路**
1. **实时对战链路**：`POST /api/debate/create` 创建辩论+房间 → 主持人 `POST /api/rooms/:id/control` 触发后台回合 → 引擎事件经 `roomHub` 广播（SSE）→ 所有观众/主持人渲染同一份 `snapshot`+增量事件；观众聊天/应援/投票走 REST 后广播。
2. **备赛闭环链路**：创建/加入备赛房间 → 智能引导 → 自动生成论点提纲 → 生成证据检索建议 → 一键检索/手动添加共享资料（可按论点/证据需求关联）→ 「用备赛资料开赛」把共享资料带入竞技场 → 比赛后生成验证报告。

## 2. 解耦设计

| 边界 | 规则 |
|---|---|
| 代码依赖 | `prep/**` 不引用 `debateEngine`/`realtime`/`routes/debate`；`realtime/**` 不引用 `prep/**`；前端 `arena/**` 与 `prep/**` 互不引用。 |
| 运行时状态 | 竞技场房间只在内存；备赛房间持久化到 `backend/data/prep-state.json`。互不读写。 |
| 唯一桥接 | ① 前端 `App` 的 `onLaunchDebate`：把备赛共享资料作为普通 `materials`（`origin:'prep'`）传给 `POST /api/debate/create`；② 备赛「培训验证」读取一场辩论的公开 JSON，传给 `POST /api/prep/rooms/:id/validation`。两者都是显式、可选、单向的数据传递，不改对方状态。 |
| 故障隔离 | 备赛模块不可用时，竞技场创建/实时/旧接口照常工作；竞技场未启用时，备赛模块仍可独立完成资料、提纲、检索与导出。 |
| 鉴权 | 无账号体系（本地演示）：主持控制用 `hostToken`；备赛用本地 `memberId`+邀请码；观众用 `viewerId`。不要把它当多租户安全边界。 |

## 3. 竞技场实时通信

### 3.1 为什么用 SSE 而不是 WebSocket
- 观战的主要数据流是**服务端 → 多客户端广播**（发言、工具调用、聊天、投票、在线人数）；观众动作（聊天/应援/投票）走 REST 足够，不需要双向长连接。
- 复用现有 Express 与无依赖实现，浏览器 `EventSource` 自带断线重连与 `Last-Event-ID`；无需新增 npm 依赖。
- 若未来需要更低延迟的双向互动（如实时语音/协同编辑），可在同一 `roomHub` 事件模型上换 WebSocket，不影响 API 形状。

### 3.2 房间与快照
- 房间 id = debate id；创建时返回 6 位房间码与一次性 `hostToken`（只给创建者，不进入公共快照）。
- 任意时刻连接 `GET /api/rooms/:id/stream` 都先收到 `snapshot`（`debate` 状态 + 进行中的 `live` 片段 + 聊天/应援/投票/在线观众），随后接收带递增 `id` 的增量事件。因此**刷新/断线/中途加入**都能恢复到当前状态，无需补事件日志。
- 事件：`round_start` / `step_start` / `tool_call` / `tool_result` / `chunk` / `round_end` / `state` / `done` / `error` / `chat` / `reaction` / `poll` / `presence`。
- 心跳 15s；连接断开自动清理在线人数并广播 `presence`。
- 主持控制：`POST /api/rooms/:id/control` 校验 `hostToken`，后台执行回合并通过 SSE 广播；旧 `POST /api/debate/:id/next-round`、`/run-all` 保留原有 SSE 行为并同样广播给房间订阅者（兼容旧客户端/测试）。

### 3.3 互动
- 聊天：最近 100 条、200 字上限、同一观众 600ms 节流；服务端按 viewer 记录昵称。
- 应援：`affirmative` / `negative` / `applause` 计数；同观众同类型 300ms 节流。
- 投票：「第 N 轮你更看好谁」；`round_start` 时重置；同一观众可改票。
- 限制：房间在进程内，重启会丢；无历史回放归档（结束后的房间仍在内存时可看历史，直到服务重启/删除）。

## 4. 备赛工作台

### 4.1 核心能力
1. **资料收集引导（智能引导）**：确定性诊断，不依赖模型，随时可用。按 `setup / framework / research / clash` 四维评分（权重 0.15/0.30/0.30/0.25）给出 readiness 与等级；按缺失项生成「下一步」「引导问题」「资料收集路线图」（区分价值辩/政策辩与赛制）；引导跳到对应 tab。
2. **论点提纲自动生成**：调用模型（遵循队内方法论：价值辩判准→论点树→机制→证据需求→攻防/质询；政策辩需根解损），输出结构化 JSON 并规范化保存；可重新生成；支持 Markdown 导出。
3. **证据检索建议**：基于提纲的每个证据需求生成具体检索 query、来源优先级（官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论）、反面检索与核验提示；支持一键调用后端搜索（博查/Tavily）把结果写入共享资料并自动关联论点/需求/建议；未配置搜索时保留建议并提示手动添加。
4. **共享备赛资料（房间/队伍维度）**：邀请码加入；共享资料池（作者、来源链接、标签、类型、核实状态、点赞、评论、关联论点和证据需求、置顶）；按 URL 去重；「用备赛资料开赛」一键带入竞技场。
5. **培训验证**：读取一场竞技场辩论，按 [`training-validation.md`](./training-validation.md) 的指标生成报告，附口径、明细与改进建议。

### 4.2 数据与持久化（v2 培训校准）
- `PrepRoom`：房间/队伍；`members`；`materials`（共享资料）；`dossier`；`validationReports`。
- `dossier`（v2）：`definitions`、`criterion { main, alternatives, defense, opponentCriterion }`、`battlefields`、`arguments[] { id,title,claim,mechanism,logicChain{sufficiency,necessity,clarity},evidenceNeeds[],priority }`、`opposingArguments[] { …,counterData,response,priority }`、`crossExamination[] { id,stage(摸/打/结/堵),question,anchor,expectedAnswer,followUp,pullBack,target }`、`redLines[] { statement,why,pushBack }`、`concessions[] { item,exchangeFor,script }`、`positionPlan[] { position,focus,actions[],pitfalls[] }`、`mootPlan { rounds[{name,goal,tasks,checkpoints}], rules[] }`、`evidenceSuggestions[] { queries[{query,purpose,kind(support/counter/verify)}],sourcePriority,counterSearch,verificationTips,status,materialIds }`。旧房间缺新字段时在加载/序列化时补默认值（`withCompatDossier`），不破坏旧数据。
- `guide`（v2）：5 维（`setup 0.10 / framework 0.30 / research 0.20 / clash 0.25 / drill 0.15`）、8 步（`setup, outline, suggestions, research, clash, drill, share, validate`）、`trainingCards`（一/二/三/四辩/自由辩技术动作卡）、`drillPlan`（3 轮模考 + 规则）；`researchPlan` 5 阶段按培训顺序。
- `validation`（v2）：8 指标（新增 `mechanismCoverage` 机制举证覆盖；`argumentCoverage` 权重 5%、`mechanismCoverage` 5%）、`composite` 新权重。
- 默认落盘 `backend/data/prep-state.json`（`PREP_DATA_FILE` 可覆盖；已 gitignore）；写文件用同步原子写/临时文件替换；测试注入临时文件或内存模式，不污染真实数据。
- 序列化派生：`evidenceNeeds[].covered/materialIds`、`stats`、报告等由房间状态实时计算。
- 无模型 Key 时：引导（含技术动作卡/模考计划）、共享资料、导出、验证可用；提纲/检索建议需要模型（离线演示走 `npm run dev:mock` 假模型）。

### 4.3 模型提示词原则（v2 培训口径）
- 严格 JSON、字段固定、后端再做规范化（ID/默认值/长度上限、旧 ID 复用）；失败保留旧提纲并返回 502。
- **真实模型输出预算（2026-12 演练校准）**：完整培训口径提纲约 6000–7000 tokens，提纲 `max_tokens=8000`、检索建议 `6000`（原 4000 会中途截断）；`chatStream` 返回 `finish_reason`，`callJsonModel` 对 `finish_reason=length` 自动重试一次，仍截断则明确提示「输出达到长度上限被截断」并保留旧提纲。
- **验证匹配口径（2026-12 演练校准）**：关键字命中剔除辩题词（`room.topic` 词集）与含虚词的跨词 bigram；区分词 ≥2 个时需命中 ≥2 个，否则退回全量并需 ≥3 个；命中片段定位到命中词附近；论点明细附 `matchedKeywords`。
- 禁止编造具体数据/出处：提纲只写"需要什么证据"，检索建议给具体 query（含年份/机构/指标/地域）+ 核验方向；共享资料必须带来源链接与核实状态。
- 提纲必含：判准防御/对方判准、论点逻辑链三要求（充分/必要/清晰）、预判数据对冲、摸打结堵质询（阶段/锚点/拉回话术/对象）、底线口供与让步、辩位分工、模考计划。
- 检索建议每条需求含三类 query：`support` 正查 2–3、`counter` 反查/数据对冲 1、`verify` 口径核实 1。
- 输入控制：共享资料只取标题+摘要+URL（总长受限），避免 token 膨胀；已有判准/定义/逻辑链/质询/底线可作为增量参考。

## 5. 目录

```
backend/src/
  realtime/roomHub.js       房间状态/SSE/互动/快照
  routes/rooms.js           房间公开 API、SSE、聊天/应援/投票/主持控制
  routes/debate.js          创建房间、旧 SSE + 广播、控制复用
  prep/service.js           备赛领域服务（房间/资料/Dossier 规范化/引导/验证/持久化）
  prep/guide.js             5 维 readiness、8 步引导、培训技术动作卡、模考计划、资料路线图
  prep/prompts.js           outline / evidence-suggestions 提示词与规范化（培训口径）
  prep/validation.js        8 项验证指标（含 mechanismCoverage）与改进建议
  prep/export.js            备赛 Markdown 导出（含判准防御/逻辑链/摸打结堵/底线/分工/模考）
  prep/serialize.js         房间数据形状与兼容补齐（withCompatDossier）
  routes/prep.js            /api/prep/*
backend/test/               realtime.test.js / prep.test.js / 原有测试
backend/scripts/dev-mock.js 假模型（含备赛分支，培训口径演示数据）+ 假搜索 + 后端
frontend/src/
  arena/ArenaRoom.jsx, ArenaHall.jsx, arena.css
  prep/PrepWorkbench.jsx, PrepGuide.jsx, PrepOutline.jsx, PrepEvidence.jsx, PrepValidation.jsx,
       PrepCalibBlocks.jsx（技术动作卡/模考/逻辑链/质询阶段）, prepApi.js, prep.css
  services/api.js           竞技场 API 封装
  App.jsx                   壳/集成/桥接
docs/                       架构、培训验证、会议元数据+逐字稿摘要、校准规格、开发契约、截图
```

## 6. 运行与演示

```bash
# 后端（离线演示：假模型 + 假搜索 + 后端，端口 3001）
cd backend && npm.cmd install && npm.cmd run dev:mock
# 前端（端口 5173，代理 /api → 3001）
cd frontend && npm.cmd install && npm.cmd run dev
```

- 页面顶部模型选「自定义」，Base URL / Model ID 留空，API Key 随便填 → 请求走假模型（演示模式）。
- 真实运行：`backend/.env` 配置模型与搜索 Key（见 `.env.example`），顶部填模型/Key，`npm start`。
- 测试：`cd backend && npm.cmd test`（53 个）；`node scripts/e2e-smoke.js`（后端全链路，80 项断言）；`node scripts/ui-smoke.js`（headless Edge 集成 UI，36 项断言，产出 `docs/screenshots/`）；`node scripts/real-run.js`（真实模型全流程，需真实 Key，产出 `docs/real-run/`）与 `node scripts/real-run-report.js`；构建：`cd frontend && npm.cmd run build`。
- 演示路径：备赛工作台（创建房间 → 智能引导看 5 维/技术动作卡/模考计划 → 生成提纲（判准防御/逻辑链/摸打结堵/底线让步/分工/模考）→ 生成检索建议（正查/反查/口径核实）→ 一键检索/添加共享资料 → 用备赛资料开赛）→ 竞技场（主持控制/发言实时广播）→ 另开浏览器标签用房间码/观战链接加入 → 聊天/应援/投票 → 回备赛工作台生成验证报告（8 指标含机制举证覆盖）。
- 分享链接形如 `http://localhost:5173/?room=<房间码>`；刷新后本机会话会自动恢复（主持保留控制权，观众恢复观看身份）。

## 7. 已知局限

- 房间/事件在内存，进程重启丢失；无录像回放/归档。
- 无真实账号/权限；邀请码与 hostToken 是演示级安全。
- 备赛模型质量取决于所配模型；离线 mock 仅用于流程演示。
- 验证指标是关键词/来源匹配的启发式，非语义判定（`mechanismCoverage` 只判机制关键词是否说出、不判机制是否正确）；需结合人工 rubric（见 training-validation §5）。真实演练口径与结果见 `docs/real-run/README.md`：`argumentCoverage`/`mechanismCoverage` 可能接近 100%，评分主要靠资料环节与 `opponentHitRate` 区分；已剔除辩题词与虚词 bigram 降低虚高。
- 真实模型输出长度：培训口径长提纲约 6000–7000 tokens，已把预算调到 8000/6000 并支持截断重试；更小模型/更多共享资料仍可能触顶。
- 培训材料基于六场语音转写逐字稿（含转写噪点与未录制段），按语义提炼；讲义/修订版到位后需再校准（见 meeting-training-notes）。
- 实时延迟/观看时长未做系统埋点；聊天无持久化（仅当前房间最近 100 条）。
- 模考计划为清单/检查点，不含自动计时与录音复盘（可在后续迭代加模考记录）。
