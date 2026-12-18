# 开发契约（Agent Teams 并行开发用）

> 项目根目录：`E:\05_个人\姜霖钢\AI项目\debate-arena`
> 本文件是并行开发的唯一接口约定。实现可以补充字段，但**不要改掉/改名**以下约定的路径、字段与事件名；如确需变更，先通知 Lead。
> 运行命令：后端 `npm.cmd test` / `npm.cmd run dev:mock`；前端 `npm.cmd run build`（PowerShell 下 `npm.ps1` 被执行策略拦截，请用 `npm.cmd`）。

## 0. 总体架构与解耦红线

```
backend/src/
  realtime/        + routes/rooms.js     竞技场实时通信（观战/聊天/投票/应援/主持控制）  ← 实时对战域
  prep/            + routes/prep.js      备赛辅助（资料引导/提纲/检索建议/共享资料/验证）  ← 备赛域
  routes/debate.js, services/debateEngine.js, agent/, rag/, search/, services/aiService.js
frontend/src/
  arena/          ArenaRoom.jsx, ArenaHall.jsx, arena.css
  prep/           PrepWorkbench.jsx, prepApi.js, prep.css
  services/api.js 竞技场 API
  App.jsx         Lead 负责壳与集成
```

**解耦红线**
- `backend/src/prep/**` 不得 require `services/debateEngine`、`realtime/**`、`routes/debate`；只能复用通用基础设施：`services/aiService`、`search/webSearch`、`utils/json`、`utils/sse`、`agent/*`（可选）。
- `backend/src/realtime/**` 不得 require `prep/**`。
- 前端 `arena/**` 不得 import `prep/**`；`prep/**` 不得 import `arena/**`。两者都只依赖各自 api 文件；`App.jsx` 负责顶层拼装与"备赛资料 → 开赛"显式桥接（由 Lead 实现）。
- 备赛模块可独立使用；竞技场不依赖备赛模块即可完整运行。
- 运行时共享状态互不引用：备赛数据持久化到 `backend/data/prep-state.json`（gitignore）；竞技场房间只存内存。

**鉴权约定**：无账号体系，本地演示级。备赛用 `memberId` + `memberName`（前端 localStorage 生成）；竞技场主持人用创建时返回的 `hostToken` 控制回合；观众用 `viewerId`（服务端 join 时生成）。

---

## 1. 竞技场实时通信（Owner: realtime-backend）

### 1.1 目标
- 现有 `POST /api/debate/:id/next-round`、`/run-all` 的 SSE 行为保持兼容；同时把事件广播给同一房间的所有订阅者。
- 新增房间/观战/互动/主持控制 API，见下。**SSE 实现，不新增 npm 依赖**。
- 重连：任意时刻连接 `stream` 都先收到完整 `snapshot`（含当前实时发言片段），然后接收增量事件。浏览器 `EventSource` 自带重连即可（服务端每条事件带 `id: <seq>`）。
- 房间状态：`rooms` 以 debateId 为主键；未创建房间的历史 debate 访问房间接口时惰性建房间（用 state 的 topic/rounds）。

### 1.2 `POST /api/debate/create`（修改现有）
响应在原有 `{ success: true, debate }` 基础上增加：
```json
{ "room": { "id": "<debateId>", "code": "ABC123", "hostToken": "<32位hex>" } }
```
- `code`：6 位大写字母+数字（去掉易混字符均可），全局唯一。
- `hostToken`：`crypto.randomBytes(16).toString('hex')`。**不要**出现在 `GET /api/rooms...`、snapshot、debate 序列化等公共响应中。
- 创建房间时记录 `topic`、`totalRounds`、`hostToken`、`createdAt`。`code` 允许通过 `?code=` 显式指定（测试方便），非法/冲突则自动生成。

### 1.3 房间公开接口
- `GET /api/rooms` → `{ rooms: [{ id, code, topic, status, currentRound, totalRounds, viewerCount, createdAt }] }`（按 createdAt 倒序，`status` 取 engine 实时状态；房间不存在/已删则跳过）。
- `GET /api/rooms/:roomId` → `{ snapshot }`，404 `{ error }`。
- `POST /api/rooms/join` body `{ code, name }` → 200 `{ session: { roomId, code, viewerId, name, topic }, snapshot }`；404 `{ error: '房间不存在' }`。`name` trim 后 1–20 字，缺省「观众」；`viewerId = 'v_' + random`。加入时登记 viewer（若 viewer 已存在仅更新名字）。
  - `code` 也允许直接传 roomId（兼容）。
- `GET /api/rooms/:roomId/stream?viewerId=&name=` → SSE。
  - 响应头：`Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache, no-transform`、`Connection: keep-alive`、`X-Accel-Buffering: no`；先写 `retry: 3000\n\n`。
  - 连接后立即发送 `event: snapshot`，`id: <seq>`，data 见 1.4。
  - 每 15s 写注释心跳 `: ping\n\n`；`req.on('close')` 清理连接；viewer 无连接后从在线列表移除并广播 `presence`。
  - 若 query 无 `viewerId`，服务端生成一个临时 viewerId（计入在线人数）。
