#!/usr/bin/env node
/**
 * 终端备赛工作台入口。
 *
 *   node workbench/cli.js                                 交互式菜单（一步步走完备赛）
 *   node workbench/cli.js <命令> [参数]                    单条命令，如 status / guide / outline generate
 *   node workbench/cli.js --mock <命令>                    离线演示（假模型 + 假搜索）
 *   node workbench/cli.js --json <命令>                    机器可读输出
 *
 * 其他入口：
 *   node workbench/cli.js help                             全部命令与流程
 *   node workbench/cli.js repl                             显式进入交互菜单
 *
 * 环境变量（可选）：
 *   OPENAI_API_KEY / OPENAI_BASE_URL / DEFAULT_MODEL       真实模型（也读 backend/.env）
 *   PREP_DATA_FILE                                         备赛数据文件（默认 backend/data/prep-state.json）
 *   WORKBENCH_STATE_FILE / WORKBENCH_HOME                  工作台状态/模拟辩论记录位置
 *   WORKBENCH_OUT_DIR                                      导出目录（默认 workbench/out）
 *   WORKBENCH_MEMBER_ID / WORKBENCH_MEMBER_NAME            工作台成员身份（默认 m_workbench / 姜霖钢）
 */
const { createWorkbench } = require('./lib/runtime');
const { runCli } = require('./lib/commands');
const { startRepl } = require('./lib/repl');

function wantsHelp(argv) {
  return argv.length === 0 || argv[0] === 'repl' || argv[0] === 'menu';
}

async function main() {
  const raw = process.argv.slice(2);
  // 允许把全局选项放在命令前后任意位置
  const mock = raw.includes('--mock');
  const json = raw.includes('--json');
  const noColor = raw.includes('--no-color');
  const color = noColor || json ? false : Boolean(process.stdout.isTTY) || process.env.FORCE_COLOR === '1';

  let wb;
  try {
    wb = createWorkbench({ mock });
  } catch (e) {
    console.error(`✗ 工作台初始化失败：${e.message}`);
    process.exit(1);
  }

  // 无命令 → 交互菜单；`repl`/`menu` → 交互菜单；`-h/--help/help` → 命令帮助
  const positionalOnly = raw.filter(a => !a.startsWith('-'));
  const isHelp = raw.some(a => a === '-h' || a === '--help') || positionalOnly[0] === 'help';
  const isRepl = positionalOnly[0] === 'repl' || positionalOnly[0] === 'menu';
  if (isRepl || (raw.length === 0 && !isHelp)) {
    await startRepl(wb, { color });
    return;
  }
  if (raw.length === 0 || isHelp) {
    const code = await runCli(wb, ['help', ...positionalOnly.slice(1)], { color, json });
    process.exitCode = code;
    return;
  }
  const code = await runCli(wb, raw, { color, json });
  process.exitCode = code;
}

main().catch((e) => {
  console.error(`✗ ${e.message || e}`);
  process.exitCode = 1;
});
