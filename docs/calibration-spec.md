# 备赛模块校准规格（基于六场培训逐字稿）

> 依据：`E:\02_竞赛\辩论\训练文件\`（第一次集训 2–5、实战赛「薄暮流云 VS 长堤驳浪」逐字稿，本地材料，不入库）。
> 培训要点摘要见 [`training-transcript-digest.md`](./training-transcript-digest.md)，验证评估见 [`training-validation.md`](./training-validation.md)。
> 本文件是并行开发的**唯一校准契约**；与旧 `docs/dev-contract.md` 冲突时以本文件为准（旧字段尽量保留，只做增量）。

## 0. 目标

把六场培训真正落进备赛流程：
1. **引导逻辑**：按队内真实训练顺序与评分点（立论/逻辑链/资料/攻防/辩位模辩）重新定维度、权重、步骤、引导问题、资料路线图，并展示「辩位技术动作卡」和「模考计划」。
2. **提纲结构**：从"论点树+预判+质询"升级为"定义/判准+判准防御 → 论点树+逻辑链三要求 → 预判+数据对冲 → 质询摸打结堵 → 底线/让步 → 辩位分工 → 模考计划"。
3. **检索建议**：区分正查/反查/口径核实三类检索词，强制来源核验、口径意识、数据对冲与「数据亲力亲为」提醒。
4. **验证**：readiness 权重随新维度变化；validation 增加「机制举证覆盖」指标；rubric 按评委述票口径重写（文档）。

## 1. 培训 → 字段/评分映射

| 培训内容（逐字稿） | 产品落点 | 评分/指标 |
|---|---|---|
| 一辩=定义+判标+陈词；定义要公平合理、能站住 | `definitions[]`（note 写我方取位/对方可能抢的定义）；`criterion.main`；`criterion.defense`（为什么我方判准更合题）；`criterion.opponentCriterion`（预判对方判准及拆法） | framework：定义、判准、判准防御 |
| 逻辑链三要求：完整、清晰、充分必要（正着说通、反着说也通；评委能一句话复述） | `arguments[].logicChain = { sufficiency, necessity, clarity }` | framework：逻辑链完整度 |
| 二辩=质询+阐释+铺垫；攻击纰漏→摸底线→建共识→确认战场→留线索 | `positionPlan` 二辩 actions；`crossExamination[].target`；`redLines` 对方/我方底线 | clash/drill |
| 三辩=摸打结堵（简单问题摸→追占比/举证/机制→当场小结锚定→跑偏时拉回）；质询小结再 Q 一遍 | `crossExamination[].stage ∈ {摸,打,结,堵}`、`anchor`（小结锚点）、`pullBack`（堵/拉回话术）；`positionPlan` 三辩 | clash：质询完整度；实战 `opponentHitRate` |
| 四辩=打扫战场（1 分钟内：补我方未答、点对方未答）→ 逻辑总结 → 价值升华 | `positionPlan` 四辩 + `mootPlan` 第 3 场检查点 | drill + rubric |
| 反方会有数据对冲；找正反两面资料 | `opposingArguments[].counterData`；检索词 `kind:'counter'` | clash：对冲准备；research/evidence |
| 数据不能 AI 代写/不能造假；一手来源、口径、时效 | prompts 红线和 `verificationTips`；检索词 `kind:'verify'`；`materials.verified` | research：核实占比；`citationValidity` |
| 正赛前 ≥3 场模辩；现挂来自模辩；模辩暴露备赛不充分 | `dossier.mootPlan = { rounds:[{name,goal,tasks,checkpoints}], rules:[] }`；guide 的 `drillPlan`/步骤 | drill：模考计划；steps `drill` |
| 辩位分工（一/二/三/四/自由辩） | `dossier.positionPlan[]` | drill：辩位覆盖 |
| 底线口供/可让步交换；不人身攻击、合理问题要回应 | `dossier.redLines[]`、`dossier.concessions[]` | clash / rubric |

## 2. 数据模型增量（`backend/src/prep/`）

`emptyDossier()` 增量字段（旧房间加载/落盘缺省时补默认值，不破坏旧数据）：
```js
criterion: { main: '', alternatives: [], defense: '', opponentCriterion: '' } | null
arguments[].logicChain: { sufficiency: '', necessity: '', clarity: '' }
opposingArguments[].counterData: ''
crossExamination[]: { stage: '' /* ''|'摸'|'打'|'结'|'堵' */, anchor: '', pullBack: '', target: '' }
redLines: [{ id: 'red_xxx', statement, why, pushBack }]
concessions: [{ id: 'con_xxx', item, exchangeFor, script }]
positionPlan: [{ id: 'pos_xxx', position: '一辩'|'二辩'|'三辩'|'四辩'|'自由辩', focus, actions: [], pitfalls: [] }]
mootPlan: { rounds: [{ id: 'moot_xxx', name, goal, tasks: [], checkpoints: [] }], rules: [] }  // 默认 { rounds: [], rules: [] }
evidenceSuggestions[].queries[]: { query, purpose, kind: 'support'|'counter'|'verify' }  // 缺省视为 'support'
```
上限（`constants.js` LIMITS 新增，超限截断或按约定；数组超限截断）：
- `logicChain` 每项 600 字；`criterion.defense` 800；`criterion.opponentCriterion` 400；`counterData` 800。
- `cross stage` 仅允许枚举（非法→''）；`anchor` 400；`pullBack` 400；`target` 120。
- `redLines` ≤8：statement 240 / why 240 / pushBack 240。
- `concessions` ≤8：item 160 / exchangeFor 240 / script 240。
- `positionPlan` ≤6：position 20（别名归一：`正方一辩/反方一辩/一辩/arg1..`→`一辩`；`自由辩论`→`自由辩`）；focus 400；actions ≤8×240；pitfalls ≤6×240。
- `mootPlan.rounds` ≤6：name 80 / goal 300 / tasks ≤8×240 / checkpoints ≤8×240；rules ≤10×240。
- `suggestions[].queries[].kind` 非法→'support'。

### 2.1 PATCH `/api/prep/rooms/:id/dossier`
支持并规范化上述全部新字段（缺 id 自动生成前缀：`red_`/`con_`/`pos_`/`moot_`；已有 id 保留；数组上限截断；非法类型 400 中文错误）。旧字段行为不变。

### 2.2 兼容
- `serializeRoom` 派生只动 `evidenceNeeds[].covered/materialIds` 与 `stats`（保持不变）。
- 读取旧数据：`hydrateRoom` 补齐新字段默认值。
- 导出 Markdown、验证、guide 对缺失新字段必须容错（`|| []` / `|| ''`）。

## 3. 智能引导 `guide`（`backend/src/prep/guide.js`）

### 3.1 五维评分与权重
`GUIDE_WEIGHTS = { setup: 0.10, framework: 0.30, research: 0.20, clash: 0.25, drill: 0.15 }`（和=1；**替换原 4 维**）。
各维度 0–100（展示保留 1 位小数；readiness 用展示分加权后 round）：
- **setup（辩题设定）**：topic 非空 30；side 合法 20；format 合法 15；debateType 明确（非 auto）15；成员 ≥2 20。
- **framework（拆题立论）**：criterion.main 非空 10；criterion.defense 非空 5；criterion.opponentCriterion 非空 5；有效 definition（term+definition 非空）≥2→15（=1→8）；arguments ≥2→15（=1→8）；有 mechanism 的论点占比 ×20；逻辑链完整（sufficiency/necessity/clarity 三项均非空）的论点占比 ×30。
- **research（资料证据）**：资料数 0→0、1–2→15、3–5→25、≥6→35；已核实占比 ×15；证据需求覆盖比例 ×30；已检索建议比例 ×20（各项分母为 0 时该项记 0）。
- **clash（攻防质询）**：opposing ≥2→15（1→8）；有 response 的预判占比 ×20；有 counterData 的预判占比 ×15；cross ≥3→15（1–2→8）；质询完整（stage ∈ 摸/打/结/堵 且 anchor 非空）占比 ×20；redLines ≥2→8（1→4）；concessions ≥1→7。
- **drill（辩位演练）**：positionPlan 覆盖 一/二/三/四辩 各 12.5（满分 50）；有 自由辩 10；mootPlan.rounds ≥3→25（1–2→12）；rounds 中含非空 checkpoints 的占比 ×15（rounds=0→0）。满分 100。
- `readiness = clamp(round(0.10*setup + 0.30*framework + 0.20*research + 0.25*clash + 0.15*drill), 0, 100)`（用各维度展示分加权，与旧口径一致）；等级不变：<30 起步、<60 成形、<80 扎实、≥80 可上场。

### 3.2 dimensions 输出（5 项，顺序固定）
`setup 辩题设定 / framework 拆题立论 / research 资料证据 / clash 攻防质询 / drill 辩位演练`。每项含 `key,label,score,weight,hint`（hint 要点出缺失项，中文；沿用「待补：…」或「已就绪」风格）。meta.weights 同步。

### 3.3 steps（8 个）
顺序与 id 固定：`setup, outline, suggestions, research, clash, drill, share, validate`。
- setup：同旧。
- outline：`status` done = args≥2 && criterion.main && 逻辑链完整论点≥2? 简化：`args≥2 && criterion.main` → done；args≥1||criterion.main → doing；否则 todo。描述体现「定义—判准（含防御）—战场—论点树（逻辑链三项）—证据需求」。
- suggestions：同旧（suggestions>0 → done；args>0 → doing）。
- research：同旧（needCount>0 && covered==needCount → done；有材料/检索/覆盖 → doing）。
- clash：`done = opposing≥2 && 所有 opposing 有 response && 所有 opposing 有 counterData && cross≥3 && 所有 cross 有 stage+anchor && redLines≥2`；有任意 clash 内容 → doing；否则 todo。action tab `outline`。
- drill：`done = positionPlan 覆盖 4 辩位 && mootPlan.rounds≥3`；有 positionPlan 或 mootPlan.rounds → doing；否则 todo。action `{ tab: 'guide', label: '查看辩位卡与模考计划' }`。
- share：同旧。
- validate：同旧（validationReports>0 → done）。

### 3.4 questions（2–5 个，针对缺失项）
保留旧原则，新增/替换为培训口径（按缺口优先级，最多 5 条）：
- 缺判准 / 缺判准防御：`这场比赛比什么才算我方赢？为什么这个判准比对方的更合题？`
- 缺定义：`辩题里哪 2–3 个关键词必须由我方先定义？对方的定义可能会怎么切？`
- 缺逻辑链：`论点「X」反着说通不通？如果缺少这个前提，对方会怎么反驳？（必要性）`；`能否用一句话让评委复述「X」的机制？（清晰性）`
- 缺数据对冲：`对方最可能用什么数据对冲我方论点？口径/基数/年份怎么拆？`
- 缺质询/缺摸打结堵：`质询怎么用「摸—打—结—堵」设计一组链式问题：先问什么简单问题确认前提，对方回避时怎么拉回？`
- 缺底线/让步：`我方哪 1–2 句话绝不能松口（底线口供）？哪些点可以让掉换什么？`
- 缺辩位分工/模考：`正赛前 3 场模辩分别检验什么？每个辩位由谁负责、关键动作是什么？`
- 缺资料/缺检索：沿用旧（先找哪类一手来源、证据缺口）。
- 已有资料时不再问「还没有共享资料」。

### 3.5 nextActions（1–4 条）
按优先级：生成提纲 → 补判准/逻辑链 → 生成检索建议 → 执行检索 → 补证据缺口 → 补数据对冲/质询/底线 → 补辩位分工/模考 → 邀请队友/核实资料 → 用实战验证。保留既有 id 语义，新增：`counter-data`、`drill-plan`、`red-lines`（可合并进 clash 相关 action，但优先保证「有内容缺口时首条指向正确 tab」）。

### 3.6 researchPlan（5 阶段，按价值辩/政策辩与赛制校准）
保留既有 policy/value 分叉与 `auto` 推断（`POLICY_HINT` 不变）。阶段改为培训顺序：
1. **拆题定标**：定义（抢定义、划边界）、判准（主判准+防御+对方判准）、战场划分；逻辑链三要求自检；auto 提示。
2. **按证据需求找一手资料**：证据需求清单→来源优先级（官方统计>权威机构报告>学术论文>主流媒体>名人言论；政策原文以官方为准）→ 检索词公式（指标+年份+地区+机构）→ 至少 2 个独立来源交叉核实 → 记录口径（时间/地域/样本/指标定义）→ 写入共享资料并关联需求；**数据亲力亲为，AI 只做填充**。
3. **数据对冲与反面检索**：为每个核心数据准备「对方可能引用的反数据/口径拆解」；用「反对/质疑/失败案例/成本/基数」检索；案例三问（谁/何时/结果）；区分存量增量、总量人均、短期长期。
4. **攻防设计与底线**：预判对方 2–3 个核心论点+可能论据+我方回应+数据对冲；设计 3–5 组「摸—打—结—堵」质询（写明锚点与拉回话术）；确定我方底线口供与可让步项。
5. **辩位分工与模辩验证**：按辩位卡分工（一辩定义判标、二辩质询阐释铺垫、三辩摸打结堵、四辩打扫战场/逻辑总结/价值升华、自由辩弹药库）；正赛前 ≥3 场模辩（定义判准共识 / 数据对冲与预判 / 全真计时）；用培训验证查缺口并回补。
每阶段：`{ phase, title, tasks[], sourcePriority[], tips[] }`。来源优先级含官方统计或政策法规；价值辩与政策辩内容明显不同（保留旧测试关键词兼容：价值辩含「判准」「官方统计」；政策辩含「需根解损」「根属性」；auto 含「自动推断」；显式 value 不出现「需根解损」）。

### 3.7 新增输出（供前端展示培训内容）
- `trainingCards`（确定性，来自逐字稿，不调模型）：数组 5 项：
  - `{ role:'一辩', label:'定义 + 判标 + 陈词', actions:[...], pitfalls:[...] }`：动作如「用公平合理的定义界定关键词并写明判断边界」「立起主判准并准备为什么我方判准更合题」「陈词围绕判准搭论点树，每点写清机制」「接质询守住底线口供，承认既定事实」；坑：「定义明显切题」「不问判准（稿中已写）」「数据交给 AI 编」。
  - `二辩`：`质询/阐释/铺垫`：攻击纰漏（先抓对方稿中疑问点，不问稿里已有的问题）→ 建立共识（您方同不同意…）→ 确认战场 → 留下线索给三辩；阐释一辩观点（补真实数据事例）；铺垫。坑：「问蠢问题」「被对方牵着走」「只进攻不铺垫」。
  - `三辩`：`摸打结堵`：摸（简单是非问题探对方论点/前提/底线；不接就换点摸）→ 打（追占比/数据/举证/机制，「有些/很多」追到多少、谁举证）→ 结（当场一句话小结锚定对方承认了什么；质询小结再 Q 一遍）→ 堵（对方跑题/回避时用盘问方打断权拉回：先客气后严肃）；选对方最弱辩位盘问；不人身攻击、不学羞辱话术，合理问题要允许回答。坑：「没小结」「被反客为主」「乱扯/跑题」。
  - `四辩`：`打扫战场 + 逻辑总结 + 价值升华`：约 1 分钟打扫战场（我方没答的补答；对方没答的点名）；逻辑总结（顺着逻辑链收束）；价值升华（回扣判准）；坑：「上来就升华」「不记场上未答问题」。
  - `自由辩`：`弹药库 + 站起/让位规则`：每人 15–20 条短回应；同队同时站起用眼神让位；节奏短平快；坑：「抢麦/重复同一个点」「长论证不切题」。
- `drillPlan`：`{ rounds: [{ name:'模辩 1', goal, tasks:[], checkpoints:[] }, ... ≥3 轮], rules:[...] }`（确定性；3 轮分别是「定义与判准共识」「数据对冲与攻防预判」「全真流程与计时（含摸打结堵、打扫战场）」；rules：正赛前 ≥3 场、换不同对手/持方、每场记录暴露问题并回补提纲与共享资料、数据与口径必须亲自核实）。前端在 guide 页展示（与 `trainingCards` 一起，可折叠/卡片）。
- `meta.weights` 同步为 5 维权重。

## 4. 提纲生成与规范化（`backend/src/prep/prompts.js` + `service.js`）

### 4.1 `OUTLINE_SYSTEM` 提示词必须写入培训口径
- 保留「备赛提纲」关键词（dev-mock 识别）与「禁止编造」要求。
- 新增要求：
  - 定义：公平合理、能站住、写明判断边界与我方取位；预判对方可能抢的定义/判准。
  - 判准：主判准 + 备选；**防御**（为什么我方判准更合题/对方判准如何拆）；**预判对方判准**。
  - 论点：主张—机制（因果链）—**逻辑链三要求：充分性（为什么成立/正着说通）、必要性（反着说也通/没有它为何不成立或对方会怎么破）、清晰性（评委能一句话复述的版本）**—证据需求（只写需要什么证据，不写具体数字）。
  - 预判对方论点：可能论据 + **数据对冲/口径拆解思路**（counterData；禁止编造具体数字）+ 我方回应（承认/切割/反例/数据反驳）。
  - 质询：**4–6 组，按摸—打—结—堵设计**；每组写明 stage、anchor（这一问锚定的结论/小结句）、pullBack（对方回避/跑偏时拉回的话术）、question、expectedAnswer、followUp；可写 target（建议盘问对象，如对方一辩/二辩/四辩，理由）。
  - 底线与让步：redLines（2–4 条：我方绝不能松口的表述、为什么、对方压迫时怎么顶回去）、concessions（1–3 条：可让步项、交换条件、让步话术）。
  - 辩位分工：positionPlan 覆盖 一辩/二辩/三辩/四辩（可含自由辩），每个含 focus、actions（具体技术动作，引用培训口径：如三辩摸打结堵、四辩打扫战场等）、pitfalls。
  - 模考计划：mootPlan 至少 3 轮（定义判准共识 / 数据对冲与预判 / 全真计时）+ rules（≥3 场、换对手/持方、记录问题回补、数据亲自核实）。
- 输出 JSON 结构新增字段；保留旧字段名。禁止编造数据、报告名、链接；不要输出 JSON 外文字。

### 4.2 规范化 `normalizeOutlineOutput`
- 新字段全部容错/规范化（见 §2 上限与枚举）；缺失给默认 `''`/`[]`/`{rounds:[],rules:[]}`。
- 原 ID 复用逻辑（arguments/evidenceNeeds/opposing/cross）保持；新数组保留已有 id（按 id 或文本匹配）或生成新 id。
- 无有效论点仍 502。
- `old` 数据缺新字段时也能正常生成。

### 4.3 `EVIDENCE_SYSTEM` + `buildEvidenceMessages`
- 保留「证据检索建议」关键词；新增：
  - 每条建议的 queries 需含：`support` 2–3 条（正查）、`counter` 1 条（反查/数据对冲/失败案例/反对观点）、`verify` 1 条（原始出处/统计口径/年份/一手来源核对）；query 具体可搜（年份/机构/指标/地域）；purpose 写清证明什么。
  - `sourcePriority` 保留；`counterSearch` 保留为反查思路文字；`verificationTips` 强调一手来源、发布时间、口径（时间/地域/样本/指标）、区分存量增量与总量人均、警惕二手转述；提醒「数据须亲自核实，不能由 AI 编造」。
- `normalizeEvidenceOutput`：queries 保留 `kind`（非法/缺省→`support`），上限 6 条/建议；其余逻辑不变（ID 复用、searched 状态保留、无有效 502）。

### 4.4 `dev-mock.js`（离线演示）
- `MOCK_OUTLINE` 补全新字段：criterion.defense/opponentCriterion；每个论点 logicChain 三项；opposingArguments 每项 counterData；crossExamination 4 组覆盖 摸/打/结/堵 且含 anchor/pullBack/target；redLines 2–3 条；concessions 2 条；positionPlan 5 项（一/二/三/四/自由辩，actions 引用培训动作）；mootPlan 3 轮 + rules。
- `mockEvidenceSuggestions`：每条 queries 含 support×2、counter×1、verify×1，带 kind 与 purpose；保留 query 具体性（含年份/机构/指标词）。
- 保持现有分支与 `prep.test.js` 的 mock 测试同步更新。

## 5. 培训验证（`backend/src/prep/validation.js`）

### 5.1 readiness 口径更新
`readiness` 复用新 `guide.readiness`（5 维权重 0.10/0.30/0.20/0.25/0.15）；notes 同步。

### 5.2 新增指标 `mechanismCoverage`（机制举证覆盖）
- 口径：对每个论点，取 `mechanism` 文本 `extractKeywords(mechanism)`；在我方发言中命中 ≥2 个不同关键词即 `mechanismMatched=true`（复用 `matchSpeech`，fragments 传空数组）；若 mechanism 为空 → false。
- `mechanismCoverage = mechanismMatched 论点数 / 论点数`（无论点记 0）。
- `breakdown.arguments[]` 增加 `mechanismMatched: boolean`。
- `counts` 增加 `mechanismMatched`。
- **composite 权重重定**（和=1）：
  `readiness 0.20, evidenceCoverage 0.15, searchedSuggestionRate 0.10, prepCitationShare 0.20, citationValidity 0.15, argumentCoverage 0.05, mechanismCoverage 0.05, opponentHitRate 0.10`
- `DIMENSION_ORDER` / `DIMENSION_LABELS` / `metrics` / `dimensions` 增加 `mechanismCoverage`（label `机制举证覆盖`）。
- notes 增加：机制举证覆盖口径；评委述票口径提示（"评委更看重机制层举证"）；继续保留其他 notes。`suggestions` 改进建议增加：若 `args>0 && mechanismMatched<args.length` → 「机制举证：论点覆盖 … 但机制展开命中 x/y；评委明确表示不认没有机理层面举证的论断，建议发言时讲清因果链并用证据落点"。
- 失败/缺省容错保持。

### 5.3 `export.js`
Markdown 增补小节：
- 判准防御/对方判准（放在判准下）；
- 论点树每个论点增加「逻辑链自检：充分性 / 必要性 / 清晰性」；
- 预判对方论点每条增加「数据对冲/口径拆解」；
- 质询问题标注 `[摸/打/结/堵]`、锚点、拉回话术、建议对象；
- 新增「底线与让步」「辩位分工」「模考计划」小节（数据缺失显示「尚未…」）；
- 其余保留（文件名不变）。

### 5.4 前端 `PrepValidation.jsx`
- `METRIC_DEFS` 加 `mechanismCoverage`（label 机制举证覆盖、weight 0.05、desc 说明），调整 `argumentCoverage` 权重 0.05；概览 strip/表格按新计数展示（若依赖 counts 字段请兼容缺失）。
- 口径说明/人工 rubric 区块按新 `training-validation.md` 口径更新文案（评委述票维度：定义/判准合题性、机制举证、数据实证与对冲、交锋回应与战场、技术动作、价值/态度一致性）。

## 6. 前端（`frontend/src/prep/**`）

仅改 `frontend/src/prep/**`；不新增 npm 依赖；兼容旧房间缺新字段。

- **PrepSidebar / prepUtils**：维度 tone 映射增加 `drill`；维度标签从 `guide.dimensions` 动态读取（已是）；`GUIDE_WEIGHTS` 文案（方案数据/权重说明 0.10/0.30/0.20/0.25/0.15）通过 `guide.meta.weights` 动态展示，勿硬编码旧权重。检查文案中「4 个维度/4 维权重」改为「5 个维度/5 维」。
- **PrepGuide**：新增「培训技术动作卡」区（`guide.trainingCards`，角色卡：一辩/二辩/三辩/四辩/自由辩，actions/pitfalls 列表，可折叠但默认展开前 4 个角色或全展开均可）+「模考计划」区（`guide.drillPlan` rounds + rules）。步骤 8 个动态渲染；`questionTargetTab` 对新增 id 做兜底（默认 outline）。
- **PrepOutline**：新增/增强展示：
  - 判准区：主判准 + 防御（criterion.defense）+ 对方可能判准（criterion.opponentCriterion）+ 备选判准；
  - 论点卡：新增「逻辑链自检」三格（充分性/必要性/清晰性，缺失显示「待补」提示；旧数据全空时不崩）；
  - 预判对方卡：新增「数据对冲 / 口径拆解」行；
  - 质询卡：每项显示 `stage` 徽标（摸/打/结/堵，带解释文案）、锚点 anchor、拉回话术 pullBack、建议对象 target；旧数据缺 stage 时显示「未分阶段」；
  - 新增「底线与让步」区：redLines 列表（statement/why/pushBack）+ concessions 列表（item/exchangeFor/script）；空态提示重新生成；
  - 新增「辩位分工」区：positionPlan 卡片（position、focus、actions 列表、pitfalls）；
  - 新增「模考计划」区：mootPlan.rounds（name/goal/tasks/checkpoints）+ rules。
  - 顶部 meta 计数可加：逻辑链 x/y、质询分阶段 x/y 等（可选）。
- **PrepEvidence**：查询块显示 `kind` 标签（正查/反查/口径核实）与小提示；组内排序保持生成顺序；说明文字体现「正查+反查+口径核实，数据亲力亲为」。其余交互不变。
- **PrepValidation**：见 §5.4。
- **prep.css**：为新块补样式（`.prep-*` 前缀），响应式不溢出；保持既有风格。

## 7. 测试与验收

- `backend/test/prep.test.js`：更新所有受权重/维度/步骤/指标/提示词影响的断言，并新增：
  - guide 5 维权重与精确分（至少一个完整场景 + 一个空房间：空房间 setup=65 → readiness=round(6.5)=7）；
  - 逻辑链/判准防御/数据对冲/摸打结堵/底线让步/辩位分工/模考计划 对 framework/clash/drill 分数的精确影响；
  - PATCH dossier 新字段规范化（id、别名、上限、非法枚举）；
  - outline 假模型：新字段规范化、旧数据缺字段容错、ID 复用；
  - evidence-suggestions：queries kind 规范化（缺省 support、非法→support）、正反查/verify 保留；
  - validation：新权重下固定数据精确断言（含 mechanismCoverage、composite）、notes/suggestions；
  - export 含新小节；
  - 旧数据 hydrate 兼容（缺新字段的房间可读可算）；
  - dev-mock 新字段测试。
- `cd backend && npm.cmd test` 全部通过（49+ 个）。
- `cd frontend && npm.cmd run build` + `npx eslint src` 通过。
- `node scripts/e2e-smoke.js` 通过（必要时同步断言/清理数据）。
- `node scripts/ui-smoke.js` 通过（UI 变更后重新生成 `docs/screenshots/`；若断言因文案变动失败，以实际 UI 合理更新，不改弱检查）。
- **不要 git commit/push**（Lead 统一提交）。

## 8. 分工
- **prep-backend-calib**：`backend/src/prep/**`、`backend/test/prep.test.js`、`backend/scripts/dev-mock.js`（写权限仅这些文件）。
- **prep-frontend-calib**：`frontend/src/prep/**`（写权限仅这些文件；不改 `services/api.js`、App）。
- **Lead**：`docs/**`（培训摘要、验证文档、会议说明、架构/README）、`scripts/e2e-smoke.js` 调整、集成验收、截图、提交推送。

## 9. 变更记录
- 2026-12-21 初版：基于六场培训逐字稿校准。
