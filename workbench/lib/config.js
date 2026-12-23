/**
 * 工作台运行时配置：
 * - 模型：优先现有环境变量，其次 backend/.env，最后本机 hermes/.env 的 DEEPSEEK_API_KEY（只读，不复制、不打印）；
 * - 搜索：由 backend/src/search/webSearch.js 按环境变量解析（博查 / Tavily）；
 * - --mock：离线演示模式（假模型 + 假搜索，不联网、不花钱），用于演示与自动化测试。
 *
 * 任何情况下都不会把 apiKey 写进输出文件或日志。
 */
const fs = require('fs');
const path = require('path');
const {
  BACKEND_DIR,
  loadEnv,
  isUsableKey,
  searchProviderName,
} = require('./common');

const MOCK_LABEL = 'mock-model（离线演示）';

let mockInstalled = false;

function readEnvValue(file, name) {
  try {
    if (!fs.existsSync(file)) return '';
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m || m[1] !== name) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      return v;
    }
  } catch { /* ignore */ }
  return '';
}

function localKeyFiles() {
  const files = [];
  if (process.env.WORKBENCH_KEY_FILE) files.push(process.env.WORKBENCH_KEY_FILE);
  const local = process.env.LOCALAPPDATA || process.env.USERPROFILE;
  if (local) files.push(path.join(local, 'hermes', '.env'));
  return files;
}

/** 安装离线假模型（dev-mock 的 mockChat/mockEvidenceSuggestions）。 */
function installMockModel() {
  if (mockInstalled) return;
  const mock = require(path.join(BACKEND_DIR, 'scripts', 'dev-mock.js'));
  const { setClientFactory } = require(path.join(BACKEND_DIR, 'src', 'services', 'aiService.js'));
  setClientFactory(() => ({
    chat: {
      completions: {
        create: async (params) => {
          const body = {
            messages: params.messages,
            tools: params.tools,
            tool_choice: params.tool_choice,
          };
          const chunks = mock.mockChat(body);
          return (async function* gen() {
            for (const c of chunks) yield c;
          })();
        },
      },
    },
  }));
  mockInstalled = true;
}

/** 是否使用离线演示检索。 */
function createMockSearchProvider() {
  const mock = require(path.join(BACKEND_DIR, 'scripts', 'dev-mock.js'));
  return {
    name: 'mock',
    async search(query, opts = {}) {
      const count = Math.min(Math.max(Number(opts.count) || 5, 1), 10);
      const json = mock.mockSearch({ query });
      const items = json?.data?.webPages?.value || [];
      return items.slice(0, count).map(it => ({
        title: it.name,
        url: it.url,
        snippet: it.summary,
        site: it.siteName,
        date: it.datePublished,
      }));
    },
  };
}

/**
 * @param {{mock?: boolean, model?: string, baseURL?: string, keyFile?: string}} opts
 * @returns {{mock:boolean, modelConfig:object, modelLabel:string, keySource:string,
 *            searchConfigured:boolean, searchLabel:string, searchProvider:object|null}}
 */
function resolveRuntime(opts = {}) {
  const mock = opts.mock === true || process.env.WORKBENCH_MOCK === '1';
  if (mock) {
    installMockModel();
    const searchProvider = createMockSearchProvider();
    return {
      mock: true,
      modelConfig: { model: 'mock-model' },
      modelLabel: MOCK_LABEL,
      keySource: '离线演示',
      searchConfigured: true,
      searchLabel: '离线演示搜索',
      searchProvider,
    };
  }

  loadEnv();
  let keySource = '';
  if (isUsableKey(process.env.OPENAI_API_KEY)) {
    keySource = '环境变量 / backend/.env';
  } else if (isUsableKey(process.env.DEEPSEEK_API_KEY)) {
    process.env.OPENAI_API_KEY = process.env.DEEPSEEK_API_KEY;
    if (!process.env.OPENAI_BASE_URL) process.env.OPENAI_BASE_URL = 'https://api.deepseek.com/v1';
    if (!process.env.DEFAULT_MODEL) process.env.DEFAULT_MODEL = 'deepseek-chat';
    keySource = '环境变量 DEEPSEEK_API_KEY';
  } else {
    // 本机已配置的 hermes DeepSeek Key 兜底（只读，不落盘、不打印）
    const files = opts.keyFile ? [opts.keyFile] : localKeyFiles();
    for (const file of files) {
      const key = readEnvValue(file, 'DEEPSEEK_API_KEY');
      if (isUsableKey(key)) {
        process.env.OPENAI_API_KEY = key;
        if (!process.env.OPENAI_BASE_URL) process.env.OPENAI_BASE_URL = 'https://api.deepseek.com/v1';
        if (!process.env.DEFAULT_MODEL) process.env.DEFAULT_MODEL = 'deepseek-chat';
        keySource = '本机 DeepSeek 配置';
        break;
      }
    }
  }

  const baseURL = opts.baseURL || process.env.OPENAI_BASE_URL || 'https://api.deepseek.com/v1';
  const model = opts.model || process.env.DEFAULT_MODEL || 'deepseek-chat';
  let modelConfig = {};
  const hasKey = isUsableKey(process.env.OPENAI_API_KEY);
  if (hasKey) modelConfig = { baseURL, apiKey: process.env.OPENAI_API_KEY, model };

  // 搜索：真实模式由 webSearch 按环境解析
  const { getSearchProvider } = require(path.join(BACKEND_DIR, 'src', 'search', 'webSearch.js'));
  const provider = getSearchProvider();
  const searchConfigured = Boolean(provider);
  const searchLabel = searchConfigured
    ? `联网搜索 ${searchProviderName() || provider.name}`
    : '联网搜索未配置（可用「共享资料」手动补充）';

  return {
    mock: false,
    modelConfig,
    modelLabel: hasKey ? `${model} @ ${baseURL.replace(/\/+$/, '').replace(/\/(v1|v1beta)$/, '')}` : `${model}（未检测到可用 API Key，生成类操作将失败）`,
    keySource: hasKey ? keySource || '环境变量' : '未配置',
    searchConfigured,
    searchLabel,
    searchProvider: provider,
  };
}

/** 输出用配置摘要（不含 Key）。 */
function publicRuntimeInfo(rt) {
  return {
    mock: rt.mock,
    model: rt.modelLabel,
    keySource: rt.keySource,
    searchConfigured: rt.searchConfigured,
    search: rt.searchLabel,
  };
}

module.exports = {
  resolveRuntime,
  publicRuntimeInfo,
  installMockModel,
  createMockSearchProvider,
  MOCK_LABEL,
};
