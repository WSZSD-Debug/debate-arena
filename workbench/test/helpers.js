const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkbench } = require('../lib/runtime');

/** 每个测试用独立临时目录（备赛数据、工作台状态、模拟辩论、导出），互不污染真实数据。 */
function tempPaths() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-test-'));
  return {
    root,
    dataFile: path.join(root, 'prep-state.json'),
    stateFile: path.join(root, 'state.json'),
    debatesDir: path.join(root, 'debates'),
    outDir: path.join(root, 'out'),
  };
}

function createWorkbenchWithMock(overrides = {}) {
  return createWorkbench({ mock: true, ...tempPaths(), ...overrides });
}

module.exports = { tempPaths, createWorkbenchWithMock };