- `POST /api/rooms/:roomId/chat` body `{ viewerId, name, text }` → `{ ok: true, chat }`；广播 `chat` 事件。文本 trim 1–200 字；同一 viewer 600ms 内最多 1 条，超限 429 `{ error }`。仅保留最近 100 条。`name` 优先用该 viewer 已登记名字。
- `POST /api/rooms/:roomId/reaction` body `{ viewerId, type }`，type ∈ `affirmative | negative | applause` → `{ ok: true, reactions }`；广播 `reaction` 事件 `{ reactions, type }`。每人每次 +1；同一 viewer 300ms 内同 type 只计一次（简单节流）。
- `POST /api/rooms/:roomId/vote` body `{ viewerId, choice }`，choice ∈ `affirmative | negative` → `{ ok: true, poll }`；广播 `poll` 事件 `{ round, affirmative, negative, total }`。同一 viewer 可改票（计数随之变化）。`poll.round`：初始 1；每次 `round_start` 重置为该轮轮次并清空票。
- `POST /api/rooms/:roomId/control` body `{ action: 'next' | 'run-all', hostToken }`：
  - `hostToken` 不匹配 → 403 `{ error: '无主持权限' }`；房间不存在 404；`next` 在已结束/正在运行时 → 409；`run-all` 同理。
  - 成功启动后台执行并立即返回 202 `{ ok: true, started: true, action }`。事件经 SSE 广播；执行出错广播 `error` `{ error, recoverable: true }`，并把状态恢复为可重试（`ready`）。
  - 主持人前端**只用**该接口 + 房间 SSE；不依赖旧 SSE 接口。
- `DELETE /api/debate/:id` 同时清理房间（可选但推荐）。

### 1.4 snapshot 结构（`GET /api/rooms/:id` 与 SSE `snapshot` 一致）
```json
{
  "room": { "id": "...", "code": "ABC123", "topic": "...", "status": "ready|running|finished", "currentRound": 0, "totalRounds": 8, "createdAt": "ISO" },
  "debate": { "id": "...", "topic": "...", "rounds": [...], "history": [...], "currentRound": 0, "status": "...", "library": [...], "allowWebSearch": true, "createdAt": "ISO" },
  "live": null,
  "viewers": [{ "viewerId": "v_...", "name": "观众A" }],
  "viewerCount": 1,
  "chat": [{ "id": "...", "viewerId": "v_...", "name": "观众A", "text": "...", "at": "ISO" }],
  "reactions": { "affirmative": 0, "negative": 0, "applause": 0 },
  "poll": { "round": 1, "affirmative": 0, "negative": 0, "total": 0 },
  "seq": 0,
  "serverTime": "ISO"
}
```
`live` 在发言进行中非空：
```json
{ "round": 1, "total": 8, "position": "正方一辩", "positionId": "affirmative_1", "style": "稳健立论型", "tools": ["search_library", "web_search"], "step": 1, "content": "已生成的文字…", "toolSteps": [{ "step": 1, "name": "web_search", "args": { "query": "..." }, "summary": "“…”：3 条网页" }] }
```
说明：`debate` 用 `debateEngine.serialize(state)`；`history` 为已完成发言记录；`library` 不含原文（现有 serialize 即如此）。

### 1.5 SSE 广播事件（全部带 `id: <seq>`；`seq` 房间内单调递增）
| event | data |
|---|---|
| `snapshot` | 见 1.4（连接/重连时唯一全量同步方式） |
| `round_start` | `{ round, total, position, positionId, style, tools }`（在现有 engine 事件上补 `positionId`；`position` 是中文标签如「正方一辩」） |
| `step_start` | `{ step }` |
| `tool_call` | `{ step, name, args }` |
| `tool_result` | `{ step, name, summary }` |
| `chunk` | `{ content, full, step }`（`full` = 当前实时完整文本） |
| `round_end` | 发言记录 record（与现有 `round_end` 完全一致） |
| `state` | `{ status, currentRound }`（每轮结束后、run-all 结束时发送） |
| `done` | `{ status: 'finished' }`（run-all 结束） |
| `error` | `{ error, recoverable: true }` |
| `chat` | 同 snapshot.chat 的单条 |
| `reaction` | `{ reactions, type }` |
| `poll` | `{ round, affirmative, negative, total }` |
| `presence` | `{ viewers, viewerCount }` |

`live` 维护规则：
- `round_start`：设 live（content=''，toolSteps=[]，step=1）；重置 poll 到该轮并广播 `poll`。
- `step_start`：live.step = step。
- `tool_call`：push `{step,name,args,summary:null}`；`tool_result`：更新最后一个匹配 step+name 的 summary。
- `chunk`：live.content = data.full。
- `round_end`：live = null；push record 由前端用该事件处理（同时 snapshot 的 debate.history 含之）。
- `error`：live = null；状态由 engine 恢复。

