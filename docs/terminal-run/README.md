# 终端备赛工作台 · 真实模型演练记录（2026-12-23）

用**真实 DeepSeek（deepseek-chat）+ 真实辩题**在终端里走通 `workbench/` 全流程，不使用 Web 前端 / 后端 HTTP 服务（工作台直接进程内调用模块）。本目录是这次演练的产物。

- 辩题：**人工智能的发展利大于弊**（正方 / 华辩 / 自动判型）
- 房间：`prep_0ebf0c270b`（邀请码 `BTYDRN`，队名「终端验证队」）
- 模拟辩论：`wd_20261223-191904`（全真 8 轮）
- 验证报告：`vr_d84cfd9454`，**综合落地分 85.5 / 100（优秀）**

## 实际执行的命令序列

```powershell
# 工作台默认读取环境 / backend/.env / 本机 DeepSeek 配置；无需启动任何 Web 服务
node workbench/cli.js room create "人工智能的发展利大于弊" --side affirmative --format 华辩 --name "终端验证队"
node workbench/cli.js outline generate          # 真实模型 33.2s：4 定义 / 4 论点 / 4 预判 / 6 质询 / 3 底线 / 3 让步 / 5 辩位分工 / 3 轮模考
node workbench/cli.js suggestions generate      # 真实模型 21.8s：8 条建议（正查/反查/口径核实）
node workbench/cli.js research --suggestion 1   # 未配置搜索 Key → 明确提示改手动添加（预期行为）
# 手动补 4 条可追溯资料并关联到证据需求 / 检索建议（均标记已核实 + 高可信）
node workbench/cli.js materials add --title "中国互联网络发展状况统计报告（第55次）" ... --need 1 --suggestion 1 --verified --cred high
node workbench/cli.js materials add --title "国务院《新一代人工智能发展规划》（国发〔2017〕35号）" ... --need 3 --suggestion 3 --verified --cred high
node workbench/cli.js materials add --title "Stanford HAI《人工智能指数报告2025》" ... --need 2 --suggestion 2 --verified --cred high
node workbench/cli.js materials add --title "世界经济论坛《Future of Jobs Report 2025》" ... --need 5 --suggestion 5 --verified --cred high
node workbench/cli.js materials                   # 4 条资料、4/4 已核实、4/8 证据需求覆盖、4/8 建议已检索
node workbench/cli.js debate run --preset full    # 真实模型 8 轮全真，27.3s；27 处有效引用，0 处编造；工具调用 15 次
node workbench/cli.js validate                    # 报告 vr_d84cfd9454
node workbench/cli.js review                      # 复盘：指标 + 明细 + 低分项回补 + 建议
node workbench/cli.js export                      # 导出完整备赛文档（45KB）
node workbench/cli.js review --export             # 导出复盘 Markdown
```

> 资料标题/摘录中的数据仅记录演练引用，**引用前须核对原始出处与口径**；工作台也始终提示「数据与出处亲自核实，AI 不编数据」。

## 结果摘要（`00-summary.json`）

| 项目 | 结果 |
|---|---|
| 提纲 | 4 定义 / 4 论点 / 4 预判 / 6 质询（摸打结堵）/ 3 底线 / 3 让步 / 5 辩位分工 / 3 轮模考；就绪度 65 → 90（可上场） |
| 检索建议 | 8 条（每条 4–5 个检索词，含 support / counter / verify） |
| 共享资料 | 4 条，4/4 已核实，4/8 证据需求覆盖，4/8 建议已检索（未配置搜索 Key，手动补齐） |
| 模拟开赛 | 8 轮全真：8 条发言，有效引用 27 处、**编造/越界引用 0**、工具调用 15 次（模型先 `search_library` 检索共享资料再发言） |
| 验证指标 | readiness 90、evidenceCoverage 50%、searchedSuggestionRate 50%、prepCitationShare 100%、citationValidity 100%、argumentCoverage 100%、mechanismCoverage 100%、opponentHitRate 100% |
| 综合落地分 | **85.5 / 100**（权重 20/15/10/20/15/5/5/10） |
| 复盘回补项 | 证据覆盖率 50%（缺 4 项证据需求）、检索执行率 50%（4 条建议待检索） |
| 耗时 | 提纲 33.2s｜检索建议 21.8s｜8 轮模拟开赛 27.3s｜验证 <1s |

## 本目录文件

| 文件 | 内容 |
|---|---|
| `00-summary.json` | 本次演练摘要（房间/辩论/验证/建议） |
| `01-room.json` | 演练房间完整序列化（提纲、共享资料、验证报告） |
| `02-debate.json` | 模拟辩论记录（8 轮发言、引用、工具调用） |
| `03-validation-report.json` | 验证报告（8 指标、计数、逐项明细、口径、建议） |

> 房间与模拟辩论原始记录还在本地 `backend/data/` 与 `backend/data/workbench/`（不进版本库）；这些文件来自本次演练的临时数据目录副本。复跑命令见 [`workbench/README.md`](../../workbench/README.md)。

## 与 Web 版真实演练的对比

| | Web 版真实演练（2026-12-22，`docs/real-run/`） | 终端工作台真实演练（2026-12-23，本目录） |
|---|---|---|
| 辩题 | 年轻人热衷于找搭子是一种社交降级 | 人工智能的发展利大于弊 |
| 开赛方式 | 启动后端 + SSE 观战房间 + 主持 run-all | 进程内 `DebateEngine`，终端流式输出，无观战房间 |
| 轮次 | 4 轮 | 8 轮全真（一至四辩） |
| 共享资料 | 3 条（2 条未核实） | 4 条（全部已核实，均关联需求/建议） |
| 有效/无效引用 | 6 / 0 | 27 / 0 |
| 综合落地分 | 71（良好） | 85.5（优秀） |

> 分数不可直接横向比较（辩题、论点数量、轮次、资料准备度都不同）；两份演练都说明：**共享资料带入模拟辩论并关联证据需求后，引用可追溯性与论点/机制覆盖能跑出可解释的结果**，低分项对应到具体回补动作（补证据需求、执行检索）。指标为启发式自动体检，仍需结合教练/评委 rubric 人工复盘。
