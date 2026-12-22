/**
 * 备赛模块入口（供 routes/prep.js 与测试使用）。
 * 解耦：备赛域只依赖 aiService / webSearch / utils；不依赖 debateEngine、realtime、analysisService。
 */
const {
  createPrepService,
  DEFAULT_DATA_FILE,
  hydrateRoom,
  normalizeDossierPatch,
} = require('./service');
const {
  buildGuide,
  buildTrainingCards,
  buildDrillPlan,
  GUIDE_WEIGHTS,
  SOURCE_PRIORITY,
  inferDebateType,
} = require('./guide');
const { buildValidationReport, extractKeywords, WEIGHTS } = require('./validation');
const { buildExportMarkdown, buildExportFilename } = require('./export');
const {
  buildOutlineMessages,
  buildEvidenceMessages,
  normalizeOutlineOutput,
  normalizeEvidenceOutput,
  OUTLINE_SYSTEM,
  EVIDENCE_SYSTEM,
  QUERY_KINDS,
  QUERY_KIND_LABEL,
} = require('./prompts');
const {
  serializeRoom,
  serializeRoomSummary,
  emptyDossier,
  emptyRoom,
  emptyLogicChain,
  emptyMootPlan,
  withCompatDossier,
} = require('./serialize');
const { PrepError } = require('./errors');
const constants = require('./constants');

module.exports = {
  createPrepService,
  DEFAULT_DATA_FILE,
  hydrateRoom,
  normalizeDossierPatch,
  buildGuide,
  buildTrainingCards,
  buildDrillPlan,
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
  QUERY_KINDS,
  QUERY_KIND_LABEL,
  serializeRoom,
  serializeRoomSummary,
  emptyDossier,
  emptyRoom,
  emptyLogicChain,
  emptyMootPlan,
  withCompatDossier,
  PrepError,
  constants,
};