### 1.6 旧接口兼容
- `POST /api/debate/:id/next-round`、`/run-all`：保持原 SSE 输出（事件 + 末尾 `done`）不变；同时确保房间存在并把相同事件广播给房间订阅者（含 live/poll 维护）。实现上建议抽一个 `runDebateRound(debateId, onEvent)` 供两者复用，避免逻辑分叉。
- `GET /api/debate/:id`、`/list`、`/:id/library` 不变。
- 修改 `debateEngine.js` 仅限：`round_start` 事件补 `positionId`（以及必要的最小 hook）。不要改变 `runRound` 返回/状态语义与现有测试断言。`test/debate.test.js` 的断言 `events.filter(...)` 期待 `['round_start','tool_call','tool_result','round_end']`，所以新增 `state`/`done` 等房间事件只能在 broadcast 层发，**不能**让 `runRound` 的 onChunk 多出事件。

### 1.7 测试（`backend/test/realtime.test.js`，node:test，用 `createApp()` + 假模型 `installFakeModel`）
至少覆盖：
1. create 返回 room（code/hostToken），公共接口不含 hostToken。
2. 主播/观众 SSE：观众连接收到 snapshot；control next 后收到 round_start/tool_call/round_end；`round_end` 记录与 `GET /api/debate/:id` 一致。
3. 聊天广播 + 校验（空/超长 400、节流 429）；reaction 计数；vote 改票。
4. 重连/后加入：在发言中途连接的新观众能收到 snapshot 且 live.content 非空。
5. 控制鉴权（403）、重复控制（409）；旧 next-round SSE 仍会广播给房间订阅者。
6. `POST /api/rooms/join` 能按 code 加入；`GET /api/rooms` 列表含 viewerCount。
> SSE 测试注意：用 `fetch` 读 stream 并解析事件；每个用例用独立 debateId；结束时 `res.body.cancel()`/abort 并 `server.close()`。也可直接调用 roomHub 辅助方法做单测，但至少一个端到端 SSE 测试。

---

## 2. 备赛辅助模块（Owner: prep-backend）

### 2.1 数据模型（持久化；`room` 序列化结果）
```ts
type Side = 'affirmative' | 'negative' | 'both';
type DebateType = 'value' | 'policy' | 'auto';

interface PrepRoom {
  id: string;              // prep_<random>
  code: string;            // 6 位邀请码
  name: string;            // 队伍/房间名，缺省 '<持方>备赛组'
  topic: string;
  side: Side;
  format: '华辩' | '新国辩' | '奥瑞冈' | '其他';
  debateType: DebateType;
  createdAt: string; updatedAt: string;
  members: { id: string; name: string; role: 'owner' | 'member'; joinedAt: string }[];
  materials: Material[];
  dossier: Dossier;
  validationReports: ValidationReport[];
}

interface Material {
  id: string;              // mat_...
  title: string; content: string;
  url: string | null;
  type: string;            // 统计数据/学术研究/新闻事件/政策法规/典型案例/网页检索/其他
  tags: string[];
  authorId: string; authorName: string;
  source: 'manual' | 'search' | 'import';
  verified: boolean;
  argumentId: string | null; needId: string | null; suggestionId: string | null;
  credibility: 'high' | 'medium' | 'low' | 'unverified' | null;
  pinned: boolean;
  likes: string[];         // memberId[]
  comments: { id: string; authorId: string; authorName: string; text: string; at: string }[];
  createdAt: string; updatedAt: string;
}

interface Dossier {
  definitions: { term: string; definition: string; note?: string }[];
  criterion: { main: string; alternatives: string[] } | null;
  battlefields: { name: string; note?: string; advantage?: 'ours' | 'theirs' | 'neutral' }[];
  arguments: {
    id: string; title: string; claim: string; mechanism: string;
    evidenceNeeds: { id: string; description: string; type: string }[];
    priority: 'core' | 'support' | 'reserve';
  }[];
  opposingArguments: {
    id: string; title: string; evidence: string; response: string;
    priority: 'must' | 'should' | 'can-concede';
  }[];
  crossExamination: { id: string; question: string; expectedAnswer: string; followUp: string }[];
  evidenceSuggestions: {
    id: string; argumentId: string; argumentTitle: string;
    needId: string | null; needDescription: string;
    queries: { query: string; purpose: string }[];
    sourcePriority: string[];
    counterSearch: string; verificationTips: string;
    status: 'suggested' | 'searched';
    materialIds: string[];
    createdAt: string;
  }[];
  generatedAt: string | null; outlineVersion: number;
  suggestionsGeneratedAt: string | null;
}
```
**序列化派生字段**（`serializeRoom` 时计算，不落盘）：每个 `evidenceNeeds[]` 增加 `covered: boolean`、`materialIds: string[]`（materials 中 `needId` 匹配）；建议项 `materialIds` 以落盘为准；room 增加：
```json
"stats": { "materialCount": 0, "verifiedCount": 0, "contributorCount": 0, "commentCount": 0,
           "needCount": 0, "coveredNeedCount": 0, "suggestionCount": 0, "searchedSuggestionCount": 0 }
```

