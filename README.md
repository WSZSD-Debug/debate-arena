# AI 辩论竞技场

多个 LLM 辩手按华语辩论赛制轮流发言。每个辩手是一个**工具调用 Agent**：发言前自己决定是否检索资料库、是否联网搜索，发言中的事实用 `[S编号]` 标注来源，系统再校验引用是否真实存在。

技术栈：Node.js · Express · React · Vite · OpenAI 兼容 API（默认 DeepSeek）· SSE

## 功能

- **辩手 Agent**：基于 Function Calling 的 ReAct 循环。模型可调用 `search_library`（检索本场资料库）和 `web_search`（联网搜索），每轮最多搜索 2 次、最多 4 步，最后一步强制 `tool_choice: "none"`，保证一定给出发言。
- **资料研究 Agent**：输入辩题后，模型自己规划 3–4 个搜索词并多次联网搜索，再只根据搜索结果整理材料。每条材料必须写明来源编号，**找不到真实来源的材料直接丢弃**。
- **资料库检索（RAG）**：材料和搜索到的网页存进本场资料库，按 300 字切块，用中文二元组（bigram）分词的 BM25 检索，不依赖向量模型。同一网址只入库一次。
- **引用校验**：从发言中提取 `[S1]`、`[S1, S3]`、`【S2】` 等引用，对照资料库区分真实来源和模型编造的编号，前端分别展示。
- **流式展示**：SSE 推送 `round_start / tool_call / tool_result / chunk / round_end` 事件，前端实时显示 Agent 在搜什么、搜到几条，然后逐字显示发言。
- **上下文控制**：最近 6 条发言保留全文，更早的只保留开头 80 字。
- 8 个辩位、7 种辩手风格模板，支持 4v4 / 2v2 等赛制，单轮推进或自动跑完。

## 目录

```
backend/src
  agent/runAgent.js    工具调用循环（流式 tool_calls 拼接、错误回传、步数上限）
  agent/tools.js       search_library / web_search 工具定义与执行
  agent/citations.js   引用提取与校验
  rag/bm25.js          中文 bigram 分词 + BM25
  rag/library.js       资料库：切块、去重、按来源限额检索
  search/webSearch.js  博查 / Tavily 搜索，结果缓存
  services/            辩论引擎、辩题分析、资料研究 Agent
backend/test           node:test 测试（用假模型，不需要 Key）
backend/scripts/dev-mock.js  离线演示：假模型 + 假搜索
frontend/src           React 前端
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

**真实运行**：把 `backend/.env.example` 复制为 `backend/.env`，填入搜索 Key（[博查](https://open.bochaai.com) 或 Tavily），然后 `npm start`。大模型 Key 在页面顶部填写。不填搜索 Key 时辩手只用资料库，材料由模型直接生成并标记为"未验证"。

## 测试

```bash
cd backend && npm test
```

15 个测试，覆盖：流式 tool_calls 拼接、工具结果回传、最后一步禁止调用工具、非法参数和未知工具的容错、搜索次数上限、BM25 检索排序、引用校验、研究 Agent 丢弃无来源材料、SSE 接口端到端。

## 已知局限

- 辩论状态存在内存里，重启后端会丢失。
- 联网搜索只用搜索引擎返回的摘要，没有抓取网页全文。
- BM25 是词面匹配，同义改写的召回不如向量检索。
- 引用校验只能确认编号存在，不能确认发言内容与原文一致。
