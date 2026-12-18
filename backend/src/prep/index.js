/**
 * 备赛辅助模块入口（供 routes/prep.js 与测试使用）。
 * 解耦：备赛域只依赖 aiService / webSearch / utils；不依赖 debateEngine、realtime、analysisService。
 */
const { createPrepService, DEFAULT_DATA_FILE, hydrateRoom } = require('./service');
const { buildGuide, GUIDE_WEIGHTS, SOURCE_PRIORITY, inferDebateType } = require('./guide');
const { buildValidationReport, extractKeywords, WEIGHTS } = require('./validation');
const { buildExportMarkdown, buildExportFilename } = require('./export');
const {
  buildOutlineMessages,
  buildEvidenceMessages,
  normalizeOutlineOutput,
  normalizeEvidenceOutput,
  OUTLINE_SYSTEM,
  EVIDENCE_SYSTEM,
} = require('./prompts');
const { serializeRoom, serializeRoomSummary, emptyDossier, emptyRoom } = require('./serialize');
const { PrepError } = require('./errors');
const constants = require('./constants');

module.exports = {
  createPrepService,
  DEFAULT_DATA_FILE,
  hydrateRoom,
  buildGuide,
  GUIDE_WEIGHTS,
  SOURCE_PRIORITY,
  inferDebateType,
  buildValidationReport,
  extractKeywords,
  WEIGHTS,
  buildExportMarkdown,
  buildExportFilename,
  buildOutlineMessages,
  buildEvidenceMessages,
  normalizeOutlineOutput,
  normalizeEvidenceOutput,
  OUTLINE_SYSTEM,
  EVIDENCE_SYSTEM,
  serializeRoom,
  serializeRoomSummary,
  emptyDossier,
  emptyRoom,
  PrepError,
  constants,
};