### 2.2 接口（全部挂 `/api/prep`；JSON；错误统一 `{ error: '中文信息' }`）
| 方法/路径 | 请求 | 响应 |
|---|---|---|
| `POST /rooms` | `{ name?, topic, side?, format?, debateType?, memberId, memberName, role? }` | 201 `{ room }`；校验 topic 1–200 字；member 自动成为 owner |
| `POST /rooms/join` | `{ code, memberId, memberName }` | `{ room }`；404 邀请码无效；已是成员则更新名字 |
| `GET /rooms?memberId=` | query | `{ rooms: [{ id, code, name, topic, side, format, memberCount, materialCount, updatedAt }] }`（仅该成员所在房间；无 memberId 返回 `{ rooms: [] }`） |
| `GET /rooms/:id` | — | `{ room }` |
| `PATCH /rooms/:id` | `{ memberId, patch: { name?, topic?, side?, format?, debateType? } }` | `{ room }`；非成员 403 |
| `GET /rooms/:id/guide` | — | `{ guide }`（见 2.3，确定性，不调用模型） |
| `POST /rooms/:id/outline` | `{ modelConfig, memberId? }` | `{ room }`；调用模型生成并写回 `dossier`；失败 502 `{ error }` 且保留旧提纲 |
| `POST /rooms/:id/evidence-suggestions` | `{ modelConfig, memberId? }` | `{ room }`；无提纲 409；调用模型；失败 502 保留旧值 |
| `POST /rooms/:id/research` | `{ query, argumentId?, needId?, suggestionId?, memberId, title? }` | 见 2.4 |
| `POST /rooms/:id/materials` | `{ memberId, material: { title, content, url?, type?, tags?, verified?, argumentId?, needId?, suggestionId?, credibility? } }` | `{ room, material, duplicate }`；按 url 去重（同 url 返回已有项，可补齐 argumentId/needId，不新建）；新项 200（不强制 201） |
| `PATCH /rooms/:id/materials/:mid` | `{ memberId, patch: { title?, content?, verified?, pinned?, tags?, argumentId?, needId?, credibility?, type?, url? } }` | `{ room, material }`；成员可改；作者/owner 才可删 |
| `DELETE /rooms/:id/materials/:mid?memberId=` | — | `{ room }`；非作者且非 owner 403 |
| `POST /rooms/:id/materials/:mid/like` | `{ memberId }` | `{ room, material }`；切换 |
| `POST /rooms/:id/materials/:mid/comments` | `{ memberId, text }` | `{ room, material }`；text 1–300 字 |
| `PATCH /rooms/:id/dossier` | `{ memberId, patch: { definitions?, criterion?, battlefields?, arguments?, opposingArguments?, crossExamination? } }` | `{ room }`；成员可改；后端做 ID 规范化/补全（缺 id 自动生成，保留已有 id） |
| `POST /rooms/:id/validation` | `{ memberId?, debate }` | `{ report, room }`；`debate` 为 `{ id?, topic?, history, library?, rounds? }`（前端从 `/api/debate/:id` 取来传入）；见 2.5 |
| `GET /rooms/:id/export` | — | `{ markdown, filename }`（备赛文档；见 2.6） |

通用校验：所有成员操作要求 `memberId` 属于房间，否则 403（`GET` 只读公开）。字符串长度限制：title 200、content 8000、url 500、tags ≤ 8 个且每个 ≤ 20、query ≤ 120、name ≤ 40。数组上限：materials 200、arguments 12、opposingArguments 12、crossExamination 20。超限返回 400 或截断（明确即可）。

**持久化**：JSON 文件（默认 `backend/data/prep-state.json`，可用 `process.env.PREP_DATA_FILE` 覆盖；目录 gitignore；写入用临时文件+rename 或防抖同步写均可）。测试务必不污染真实数据：`service` 支持注入 `dataFile` 或内存模式；路由测试用临时 `PREP_DATA_FILE`。`backend/.gitignore` 或根 `.gitignore` 加 `backend/data/`。

### 2.3 智能引导 `guide`（确定性；"更智能的引导"核心）
输出：
```json
{
  "readiness": 0, "level": "起步|成形|扎实|可上场",
  "dimensions": [{ "key": "setup|framework|research|clash", "label": "辩题设定|论证框架|资料证据|攻防准备", "score": 0, "weight": 0.15, "hint": "…" }],
  "steps": [{ "id": "setup|outline|suggestions|research|clash|share|validate", "title": "…", "description": "…", "status": "done|doing|todo", "action": { "tab": "guide|outline|evidence|materials|validation", "label": "去完成" } }],
  "nextActions": [{ "id": "…", "title": "…", "detail": "…", "tab": "…", "label": "…", "priority": 1 }],
  "questions": [{ "id": "…", "question": "…", "why": "…", "placeholder": "…" }],
  "researchPlan": [{ "phase": "①", "title": "…", "tasks": ["…"], "sourcePriority": ["官方统计", "权威机构报告", "学术论文", "主流媒体"], "tips": ["…"] }]
}
```
评分建议（可微调，但需在代码注释写清）：
- setup（权重 0.15）：topic 有内容 30；side 明确 20；format 明确 15；debateType 明确（非 auto）15；成员 ≥2 20。
- framework（0.30）：criterion.main 非空 25；arguments ≥2 得 30（1 个得 15）；有 mechanism 的论点占比 25；定义了 evidenceNeeds（至少 2 条）20。
- research（0.30）：materials 数量（0→0, 1–2→15, 3–5→25, ≥6→35）；verified 占比 15（有材料时）；evidenceNeeds 覆盖比例 30；已检索建议比例 20。
- clash（0.25）：opposingArguments ≥2 得 40（1 个 20）；有 response 的占比 30；crossExamination ≥3 得 30。
- readiness = round(加权和)；level: <30 起步, <60 成形, <80 扎实, ≥80 可上场。
- `researchPlan` 要结合辩题类型与赛制给"资料收集引导"：价值辩（定义/判准/机制/案例/权威言论），政策辩（需根解损：现状数据、根属、方案、利弊）；通用：先拆证据需求→按来源优先级（官方统计 > 权威机构报告 > 学术论文 > 主流媒体 > 名人言论）→交叉核实→标注口径→共享。至少 4 个 phase，tasks 具体可执行；带 `debateType` 自适应。
- `questions`：针对缺失项生成 2–5 个引导问题（如无判准→"这场比赛比什么才算我方赢？"；论点缺机制→"为什么 A 会导致 B？"；证据缺口→"论点 X 还缺哪类证据？"），用于前端展示。
- `nextActions`：按优先级列出 1–4 条下一步（含可跳转 tab）。
- 前端 tab 标识固定：`guide`（备赛总览/资料收集引导）、`outline`（论点提纲）、`evidence`（证据检索）、`materials`（共享资料）、`validation`（培训验证）。

