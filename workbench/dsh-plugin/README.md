# 辩论备赛工作台（dsh-debate-workbench）

在 DeepSeek-Harness 里接入 debate-arena 的终端备赛工作台：一个模型工具、一个斜杠命令、一个内嵌技能和一个插件详情页。

![辩论备赛工作台：两个交错的辩论气泡与备赛笔记](preview.svg)

它在 DSH 里提供三处入口，共用同一个工作台 CLI（`debate-arena/workbench/cli.js`）：

- **模型工具 `debate_workbench`**：参数 `args` 是工作台 CLI 参数数组，`mock:true` 追加 `--mock` 离线演示，`room` 追加 `--room` 临时指定房间。返回工作台文本输出（超长截断并提示）。适合让模型按 `guide` 的下一步执行整个备赛流程。
- **斜杠命令 `/workbench`**：用户直接运行工作台命令，默认 `status`。例如 `/workbench guide`、`/workbench --mock debate run --preset quick`。
- **技能 `debate-workbench`**：一步步备赛的操作说明（第 0–8 步、常见问题、红线）；用户输入 `/debate-workbench` 可注入本轮对话，模型也可通过技能工具加载。

数据保存在 `debate-arena/backend/data/`（房间/资料/状态/模拟辩论/验证报告），导出在 `workbench/out/`；不启动网站、不需要浏览器。

## 安装

1. 确认已安装 Node.js 22+ 并准备好 debate-arena 仓库（本插件位于 `<仓库>/workbench/dsh-plugin/`）。
2. 在 DSH 会话中让 `plugin_manager` 执行 `install_bundle`，`target` 填该目录的**绝对路径**（或打开 **插件** 页 → **添加插件** 选择目录）。本地目录安装是链接方式，修改插件文件后重启/重载即可生效。
3. 无需把仓库复制到别处；插件会相对自身定位仓库根目录，也可在插件行 `config.repoRoot` 或环境变量 `DEBATE_ARENA_ROOT` 显式指定。

> 也可在终端运行 `dsh plugin --profile <profile> add "<仓库>/workbench/dsh-plugin"`。首次使用会自动配置 `pnpm`，无需构建脚本。

## 常见使用方式

先看状态，再跟着引导一步步走：

```text
/workbench                     # status：当前房间、进度、下一步
/workbench guide               # 5 维得分、8 步进度、建议下一步
/workbench outline generate    # 真实模型，约 30–120 秒
/workbench suggestions generate
/workbench materials add --title "…" --content "…" --url "https://…" --need 1 --verified --cred high
/workbench debate run --preset quick   # 先用 2 轮快速验证
/workbench validate
/workbench review
```

- 没有模型 Key、或想先熟悉流程：工具传 `mock:true`，或命令加 `--mock`（离线演示，假模型+假搜索，秒回；发言与提纲是演示内容，并故意带一个编造引用用于展示校验）。
- 真实模型生成提纲/开赛需要 30–120 秒；工具默认超时 10 分钟，超时会终止并把原因写进输出。
- 房间：`status` / `room list` 查看，`room create "辩题" --side affirmative --format 华辩` 新建，`room use <序号|ID|邀请码>` 切换；`room` 参数（或 `--room`）只临时指定，不改当前房间。
- 工作台 CLI 完整命令见 `workbench/README.md`；技能说明见 `skills/debate-workbench/SKILL.md`。

## 依赖与边界

- 运行需要本机有 Node.js 22+（DSH 自带 Electron 以 `ELECTRON_RUN_AS_NODE=1` 方式运行子进程，无需额外 Node 安装）以及可用的 `debate-arena` 仓库（含 `workbench/cli.js`）。
- 工作台会读写 `debate-arena/backend/data/` 下的本地数据，并在调用真实模型/搜索时消耗相应 API 额度；`--mock` 不联网。
- 模型 Key 由工作台 CLI 自己读取（环境变量 / `backend/.env` / 本机 hermes 配置兜底），插件不读取、不缓存、不打印 Key；请勿在命令或对话里粘贴 Key。
- 不会启动 Web 服务或浏览器；不修改 `backend/src/prep/**`、`backend/src/realtime/**` 的既有职责。
- 限制：提纲、检索建议与模拟辩论发言都是模型草稿，数据和出处必须由用户核实；验证报告的 8 项指标是自动体检，不替代人工评委 rubric；模拟开赛为顺序发言，不含真实计时与自由辩抢麦。

