/** 插件常量集中定义（避免命令名在两处漂移）。 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL_NAME = 'debate_workbench';
/** Host 全局参数命令名（用户手输 /wb …）。 */
export const COMMAND_NAME = 'wb';
export const SKILL_NAME = 'debate-workbench';

/** 工具/命令默认超时：10 分钟（真实模型完整提纲/开赛通常 30–120 秒）。 */
export const DEFAULT_TIMEOUT_MS = 600_000;
/** 工具返回给模型的文本上限（字符）。 */
export const MAX_OUTPUT_CHARS = 18_000;
/** /wb 斜杠命令返回文本上限（字符）。 */
export const MAX_COMMAND_OUTPUT_CHARS = 15_000;
/** 子进程采集内存上限（字节/字符近似）：超过后保留头部与尾部，丢弃中间，防止异常输出撑爆内存。 */
export const CAPTURE_LIMIT_CHARS = 128 * 1024;
/** 单次调用参数总字节上限（Windows 命令行限制 32KB，留余量给路径与 node 参数）。 */
export const MAX_ARG_BYTES = 16_000;
/** 单次调用参数个数上限。 */
export const MAX_ARG_COUNT = 80;
/** Host 面板接口单请求体上限（10MB 足够粘贴较长资料摘录，同时防止超大 body）。 */
export const MAX_HTTP_BODY_BYTES = 10 * 1024 * 1024;

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
/** 插件包根目录（`package.json` 所在目录）。 */
export const PKG_ROOT = path.resolve(LIB_DIR, '..');

/** 面板侧边栏标签 id 与 `main` 插槽 key（两者一致 DSH 才会自动切换主区域）。 */
export const PANEL_ID = 'debate-workbench';