### 2.4 `research` 与提示词
- 使用 `getSearchProvider()`（`search/webSearch`）；**不要** import `analysisService`。支持 service 注入 `searchProvider` 方便测试。
- 无搜索配置：200 `{ ok: false, searchConfigured: false, query, added: [], room, message: '后端未配置联网搜索…' }`；不报 500。
- 有搜索：`searchProvider.search(query, { count: 6 })`；每个结果转为 material：`title` 取结果 title，`content` 取 `snippet || title`（可加 `来源：site/date` 前缀），`url`、`type: '网页检索'`、`source: 'search'`、`verified: true`、`argumentId/needId/suggestionId`、`authorId/authorName` 用 member；同 url 已存在则复用并补齐 argumentId/needId（若原为空）；`suggestionId` 存在则置 `status='searched'` 并合并 `materialIds`。返回 `{ ok: true, searchConfigured: true, query, added: [Material], duplicates: number, room }`。
- 模型提示词（outline / evidence-suggestions）要求：
  - 遵循价值辩/政策辩框架（价值辩：判准→论点树→机制→证据需求→攻防/质询；政策辩：需根解损；`debateType: 'auto'` 时由模型判定并在 `criterion`/说明中体现）。
  - 只输出 JSON；outline 严格 JSON 结构：`{ definitions, criterion, battlefields, arguments, opposingArguments, crossExamination }`；evidence-suggestions：`{ suggestions: [{ argumentId, needId, queries: [{query,purpose}], sourcePriority, counterSearch, verificationTips }] }`。
  - 禁止编造具体数据/文献出处；提纲中的 evidenceNeeds 只写"需要什么证据"，不写具体数字；检索建议里的 query 要具体可搜（含年份/机构/指标词），并提示需核实来源。
  - 输入包含：topic、side（含中文说明）、format、debateType、已有 shared materials（标题+摘要/URL，截断控制 token，总长 ≤ 4000 字）、已有 dossier 的 definitions/criterion（用于增量改写）。输出后后端规范化/生成 id、补默认值、限制长度；`outline` 成功后 `outlineVersion++`、`generatedAt`。
  - 模型调用用 `aiService.generateSpeech` 或 `chatStream`（非流式即可），`config` 传 modelConfig；错误信息带中文提示。
- **`backend/scripts/dev-mock.js` 由 prep-backend 负责更新**：根据 system prompt 识别备赛提纲/检索建议请求，返回合法的演示 JSON（含 2–3 个论点、证据需求、检索建议 4–6 条，query 具体），保证离线演示 `npm run dev:mock` 全流程可跑。不要破坏现有研学/分析/发言的 mock 分支。

### 2.5 培训验证 `POST /rooms/:id/validation`
输入 `debate`：`{ id?, topic?, rounds?, history: [{ round, position, speaker, content, citations: [{id,title,url}], invalidCitations: [id] }], library?: [...] }`。
输出 `report`：
```json
{
  "id": "vr_…", "debateId": "…", "topic": "…", "createdAt": "ISO",
  "metrics": {
    "readiness": 0, "evidenceCoverage": 0, "searchedSuggestionRate": 0,
    "prepCitationShare": 0, "citationValidity": 0, "argumentCoverage": 0,
    "opponentHitRate": 0, "composite": 0
  },
  "counts": { "speeches": 0, "arguments": 0, "argumentsMatched": 0, "needs": 0, "needsCovered": 0,
              "suggestions": 0, "suggestionsSearched": 0, "validCitations": 0, "invalidCitations": 0,
              "traceableCitations": 0, "opposing": 0, "opponentHits": 0 },
  "breakdown": {
    "dimensions": [{ "key": "…", "label": "…", "score": 0, "weight": 0 }],
    "arguments": [{ "id": "…", "title": "…", "matchedInDebate": true, "evidenceCited": true, "linkedMaterialCount": 0 }],
    "needs": [{ "id": "…", "description": "…", "covered": true, "citedInDebate": false }],
    "opposing": [{ "id": "…", "title": "…", "hit": true, "hitRound": 3, "hitBy": "反方一辩", "hitSnippet": "…" }],
    "citations": { "valid": 0, "invalid": 0, "traceable": 0, "unmatchedSources": [{ "id": "S1", "title": "…", "url": "…" }] }
  },
  "weights": { "readiness": 0.20, "evidenceCoverage": 0.15, "searchedSuggestionRate": 0.10, "prepCitationShare": 0.20, "citationValidity": 0.15, "argumentCoverage": 0.10, "opponentHitRate": 0.10 },
  "notes": ["口径说明…"], "suggestions": ["下一场改进建议…"]
}
```
计算口径（明确写进代码注释与 `notes`）：
- `readiness`：复用 guide 的 readiness（0–100）。
- `evidenceCoverage` = coveredNeedCount / needCount（needCount 为 0 时：若 materials>0 记 1，否则 0）。
- `searchedSuggestionRate` = status==='searched' 的建议数 / 建议总数（无建议按 0）。
- 引用统计：遍历 history 的 `citations`（有效）与 `invalidCitations`（无效）。`citationValidity` = valid / (valid + invalid)（无引用记 0，并在 notes 说明）。`traceable`：引用的来源（url 匹配房间 material.url，或 title 相等/互相包含）属于本房间 shared materials；`prepCitationShare` = traceable / valid（无有效引用记 0）。`unmatchedSources` 列出有效但不可追溯的来源（去重）。
- `argumentCoverage`（启发式）：对每个论点，命中条件任一：① 论点关联材料（materials.argumentId）被引用；② 我方（position 以 `affirmative`/`negative` 与 room.side 对应；room.side='both' 时取与论点无关的双方）发言中出现论点 title/claim 的显著关键词（中文按 2 字切分去停用词，或英文单词；命中 ≥2 个不同关键词，或命中 title 的连续 4 字片段）。在 breakdown 标 `matchedInDebate` 与 `evidenceCited`。
- `opponentHitRate`（启发式）：对每个 `opposingArguments`，检查对方发言（侧别与 room.side 相反；both 时按正/反各自）是否命中关键词（同法）；命中则 `hit=true`，记录首个命中轮次/发言人与 60 字片段。`opponentHits / opposing.length`（无预判记 0）。
- `composite`（0–100）= 100 × Σ(metric × weight)，其中 readiness/100 折算；保留 1 位小数。
- `suggestions`：根据低分项给 1–3 条中文改进建议（如"证据缺口：论点 X 的 2 项证据需求未覆盖"）。
- 报告追加到 `room.validationReports`（最多保留 20 条），并在 room 序列化中返回。不要因为 debate 字段缺失而崩溃：缺 history 按空处理、缺 library 跳过 source 信息。

### 2.6 导出 Markdown
`GET /rooms/:id/export` 生成结构化备赛文档：标题（辩题/持方/队伍/时间）、辩题拆解（定义/判准/战场）、论点提纲（论点+机制+证据需求及覆盖状态）、预判对方论点与回应、质询问题、证据检索建议、共享资料清单（标题/来源/链接/作者/核实状态/关联论点）、验证报告摘要（如有）。`filename` 形如 `备赛-<topic简称>-<持方>.md`（中文可，去非法字符）。

### 2.7 测试（`backend/test/prep.test.js`）
覆盖：创建/加入/权限；邀请码；共享资料去重、核实、点赞、评论、删除权限；guide 评分随内容变化且结构化；outline 用假模型生成并规范化/失败保留旧值；evidence-suggestions 依赖提纲；research 用注入的假搜索添加材料并标记 need/suggestion；validation 指标计算（构造固定 history/citations/library 断言具体数值）；export 包含关键小节；持久化（重新加载 service 后数据仍在）。不污染真实 data 文件。

---

## 3. 竞技场前端（Owner: arena-frontend）

**文件范围**：`frontend/src/arena/ArenaRoom.jsx`、`frontend/src/arena/ArenaHall.jsx`、`frontend/src/arena/arena.css`、`frontend/src/services/api.js`。不要改 `App.jsx`、`index.css`、`App.css`、`prep/**`。可参考现有 App.jsx 的视觉风格（深色 #0f1322 / #131829，蓝 #60a5fa，强调色）。

**导出约定**
- `ArenaRoom.jsx` 默认导出 `ArenaRoom({ session, onExit })`：
  - `session = { roomId, code, hostToken?, viewerId, name }`；`hostToken` 存在 → 主持视角（显示控制按钮）；否则观众视角。
  - 自行用 `EventSource` 订阅 `/api/rooms/:roomId/stream?viewerId=&name=`（可加 `lastEventId` 无需手动；重连由浏览器处理，服务端会重发 snapshot；注意 React StrictMode 双挂载要正确关闭旧连接）。
  - `snapshot`：用 `debate.history` 初始化/替换发言列表；`live` 恢复进行中的实时发言；`chat`、`reactions`、`poll`、`viewers` 全量替换；`status`/`currentRound` 使用 `debate` 状态。
  - 事件：`round_start` 设置 live（含 positionId 判断正反）；`step_start` 更新 step；`tool_call`/`tool_result` 更新 live.toolSteps；`chunk` 更新 live.content；`round_end` 将 record 追加进列表（按 round 去重）并清空 live；`state` 更新状态；`done` 置 finished；`error` 显示可关闭错误提示；`chat`/`reaction`/`poll`/`presence` 更新对应状态。
  - 主持控制：`POST /api/rooms/:roomId/control`（`action:'next'|'run-all'` + `hostToken`）；按钮在 running 时禁用；已结束显示「辩论结束」；出错展示服务端 error。
  - 互动：聊天输入（可填昵称，默认 session.name；POST chat；限制 200 字）、应援按钮（支持正方/反方/精彩 → reaction；显示计数）、投票（支持正方/反方 → vote；显示条形比例与「第 N 轮 · 你更看好谁」；投票后本地高亮；可改票）、在线观众数。
  - UX 要求：
    - 顶部：辩题、状态徽标（准备中/进行中/已结束）、房间码 + 「复制观战链接」（`location.origin + '/?room=' + code`；复制成功反馈）、在线人数、连接状态（已连接/重连中）。
    - 舞台：正方 vs 反方 对战头图（含当前轮次进度条、当前发言方高亮）；发言时间线（沿用现有气泡风格但更精致：正/反色条、辩位、风格、轮次、字数、工具调用折叠、引用来源、编造引用警示）；进行中实时发言气泡（光标闪烁、已生成字数）；空态提示（等待主持人开始/等待发言）。
    - 自动滚动：用户上滚后不强制拉回，显示「回到最新」浮钮并带新内容提示；新发言/流式时贴底跟随。
    - 右侧互动栏（桌面常驻，窄屏折叠到下方或抽屉）：投票、应援、直播聊天（最近 100 条，自动滚动；输入框 Enter 发送）、主持人控制区（仅主持）。
    - 移动端可用：≤900px 单列布局；按钮/输入可点按；不溢出。
    - 可访问性：按钮 title/aria-label，颜色不作为唯一信息载体（文字/图标辅助）。
- `ArenaHall.jsx` 默认导出 `ArenaHall({ initialCode, onEnter })`：
  - 拉取 `GET /api/rooms` 列表（可手动刷新，每 5s 轮询可选）；卡片显示辩题、状态、轮次进度、在线人数、房间码、进入观战按钮。
  - 输入昵称（localStorage `debate_viewer_name` 记住）与房间码/房间号加入；若 `initialCode` 存在则预填并可自动聚焦；`POST /api/rooms/join` → `onEnter({ roomId, code, viewerId, name, hostToken: undefined })`。
  - 空态、加载、错误（房间不存在/已结束仍可进入回放历史，服务端 snapshot 可看）。
- `services/api.js`：保留现有导出：`getHealth`, `getStyles`, `getPositions`, `getDebate`, `listDebates`, `deleteDebate`, `createDebate`, `analyzeTopic`, `searchMaterials`, `runNextRound`, `runAllRounds`（现有 App 仍会用/或 Lead 调整）；新增 `getRooms`, `joinRoom`, `getRoomSnapshot`, `sendChat`, `sendReaction`, `sendVote`, `controlRoom`, `streamRoomEvents`（可选，若 ArenaRoom 直接用 EventSource 可不封装）。
- `arena.css`：只写 `.arena-*` 前缀，自包含，import 到 ArenaRoom/ArenaHall。注意与全局 CSS 不冲突。
- 不引入新 npm 依赖。

**测试/验收**：`npm.cmd run build` 通过；ESLint 基本干净（不强制零 warning，但不要 error）；与实际后端联调（Lead 会做 E2E）。

---

## 4. 备赛工作台前端（Owner: prep-frontend）

**文件范围**：`frontend/src/prep/PrepWorkbench.jsx`、`frontend/src/prep/prepApi.js`、`frontend/src/prep/prep.css`（可拆子组件于此目录）。不要改 `App.jsx`、`index.css`、`App.css`、`arena/**`、`services/api.js`。仅用 React 19 + 现有依赖，不新增 npm 包。

**导出约定**：默认导出 `PrepWorkbench({ modelConfig, onLaunchDebate })`。
- `modelConfig`：当前顶部模型配置 `{ baseURL, model, apiKey }`，用于 outline / evidence-suggestions 请求；缺失时提示用户先配置 API Key（或演示模式）。
- `onLaunchDebate(payload)`：`payload = { topic, materials }`；materials 映射 `[{ title, content, url, origin: 'prep' }]`（来自房间共享资料；可把 `content` 拼上来源/作者说明；`origin:'prep'` 用于区分）。由 App 创建辩论并切到竞技场。按钮文案「用备赛资料开赛」；无资料时也可开赛（提示确认）。
- 成员身份：localStorage 存 `prep_member_id`（随机，如 `m_xxx`）与 `prep_member_name`（默认「辩手」+随机 2 位；可改）。创建/加入时带上；房间码显示与复制。
- 页面结构（独立模块感；视觉可沿用深色但做成"工作台"布局，与竞技场区分）：
  1. **房间入口**：无当前房间时展示「创建备赛房间」表单（队伍名、辩题、持方 正方/反方/双持方、赛制 华辩/新国辩/奥瑞冈/其他、辩题类型 自动/价值辩/政策辩、我的昵称）与「用邀请码加入」；已有房间列表可切换；当前房间状态持久化在 localStorage `prep_current_room`，刷新可恢复（房间 404 则清掉）。
  2. **工作台头部**：队伍名、辩题、持方、赛制、房间码+复制、成员头像/名字、切换/离开房间；「用备赛资料开赛」按钮。
  3. **智能引导（总览）**：`GET guide` → readiness 环形/进度条 + level 徽标 + 4 个维度条；步骤清单（done/doing/todo，可点击跳转对应 tab）；「智能下一步」卡片（点击跳到对应 tab 并聚焦）；「引导问题」（按缺失项生成，展示 why/placeholder；可复制问题或带问题跳转相关页面）；「资料收集路线图」researchPlan（分阶段任务清单、来源优先级、tips）。资料收集引导要显著、易读、可执行。
  4. **标签页**：`智能引导`（可与上方合并为总览）、`论点提纲`、`证据检索`、`共享资料`、`培训验证`；或左侧栏 + 主区。建议：顶部 header + 左侧引导摘要卡（桌面 sticky）/主区 tabs；移动端纵向堆叠。
  5. **论点提纲**：按钮「自动生成论点提纲」（loading、失败提示、重新生成需确认或直接覆盖提示）；展示：辩题拆解（定义表、主判准+备选、战场）、论点树（优先级徽标、标题、主张、机制、证据需求与覆盖状态）、预判对方论点（证据/回应/优先级）、质询问题（问题→预期回答→追问）；导出 Markdown 按钮（`GET export` 下载 Blob）；「去生成检索建议」快捷按钮。
  6. **证据检索**：按钮「生成证据检索建议」（需已有提纲；无提纲时引导）；按论点分组展示建议卡：证据需求、检索词 chips（每个带「一键检索」）、来源优先级、反面检索提示、核验提示、状态（待检索/已检索）；「一键检索」调用 `POST research`（带 argumentId/needId/suggestionId），成功后刷新 room 并提示新增材料数；无搜索配置时提示改用共享资料手动添加；展示刚刚新增的结果链接；「刷新」。
  7. **共享资料**：新增资料表单（标题、内容/摘录、来源链接、类型、标签、关联论点/证据需求、是否已核实）；列表（可按关键词/核实状态筛选；卡片显示作者、时间、类型、标签、关联论点、来源链接、核实徽标、点赞数/评论）；操作：标记已核实、点赞、评论（展开输入）、删除（作者的或可隐藏）、复制；说明「同一房间成员实时共享」；每 8s 轮询房间（或提供刷新按钮），轮询时避免打断输入（可静默更新）。
  8. **培训验证**：下拉选择一场竞技场辩论（`GET /api/debate/list`，显示辩题/状态/轮次），「生成验证报告」→ 取 `GET /api/debate/:id` 的 `debate` 传给 `POST validation`；展示：综合得分 composite、readiness、证据覆盖、检索执行率、备赛资料引用占比、引用有效率、论点覆盖、攻防预判命中率（进度条/卡片）；论点覆盖明细、证据需求、对方论点命中（含轮次/片段）、不可追溯来源；改进建议；历史报告列表；附「口径说明」与评估方式说明（自动指标 + 建议人工/评委 rubric，详见 docs）。说明：验证是"备赛 → 实战"的闭环，不是竞技场的前置依赖。
  9. **空态/加载/错误**：清晰中文提示；操作 loading 状态；错误可关闭；不要使用 `alert`（模块内提示条即可）。
- 样式：`prep.css` 仅 `.prep-*` 前缀；深色主题与现有协调但布局独立；响应式（≤960px 单列）；注意大量文本可读性（行高、最大宽度、代码/引用块）。
- `prepApi.js`：封装 `/api/prep/...` 与必要的 `/api/debate/list`、`/api/debate/:id`；统一错误处理。

**验收**：`npm.cmd run build` 通过；与后端联调（Lead E2E）。

---

## 5. Lead 负责
- `backend/src/index.js` 挂载 `/api/rooms`、`/api/prep`（stub 已建）。
- `frontend/src/App.jsx`：导航与模块集成、当前房间/观战会话持久化、`?room=CODE` 分享链接、`onLaunchDebate` 桥接、保留辩题分析/赛制配置能力、全局样式与视觉收尾。
- `docs/training-validation.md`（培训思路提炼、能力映射、验证指标与评估方式）、`docs/architecture.md`（架构/解耦/API/运行/局限）、README 更新、`docs/meeting-training-notes.md`（会议链接与可获取元数据、局限说明）。
- E2E：mock 后端 + 前端构建/联调；截图（如可行）；最终 diff 审核与全量测试。
- 不要动队友正在写的文件；如发现接口不符，先沟通。

## 6. 沟通与提交
- 每完成一个阶段用 `send_message` 告知 Lead（`lead`）：完成了什么、测试结果、遗留/接口偏差。
- 发现契约需调整，先消息 Lead 并在 `docs/dev-contract.md` 末尾「变更记录」追加，勿静默改名。
- 用 `team_task_*` 领取/完成自己的共享任务。
- **不要 git commit/push**；Lead 统一审核后处理。
