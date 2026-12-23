/**
 * 备赛模块业务服务（房间/共享资料/提纲/检索建议/检索/验证/导出）。
 *
 * 解耦红线：本文件只依赖通用基础设施（search/webSearch、services/aiService、utils/json）
 * 与 prep 内部模块；不 require services/debateEngine、realtime/**、routes/debate、analysisService。
 *
 * 持久化：JSON 文件（默认 backend/data/prep-state.json，可用 PREP_DATA_FILE 覆盖）。
 * - 目录自动创建；写入采用「临时文件 + rename」原子替换；读写失败仅告警不使请求崩溃。
 * - 只落盘房间事实数据；modelConfig（可能含 apiKey）从不写入、不返回。
 * - 测试可注入 dataFile（传 null 或 ':memory:' 为纯内存）与 searchProvider（含 null 表示未配置搜索）。
 */
const fs = require('fs');
const path = require('path');
const { getSearchProvider } = require('../search/webSearch');
const {
  SIDES,
  SIDE_LABEL,
  FORMATS,
  DEBATE_TYPES,
  MATERIAL_TYPES,
  CREDIBILITY,
  ARG_PRIORITIES,
  OPP_PRIORITIES,
  ADVANTAGES,
  CROSS_STAGES,
  POSITIONS,
  LIMITS,
  asString,
  cleanText,
  truncate,
  isPlainObject,
  makeId,
  makeCode,
  canonicalUrl,
  parseHttpUrl,
  normalizeTags,
  normalizeCrossStage,
  normalizePosition,
  nowIso,
  clone,
} = require('./constants');
const { PrepError } = require('./errors');
const {
  emptyDossier,
  emptyRoom,
  emptyLogicChain,
  emptyMootPlan,
  withCompatDossier,
  serializeRoom,
  serializeRoomSummary,
} = require('./serialize');
const { buildGuide } = require('./guide');
const {
  buildOutlineMessages,
  buildEvidenceMessages,
  normalizeOutlineOutput,
  normalizeEvidenceOutput,
} = require('./prompts');
const { callJsonModel } = require('./model');
const { buildValidationReport } = require('./validation');
const { buildExportMarkdown } = require('./export');

const DEFAULT_DATA_FILE = path.resolve(__dirname, '../../data/prep-state.json');

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 把持久化文件里的房间补齐默认结构（容错旧版本/缺字段；新字段见 docs/calibration-spec.md §2） */
function hydrateRoom(raw) {
  const base = emptyRoom();
  const room = { ...base, ...(isPlainObject(raw) ? raw : {}) };
  room.members = Array.isArray(room.members) ? room.members : [];
  room.materials = Array.isArray(room.materials) ? room.materials : [];
  room.validationReports = Array.isArray(room.validationReports) ? room.validationReports : [];
  const d = isPlainObject(raw && raw.dossier) ? raw.dossier : {};
  room.dossier = withCompatDossier({ ...emptyDossier(), ...d });
  for (const key of [
    'definitions', 'battlefields', 'arguments', 'opposingArguments', 'crossExamination', 'evidenceSuggestions',
    'redLines', 'concessions', 'positionPlan',
  ]) {
    if (!Array.isArray(room.dossier[key])) room.dossier[key] = [];
  }
  if (room.dossier.criterion !== null && !isPlainObject(room.dossier.criterion)) room.dossier.criterion = null;
  if (isPlainObject(room.dossier.criterion)) {
    room.dossier.criterion = {
      main: asString(room.dossier.criterion.main),
      alternatives: Array.isArray(room.dossier.criterion.alternatives) ? room.dossier.criterion.alternatives : [],
      defense: asString(room.dossier.criterion.defense),
      opponentCriterion: asString(room.dossier.criterion.opponentCriterion),
    };
  }
  if (!isPlainObject(room.dossier.mootPlan)) room.dossier.mootPlan = emptyMootPlan();
  if (!Array.isArray(room.dossier.mootPlan.rounds)) room.dossier.mootPlan.rounds = [];
  if (!Array.isArray(room.dossier.mootPlan.rules)) room.dossier.mootPlan.rules = [];
  room.side = SIDES.includes(room.side) ? room.side : 'affirmative';
  room.format = FORMATS.includes(room.format) ? room.format : '华辩';
  room.debateType = DEBATE_TYPES.includes(room.debateType) ? room.debateType : 'auto';
  return room;
}

/** 校验并规范化「成员操作」的 memberId（缺省/非成员 → 403） */
function requireMember(room, memberId) {
  const id = asString(memberId).trim();
  if (!id) throw new PrepError(403, '无权限：缺少成员身份（memberId）');
  const member = (room.members || []).find(m => m && m.id === id);
  if (!member) throw new PrepError(403, '无权限：你不是该备赛房间的成员');
  return member;
}

/** 可选 memberId：未传则放行；传了但不是成员 → 403（outline / evidence-suggestions / validation） */
function requireOptionalMember(room, memberId) {
  if (memberId === undefined || memberId === null || asString(memberId).trim() === '') return null;
  return requireMember(room, memberId);
}

function cleanMemberName(raw, { fallback = '' } = {}) {
  const s = asString(raw).trim();
  if (!s) return fallback;
  if (s.length > LIMITS.memberName) throw new PrepError(400, `成员昵称不能超过 ${LIMITS.memberName} 字`);
  return s;
}

function cleanRefId(raw) {
  if (raw === undefined || raw === null) return null;
  const s = asString(raw).trim();
  if (!s) return null;
  return s.slice(0, LIMITS.idLen);
}

function cleanRoomName(raw) {
  const s = asString(raw).trim();
  if (!s) throw new PrepError(400, '队伍名称不能为空');
  if (s.length > LIMITS.roomName) throw new PrepError(400, `队伍名称不能超过 ${LIMITS.roomName} 字`);
  return s;
}

function cleanTopic(raw) {
  const s = asString(raw).trim();
  if (!s) throw new PrepError(400, '辩题不能为空');
  if (s.length > LIMITS.topic) throw new PrepError(400, `辩题不能超过 ${LIMITS.topic} 字`);
  return s;
}

function cleanSide(raw) {
  if (!SIDES.includes(raw)) throw new PrepError(400, '持方取值不合法，应为 affirmative / negative / both');
  return raw;
}

function cleanFormat(raw) {
  if (!FORMATS.includes(raw)) throw new PrepError(400, '赛制取值不合法，应为 华辩 / 新国辩 / 奥瑞冈 / 其他');
  return raw;
}

function cleanDebateType(raw) {
  if (!DEBATE_TYPES.includes(raw)) throw new PrepError(400, '辩题类型取值不合法，应为 value / policy / auto');
  return raw;
}

function validateCredibility(raw) {
  if (raw === null || raw === '') return null;
  if (!CREDIBILITY.includes(raw)) throw new PrepError(400, '可信度取值不合法，应为 high / medium / low / unverified 或 null');
  return raw;
}

function findMaterialOrThrow(room, mid) {
  const material = (room.materials || []).find(m => m && m.id === String(mid || ''));
  if (!material) throw new PrepError(404, '资料不存在或已被删除');
  return material;
}

function findSuggestion(room, suggestionId) {
  if (!suggestionId) return null;
  return (room.dossier.evidenceSuggestions || []).find(s => s && s.id === suggestionId) || null;
}

/** 把资料挂到检索建议上：合并 materialIds 并置为 searched */
function linkMaterialToSuggestion(room, suggestionId, materialId) {
  const sug = findSuggestion(room, suggestionId);
  if (!sug) return false;
  if (!Array.isArray(sug.materialIds)) sug.materialIds = [];
  if (!sug.materialIds.includes(materialId)) sug.materialIds.push(materialId);
  sug.status = 'searched';
  return true;
}

function unlinkMaterialFromSuggestions(room, materialId) {
  for (const s of room.dossier.evidenceSuggestions || []) {
    if (s && Array.isArray(s.materialIds)) s.materialIds = s.materialIds.filter(id => id !== materialId);
  }
}

/** 规范化模型输出异常（非 PrepError 一律包成 502，避免泄漏内部错误细节） */
function normalizeOr502(fn, label) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof PrepError) throw e;
    throw new PrepError(502, `${label}失败：模型输出无法规范化，请重试`);
  }
}

// ------------------------- 提纲 PATCH 规范化 -------------------------

function normalizeDossierPatch(patch, currentDossier) {
  const current = { ...emptyDossier(), ...(currentDossier || {}) };
  const out = {};

  if (has(patch, 'definitions')) {
    if (!Array.isArray(patch.definitions)) throw new PrepError(400, 'definitions 应为数组');
    const definitions = [];
    const seen = new Set();
    for (const raw of patch.definitions) {
      if (!isPlainObject(raw)) continue;
      const term = cleanText(raw.term, LIMITS.term);
      if (!term || seen.has(term)) continue;
      seen.add(term);
      const definition = cleanText(raw.definition, LIMITS.definition);
      const note = cleanText(raw.note, LIMITS.note);
      definitions.push(note ? { term, definition, note } : { term, definition });
      if (definitions.length >= LIMITS.definitions) break;
    }
    out.definitions = definitions;
  }

  if (has(patch, 'criterion')) {
    const raw = patch.criterion;
    if (raw === null) {
      out.criterion = null;
    } else if (isPlainObject(raw)) {
      const mainRaw = cleanText(raw.main, LIMITS.criterionMain);
      const defense = cleanText(raw.defense, LIMITS.criterionDefense);
      const opponentCriterion = cleanText(raw.opponentCriterion, LIMITS.criterionOpponent);
      const alternatives = [];
      for (const alt of Array.isArray(raw.alternatives) ? raw.alternatives : []) {
        const text = cleanText(alt, LIMITS.criterionAltItem);
        if (!text || text === mainRaw || alternatives.includes(text)) continue;
        alternatives.push(text);
        if (alternatives.length >= LIMITS.criterionAlt) break;
      }
      let main = mainRaw;
      if (!main && alternatives.length > 0) main = alternatives.shift();
      out.criterion = main || alternatives.length || defense || opponentCriterion
        ? { main, alternatives, defense, opponentCriterion }
        : null;
    } else {
      throw new PrepError(400, 'criterion 应为对象或 null');
    }
  }

  if (has(patch, 'battlefields')) {
    if (!Array.isArray(patch.battlefields)) throw new PrepError(400, 'battlefields 应为数组');
    const battlefields = [];
    for (const raw of patch.battlefields) {
      if (!isPlainObject(raw)) continue;
      const name = cleanText(raw.name, LIMITS.battlefieldName);
      if (!name) continue;
      const item = { name };
      const note = cleanText(raw.note, LIMITS.battlefieldNote);
      if (note) item.note = note;
      if (ADVANTAGES.includes(raw.advantage)) item.advantage = raw.advantage;
      battlefields.push(item);
      if (battlefields.length >= LIMITS.battlefields) break;
    }
    out.battlefields = battlefields;
  }

  // 论点 + 证据需求：保留已有 id（按 id 或标题/描述匹配），缺失/非法/重复自动生成
  if (has(patch, 'arguments')) {
    if (!Array.isArray(patch.arguments)) throw new PrepError(400, 'arguments 应为数组');
    const oldArgs = Array.isArray(current.arguments) ? current.arguments : [];
    const oldArgIds = new Set(oldArgs.map(a => a.id).filter(Boolean));
    const oldArgByTitle = new Map();
    for (const a of oldArgs) {
      const key = String(a.title || '').trim();
      if (key && !oldArgByTitle.has(key)) oldArgByTitle.set(key, a);
    }
    const oldNeedIds = new Set();
    const oldNeedsByArg = new Map();
    for (const a of oldArgs) {
      const byDesc = new Map();
      for (const n of Array.isArray(a.evidenceNeeds) ? a.evidenceNeeds : []) {
        if (!n || !n.id) continue;
        oldNeedIds.add(n.id);
        const key = String(n.description || '').trim();
        if (key && !byDesc.has(key)) byDesc.set(key, n.id);
      }
      oldNeedsByArg.set(a.id, byDesc);
    }

    const usedArgIds = new Set();
    const usedNeedIds = new Set();
    const safeId = v => {
      const s = asString(v).trim();
      return s.length > 0 && s.length <= 48 && /^[A-Za-z0-9_-]+$/.test(s) ? s : '';
    };
    const makeUnique = (prefix, used) => {
      let id;
      let guard = 0;
      do {
        id = makeId(prefix, 4);
        guard++;
      } while (used.has(id) && guard < 100);
      used.add(id);
      return id;
    };
    const pickArgId = (rawId, title) => {
      const raw = isPlainObject(rawId) ? '' : asString(rawId).trim();
      if (safeId(raw) && oldArgIds.has(raw) && !usedArgIds.has(raw)) {
        usedArgIds.add(raw);
        return raw;
      }
      const old = oldArgByTitle.get(String(title || '').trim());
      if (old && !usedArgIds.has(old.id)) {
        usedArgIds.add(old.id);
        return old.id;
      }
      if (safeId(raw) && !usedArgIds.has(raw)) {
        usedArgIds.add(raw);
        return raw;
      }
      return makeUnique('arg', usedArgIds);
    };
    const pickNeedId = (rawId, argId, description) => {
      const raw = asString(rawId).trim();
      if (safeId(raw) && oldNeedIds.has(raw) && !usedNeedIds.has(raw)) {
        usedNeedIds.add(raw);
        return raw;
      }
      const byDesc = oldNeedsByArg.get(argId);
      const oldId = byDesc ? byDesc.get(String(description || '').trim()) : null;
      if (oldId && !usedNeedIds.has(oldId)) {
        usedNeedIds.add(oldId);
        return oldId;
      }
      if (safeId(raw) && !usedNeedIds.has(raw)) {
        usedNeedIds.add(raw);
        return raw;
      }
      return makeUnique('need', usedNeedIds);
    };

    const argumentsOut = [];
    for (const raw of patch.arguments) {
      if (!isPlainObject(raw)) continue;
      const title = cleanText(raw.title, LIMITS.argTitle);
      const claim = cleanText(raw.claim, LIMITS.argClaim);
      if (!title && !claim) continue;
      const finalTitle = title || truncate(claim, 40);
      const id = pickArgId(raw.id, finalTitle);
      const evidenceNeeds = [];
      for (const rn of Array.isArray(raw.evidenceNeeds) ? raw.evidenceNeeds : []) {
        const needRaw = isPlainObject(rn) ? rn : { description: rn };
        const description = cleanText(needRaw.description, LIMITS.needDescription);
        if (!description) continue;
        const needId = pickNeedId(needRaw.id, id, description);
        const type = MATERIAL_TYPES.includes(needRaw.type) ? needRaw.type : '其他';
        evidenceNeeds.push({ id: needId, description, type });
        if (evidenceNeeds.length >= LIMITS.needsPerArgument) break;
      }
      const rawLc = isPlainObject(raw.logicChain) ? raw.logicChain : {};
      argumentsOut.push({
        id,
        title: finalTitle,
        claim,
        mechanism: cleanText(raw.mechanism, LIMITS.argMechanism),
        logicChain: {
          sufficiency: cleanText(rawLc.sufficiency, LIMITS.logicChainItem),
          necessity: cleanText(rawLc.necessity, LIMITS.logicChainItem),
          clarity: cleanText(rawLc.clarity, LIMITS.logicChainItem),
        },
        evidenceNeeds,
        priority: ARG_PRIORITIES.includes(raw.priority) ? raw.priority : 'support',
      });
      if (argumentsOut.length >= LIMITS.arguments) break;
    }
    out.arguments = argumentsOut;

    // 论点被修改后，同步已有检索建议：只保留仍存在的论点，更新标题与失效 needId
    const argMap = new Map(argumentsOut.map(a => [a.id, a]));
    const synced = (Array.isArray(current.evidenceSuggestions) ? current.evidenceSuggestions : [])
      .filter(s => s && argMap.has(s.argumentId))
      .map(s => {
        const arg = argMap.get(s.argumentId);
        const needId = s.needId && arg.evidenceNeeds.some(n => n.id === s.needId) ? s.needId : null;
        return { ...s, argumentTitle: arg.title, needId };
      });
    out.evidenceSuggestions = synced;
    out.suggestionsGeneratedAt = synced.length > 0 ? current.suggestionsGeneratedAt || null : null;
  }

  if (has(patch, 'opposingArguments')) {
    if (!Array.isArray(patch.opposingArguments)) throw new PrepError(400, 'opposingArguments 应为数组');
    const old = Array.isArray(current.opposingArguments) ? current.opposingArguments : [];
    const oldIds = new Set(old.map(o => o.id).filter(Boolean));
    const oldByTitle = new Map();
    for (const o of old) {
      const key = String(o.title || '').trim();
      if (key && !oldByTitle.has(key)) oldByTitle.set(key, o);
    }
    const used = new Set();
    const opposingOut = [];
    for (const raw of patch.opposingArguments) {
      if (!isPlainObject(raw)) continue;
      const evidence = cleanText(raw.evidence, LIMITS.opposingEvidence);
      const title = cleanText(raw.title, LIMITS.opposingTitle) || truncate(evidence, 40);
      if (!title) continue;
      const rawId = asString(raw.id).trim();
      let id;
      if (rawId && /^[A-Za-z0-9_-]{1,48}$/.test(rawId) && oldIds.has(rawId) && !used.has(rawId)) {
        id = rawId;
      } else {
        const match = oldByTitle.get(title);
        if (match && !used.has(match.id)) id = match.id;
        else if (rawId && /^[A-Za-z0-9_-]{1,48}$/.test(rawId) && !used.has(rawId)) id = rawId;
        else {
          do { id = makeId('opp', 4); } while (used.has(id));
        }
      }
      used.add(id);
      opposingOut.push({
        id,
        title,
        evidence,
        counterData: cleanText(raw.counterData, LIMITS.counterData),
        response: cleanText(raw.response, LIMITS.opposingResponse),
        priority: OPP_PRIORITIES.includes(raw.priority) ? raw.priority : 'should',
      });
      if (opposingOut.length >= LIMITS.opposing) break;
    }
    out.opposingArguments = opposingOut;
  }

  if (has(patch, 'crossExamination')) {
    if (!Array.isArray(patch.crossExamination)) throw new PrepError(400, 'crossExamination 应为数组');
    const old = Array.isArray(current.crossExamination) ? current.crossExamination : [];
    const oldIds = new Set(old.map(c => c.id).filter(Boolean));
    const oldByQuestion = new Map();
    for (const c of old) {
      const key = String(c.question || '').trim();
      if (key && !oldByQuestion.has(key)) oldByQuestion.set(key, c);
    }
    const used = new Set();
    const crossOut = [];
    for (const raw of patch.crossExamination) {
      if (!isPlainObject(raw)) continue;
      const question = cleanText(raw.question, LIMITS.crossQuestion);
      if (!question) continue;
      const rawId = asString(raw.id).trim();
      let id;
      if (rawId && /^[A-Za-z0-9_-]{1,48}$/.test(rawId) && oldIds.has(rawId) && !used.has(rawId)) {
        id = rawId;
      } else {
        const match = oldByQuestion.get(question);
        if (match && !used.has(match.id)) id = match.id;
        else if (rawId && /^[A-Za-z0-9_-]{1,48}$/.test(rawId) && !used.has(rawId)) id = rawId;
        else {
          do { id = makeId('cx', 4); } while (used.has(id));
        }
      }
      used.add(id);
      crossOut.push({
        id,
        stage: CROSS_STAGES.includes(normalizeCrossStage(raw.stage)) ? normalizeCrossStage(raw.stage) : '',
        question,
        anchor: cleanText(raw.anchor, LIMITS.crossAnchor),
        expectedAnswer: cleanText(raw.expectedAnswer, LIMITS.crossExpected),
        followUp: cleanText(raw.followUp, LIMITS.crossFollowUp),
        pullBack: cleanText(raw.pullBack, LIMITS.crossPullBack),
        target: cleanText(raw.target, LIMITS.crossTarget),
      });
      if (crossOut.length >= LIMITS.cross) break;
    }
    out.crossExamination = crossOut;
  }

  // 底线与让步：redLines / concessions（缺 id 生成 red_/con_；已有 id 保留；去重；上限截断）
  if (has(patch, 'redLines')) {
    if (!Array.isArray(patch.redLines)) throw new PrepError(400, 'redLines 应为数组');
    const old = Array.isArray(current.redLines) ? current.redLines : [];
    const oldIds = new Set(old.map(r => r && r.id).filter(Boolean));
    const oldByStatement = new Map();
    for (const r of old) {
      const key = String((r && r.statement) || '').trim();
      if (key && !oldByStatement.has(key)) oldByStatement.set(key, r);
    }
    const used = new Set();
    const seenStatements = new Set();
    const redOut = [];
    for (const raw of patch.redLines) {
      if (!isPlainObject(raw)) continue;
      const statement = cleanText(raw.statement, LIMITS.redLineStatement);
      if (!statement || seenStatements.has(statement)) continue;
      seenStatements.add(statement);
      const rawId = asString(raw.id).trim();
      const safe = rawId && rawId.length <= 48 && /^[A-Za-z0-9_-]+$/.test(rawId);
      let id;
      if (safe && oldIds.has(rawId) && !used.has(rawId)) id = rawId;
      else {
        const match = oldByStatement.get(statement);
        if (match && !used.has(match.id)) id = match.id;
        else if (safe && !used.has(rawId)) id = rawId;
        else {
          do { id = makeId('red', 4); } while (used.has(id));
        }
      }
      used.add(id);
      redOut.push({
        id,
        statement,
        why: cleanText(raw.why, LIMITS.redLineWhy),
        pushBack: cleanText(raw.pushBack, LIMITS.redLinePushBack),
      });
      if (redOut.length >= LIMITS.redLines) break;
    }
    out.redLines = redOut;
  }

  if (has(patch, 'concessions')) {
    if (!Array.isArray(patch.concessions)) throw new PrepError(400, 'concessions 应为数组');
    const old = Array.isArray(current.concessions) ? current.concessions : [];
    const oldIds = new Set(old.map(c => c && c.id).filter(Boolean));
    const oldByItem = new Map();
    for (const c of old) {
      const key = String((c && c.item) || '').trim();
      if (key && !oldByItem.has(key)) oldByItem.set(key, c);
    }
    const used = new Set();
    const seenItems = new Set();
    const conOut = [];
    for (const raw of patch.concessions) {
      if (!isPlainObject(raw)) continue;
      const item = cleanText(raw.item, LIMITS.concessionItem);
      if (!item || seenItems.has(item)) continue;
      seenItems.add(item);
      const rawId = asString(raw.id).trim();
      const safe = rawId && rawId.length <= 48 && /^[A-Za-z0-9_-]+$/.test(rawId);
      let id;
      if (safe && oldIds.has(rawId) && !used.has(rawId)) id = rawId;
      else {
        const match = oldByItem.get(item);
        if (match && !used.has(match.id)) id = match.id;
        else if (safe && !used.has(rawId)) id = rawId;
        else {
          do { id = makeId('con', 4); } while (used.has(id));
        }
      }
      used.add(id);
      conOut.push({
        id,
        item,
        exchangeFor: cleanText(raw.exchangeFor, LIMITS.concessionExchangeFor),
        script: cleanText(raw.script, LIMITS.concessionScript),
      });
      if (conOut.length >= LIMITS.concessions) break;
    }
    out.concessions = conOut;
  }

  // 辩位分工：positionPlan（position 别名归一到 一/二/三/四/自由辩；非法→跳过；缺 id 生成 pos_）
  if (has(patch, 'positionPlan')) {
    if (!Array.isArray(patch.positionPlan)) throw new PrepError(400, 'positionPlan 应为数组');
    const old = Array.isArray(current.positionPlan) ? current.positionPlan : [];
    const oldIds = new Set(old.map(p => p && p.id).filter(Boolean));
    const oldByPosition = new Map();
    for (const p of old) {
      const pos = normalizePosition(p && p.position);
      if (pos && !oldByPosition.has(pos)) oldByPosition.set(pos, p);
    }
    const used = new Set();
    const seenPositions = new Set();
    const posOut = [];
    for (const raw of patch.positionPlan) {
      if (!isPlainObject(raw)) continue;
      const position = normalizePosition(raw.position);
      if (!position || seenPositions.has(position)) continue;
      seenPositions.add(position);
      const rawId = asString(raw.id).trim();
      const safe = rawId && rawId.length <= 48 && /^[A-Za-z0-9_-]+$/.test(rawId);
      let id;
      if (safe && oldIds.has(rawId) && !used.has(rawId)) id = rawId;
      else {
        const match = oldByPosition.get(position);
        if (match && !used.has(match.id)) id = match.id;
        else if (safe && !used.has(rawId)) id = rawId;
        else {
          do { id = makeId('pos', 4); } while (used.has(id));
        }
      }
      used.add(id);
      const actions = [];
      for (const a of Array.isArray(raw.actions) ? raw.actions : []) {
        const text = cleanText(a, LIMITS.positionActionLen);
        if (!text || actions.includes(text)) continue;
        actions.push(text);
        if (actions.length >= LIMITS.positionActions) break;
      }
      const pitfalls = [];
      for (const p of Array.isArray(raw.pitfalls) ? raw.pitfalls : []) {
        const text = cleanText(p, LIMITS.positionPitfallLen);
        if (!text || pitfalls.includes(text)) continue;
        pitfalls.push(text);
        if (pitfalls.length >= LIMITS.positionPitfalls) break;
      }
      posOut.push({
        id,
        position,
        focus: cleanText(raw.focus, LIMITS.positionFocus),
        actions,
        pitfalls,
      });
      if (posOut.length >= LIMITS.positionPlan) break;
    }
    out.positionPlan = posOut;
  }

  // 模考计划：mootPlan { rounds, rules }
  if (has(patch, 'mootPlan')) {
    const raw = patch.mootPlan;
    if (raw === null) {
      out.mootPlan = emptyMootPlan();
    } else if (!isPlainObject(raw)) {
      throw new PrepError(400, 'mootPlan 应为对象或 null');
    } else {
      const old = isPlainObject(current.mootPlan) ? current.mootPlan : emptyMootPlan();
      const oldRounds = Array.isArray(old.rounds) ? old.rounds : [];
      const oldIds = new Set(oldRounds.map(r => r && r.id).filter(Boolean));
      const oldByName = new Map();
      for (const r of oldRounds) {
        const key = String((r && r.name) || '').trim();
        if (key && !oldByName.has(key)) oldByName.set(key, r);
      }
      if (raw.rounds !== undefined && !Array.isArray(raw.rounds)) {
        throw new PrepError(400, 'mootPlan.rounds 应为数组');
      }
      if (raw.rules !== undefined && !Array.isArray(raw.rules)) {
        throw new PrepError(400, 'mootPlan.rules 应为数组');
      }
      const used = new Set();
      const seenNames = new Set();
      const rounds = [];
      for (const rr of Array.isArray(raw.rounds) ? raw.rounds : []) {
        if (!isPlainObject(rr)) continue;
        const goal = cleanText(rr.goal, LIMITS.mootGoal);
        let name = cleanText(rr.name, LIMITS.mootName);
        const tasks = [];
        for (const t of Array.isArray(rr.tasks) ? rr.tasks : []) {
          const text = cleanText(t, LIMITS.mootTaskLen);
          if (!text || tasks.includes(text)) continue;
          tasks.push(text);
          if (tasks.length >= LIMITS.mootTasks) break;
        }
        const checkpoints = [];
        for (const c of Array.isArray(rr.checkpoints) ? rr.checkpoints : []) {
          const text = cleanText(c, LIMITS.mootCheckpointLen);
          if (!text || checkpoints.includes(text)) continue;
          checkpoints.push(text);
          if (checkpoints.length >= LIMITS.mootCheckpoints) break;
        }
        if (!name && !goal && tasks.length === 0 && checkpoints.length === 0) continue;
        if (!name) name = `模辩 ${rounds.length + 1}`;
        if (seenNames.has(name)) continue;
        seenNames.add(name);
        const rawId = asString(rr.id).trim();
        const safe = rawId && rawId.length <= 48 && /^[A-Za-z0-9_-]+$/.test(rawId);
        let id;
        if (safe && oldIds.has(rawId) && !used.has(rawId)) id = rawId;
        else {
          const match = oldByName.get(name);
          if (match && !used.has(match.id)) id = match.id;
          else if (safe && !used.has(rawId)) id = rawId;
          else {
            do { id = makeId('moot', 4); } while (used.has(id));
          }
        }
        used.add(id);
        rounds.push({ id, name, goal, tasks, checkpoints });
        if (rounds.length >= LIMITS.mootRounds) break;
      }
      // rounds 缺省时保留旧值；只有显式传 rounds 才整体替换
      const finalRounds = raw.rounds === undefined ? oldRounds : rounds;
      let rules;
      if (raw.rules === undefined) {
        rules = Array.isArray(old.rules) ? old.rules : [];
      } else {
        rules = [];
        for (const r of raw.rules) {
          const text = cleanText(r, LIMITS.mootRuleLen);
          if (!text || rules.includes(text)) continue;
          rules.push(text);
          if (rules.length >= LIMITS.mootRules) break;
        }
      }
      out.mootPlan = { rounds: finalRounds, rules };
    }
  }

  return out;
}

// ------------------------- 服务工厂 -------------------------

/**
 * @param {{dataFile?: string|null, searchProvider?: object|null}} [options]
 *   - dataFile 未传：读取 PREP_DATA_FILE 环境变量，缺省 backend/data/prep-state.json；传 null/':memory:' 为纯内存。
 *   - searchProvider 未传：每次检索时调用 getSearchProvider()；传 null 表示未配置；传对象则注入假搜索。
 */
function createPrepService(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const dataFile = opts.dataFile === undefined
    ? (process.env.PREP_DATA_FILE || DEFAULT_DATA_FILE)
    : opts.dataFile;
  const memoryOnly = !dataFile || dataFile === ':memory:';
  const injectedSearch = opts.searchProvider; // undefined = 运行时取环境配置；null = 明确未配置
  const rooms = new Map();

  function load() {
    if (memoryOnly) return;
    try {
      if (!fs.existsSync(dataFile)) return;
      const raw = fs.readFileSync(dataFile, 'utf8');
      if (!raw.trim()) return;
      const data = JSON.parse(raw);
      const list = Array.isArray(data && data.rooms) ? data.rooms : [];
      for (const r of list) {
        if (!r || !r.id) continue;
        rooms.set(String(r.id), hydrateRoom(r));
      }
    } catch (e) {
      // 数据文件损坏/不可读：告警后从空数据启动，不阻断服务；旧文件保留在原处便于排查
      console.warn(`[prep] 读取持久化数据失败（${dataFile}），本次从空数据开始：${e.message}`);
      rooms.clear();
    }
  }

  function save() {
    if (memoryOnly) return;
    try {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      const payload = JSON.stringify(
        { version: 1, savedAt: nowIso(), rooms: [...rooms.values()] },
        null,
        2,
      );
      const tmp = `${dataFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, dataFile);
    } catch (e) {
      // 持久化失败不使请求失败（内存中状态仍有效）；记录告警便于排查磁盘/权限问题
      console.error(`[prep] 持久化写入失败（${dataFile}）：${e.message}`);
    }
  }

  function touch(room) {
    room.updatedAt = nowIso();
    save();
  }

  function findRoomOrThrow(id) {
    const room = rooms.get(String(id || ''));
    if (!room) throw new PrepError(404, '备赛房间不存在或已被删除');
    return room;
  }

  function makeUniqueCode() {
    for (let i = 0; i < 50; i++) {
      const code = makeCode();
      if (![...rooms.values()].some(r => r.code === code)) return code;
    }
    // 极端情况下退化为更长的随机码（仍为 6 位；碰撞概率极低）
    return makeCode();
  }

  function makeRoomId() {
    let id;
    do { id = makeId('prep', 5); } while (rooms.has(id));
    return id;
  }

  function findByCodeOrId(raw) {
    const s = asString(raw).trim();
    if (!s) return null;
    const upper = s.toUpperCase();
    return [...rooms.values()].find(r => r.code === upper || r.id === s) || null;
  }

  function resolveSearchProvider() {
    if (injectedSearch !== undefined) return injectedSearch;
    return getSearchProvider();
  }

  // ---------- 房间 ----------

  function createRoom(input) {
    const body = isPlainObject(input) ? input : {};
    const memberId = asString(body.memberId).trim();
    if (!memberId) throw new PrepError(400, '缺少成员标识 memberId');
    if (memberId.length > LIMITS.memberId) throw new PrepError(400, `成员标识不能超过 ${LIMITS.memberId} 个字符`);
    const memberName = cleanMemberName(body.memberName, { fallback: '辩手' });
    const topic = cleanTopic(body.topic);
    const side = body.side === undefined ? 'affirmative' : cleanSide(body.side);
    const format = body.format === undefined ? '华辩' : cleanFormat(body.format);
    const debateType = body.debateType === undefined ? 'auto' : cleanDebateType(body.debateType);
    let name;
    if (body.name === undefined || body.name === null || asString(body.name).trim() === '') {
      name = `${SIDE_LABEL[side]}备赛组`;
    } else {
      name = cleanRoomName(body.name);
    }
    if (name.length > LIMITS.roomName) throw new PrepError(400, `队伍名称不能超过 ${LIMITS.roomName} 字`);
    const now = nowIso();
    const room = {
      ...emptyRoom(),
      id: makeRoomId(),
      code: makeUniqueCode(),
      name,
      topic,
      side,
      format,
      debateType,
      createdAt: now,
      updatedAt: now,
      members: [{ id: memberId, name: memberName, role: 'owner', joinedAt: now }],
      materials: [],
      dossier: emptyDossier(),
      validationReports: [],
    };
    rooms.set(room.id, room);
    save();
    return serializeRoom(room);
  }

  function joinRoom(input) {
    const body = isPlainObject(input) ? input : {};
    const memberId = asString(body.memberId).trim();
    if (!memberId) throw new PrepError(400, '缺少成员标识 memberId');
    if (memberId.length > LIMITS.memberId) throw new PrepError(400, `成员标识不能超过 ${LIMITS.memberId} 个字符`);
    const codeRaw = asString(body.code).trim();
    if (!codeRaw) throw new PrepError(400, '请输入邀请码');
    const room = findByCodeOrId(codeRaw);
    if (!room) throw new PrepError(404, '邀请码无效，未找到对应的备赛房间');
    const existing = (room.members || []).find(m => m && m.id === memberId);
    if (existing) {
      // 已是成员：更新名字（提供时）
      const rawName = asString(body.memberName).trim();
      if (rawName) {
        const name = cleanMemberName(rawName);
        if (name !== existing.name) {
          existing.name = name;
          touch(room);
        }
      }
      return serializeRoom(room);
    }
    const name = cleanMemberName(body.memberName, { fallback: '辩手' });
    room.members.push({ id: memberId, name, role: 'member', joinedAt: nowIso() });
    touch(room);
    return serializeRoom(room);
  }

  function listRooms(memberId) {
    const id = asString(memberId).trim();
    if (!id) return [];
    return [...rooms.values()]
      .filter(r => (r.members || []).some(m => m && m.id === id))
      .sort((a, b) => asString(b.updatedAt || b.createdAt).localeCompare(asString(a.updatedAt || a.createdAt)))
      .map(serializeRoomSummary);
  }

  /** 列出本机全部备赛房间（终端工作台用于发现历史房间/房间码；不按成员过滤） */
  function listAllRooms() {
    return [...rooms.values()]
      .sort((a, b) => asString(b.updatedAt || b.createdAt).localeCompare(asString(a.updatedAt || a.createdAt)))
      .map(serializeRoomSummary);
  }

  function getRoom(id) {
    return serializeRoom(findRoomOrThrow(id));
  }

  function patchRoom(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireMember(room, body.memberId);
    const patch = body.patch;
    if (!isPlainObject(patch)) throw new PrepError(400, '缺少 patch 对象');
    let changed = false;
    if (has(patch, 'name')) {
      room.name = cleanRoomName(patch.name);
      changed = true;
    }
    if (has(patch, 'topic')) {
      room.topic = cleanTopic(patch.topic);
      changed = true;
    }
    if (has(patch, 'side')) {
      room.side = cleanSide(patch.side);
      changed = true;
    }
    if (has(patch, 'format')) {
      room.format = cleanFormat(patch.format);
      changed = true;
    }
    if (has(patch, 'debateType')) {
      room.debateType = cleanDebateType(patch.debateType);
      changed = true;
    }
    if (changed) touch(room);
    return serializeRoom(room);
  }

  function getGuide(id) {
    return buildGuide(findRoomOrThrow(id));
  }

  // ---------- 提纲 / 检索建议（模型） ----------

  async function generateOutline(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireOptionalMember(room, body.memberId);
    const messages = buildOutlineMessages(room);
    const parsed = await callJsonModel({
      system: messages.system,
      user: messages.user,
      modelConfig: body.modelConfig,
      maxTokens: 8000,
      temperature: 0.45,
      label: '生成论点提纲',
    });
    // 注意：规范化/校验全部成功后才写回房间；任何一步失败都保留旧提纲
    const normalized = normalizeOr502(() => normalizeOutlineOutput(parsed, room), '生成论点提纲');
    const existing = { ...emptyDossier(), ...(room.dossier || {}) };
    const now = nowIso();
    room.dossier = {
      ...existing,
      definitions: normalized.definitions,
      criterion: normalized.criterion,
      battlefields: normalized.battlefields,
      arguments: normalized.arguments,
      opposingArguments: normalized.opposingArguments,
      crossExamination: normalized.crossExamination,
      redLines: normalized.redLines,
      concessions: normalized.concessions,
      positionPlan: normalized.positionPlan,
      mootPlan: normalized.mootPlan,
      evidenceSuggestions: normalized.evidenceSuggestions,
      suggestionsGeneratedAt: normalized.suggestionsGeneratedAt,
      generatedAt: now,
      outlineVersion: (Number(existing.outlineVersion) || 0) + 1,
    };
    room.updatedAt = now;
    save();
    return serializeRoom(room);
  }

  async function generateEvidenceSuggestions(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireOptionalMember(room, body.memberId);
    const existingArgs = Array.isArray(room.dossier && room.dossier.arguments) ? room.dossier.arguments : [];
    if (existingArgs.length === 0) {
      throw new PrepError(409, '请先生成论点提纲，再生成证据检索建议');
    }
    const messages = buildEvidenceMessages(room);
    const parsed = await callJsonModel({
      system: messages.system,
      user: messages.user,
      modelConfig: body.modelConfig,
      maxTokens: 6000,
      temperature: 0.35,
      label: '生成证据检索建议',
    });
    // 失败不写回：旧建议保留
    const normalized = normalizeOr502(() => normalizeEvidenceOutput(parsed, room), '生成证据检索建议');
    const now = nowIso();
    room.dossier = {
      ...emptyDossier(),
      ...(room.dossier || {}),
      evidenceSuggestions: normalized.suggestions,
      suggestionsGeneratedAt: normalized.suggestionsGeneratedAt,
    };
    room.updatedAt = now;
    save();
    return serializeRoom(room);
  }

  // ---------- 检索 ----------

  async function research(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    const member = requireMember(room, body.memberId);
    const query = cleanText(body.query, 0);
    if (!query) throw new PrepError(400, '检索关键词不能为空');
    if (query.length > LIMITS.query) throw new PrepError(400, `检索关键词不能超过 ${LIMITS.query} 字`);
    const argumentId = cleanRefId(body.argumentId);
    const needId = cleanRefId(body.needId);
    const suggestionId = cleanRefId(body.suggestionId);
    const title = cleanText(body.title, LIMITS.name);

    const provider = resolveSearchProvider();
    if (!provider) {
      // 未配置搜索 Key：200 + 明确提示，不报 500
      return {
        ok: false,
        searchConfigured: false,
        query,
        added: [],
        duplicates: 0,
        room: serializeRoom(room),
        message: '后端未配置联网搜索（缺少搜索 API Key），无法自动检索；请改用「共享资料」手动添加，或联系管理员配置搜索 Key。',
      };
    }

    let results;
    try {
      results = await provider.search(query, { count: 6 });
    } catch (e) {
      const reason = e && e.message ? String(e.message).slice(0, 200) : '搜索服务异常';
      throw new PrepError(502, `联网检索失败：${reason}，请稍后重试或手动添加资料`);
    }
    const list = (Array.isArray(results) ? results : [])
      .filter(r => r && asString(r.title).trim() && asString(r.url).trim())
      .slice(0, 6);

    const now = nowIso();
    const added = [];
    let duplicates = 0;
    const suggestion = findSuggestion(room, suggestionId);
    if (suggestionId && suggestion) suggestion.status = 'searched';

    for (const r of list) {
      const url = parseHttpUrl(r.url);
      if (!url || url.length > LIMITS.materialUrl) continue;
      const existing = (room.materials || []).find(m => m && m.url && canonicalUrl(m.url) === canonicalUrl(url));
      if (existing) {
        // 同 url 已存在：复用并补齐 argumentId / needId / suggestionId（仅当原为空）
        duplicates++;
        let changed = false;
        if (!existing.argumentId && argumentId) { existing.argumentId = argumentId; changed = true; }
        if (!existing.needId && needId) { existing.needId = needId; changed = true; }
        if (!existing.suggestionId && suggestionId) { existing.suggestionId = suggestionId; changed = true; }
        if (changed) existing.updatedAt = now;
        linkMaterialToSuggestion(room, suggestionId, existing.id);
        continue;
      }
      if (room.materials.length >= LIMITS.materials) break; // 资料上限，剩余结果不再入库
      const site = asString(r.site).trim();
      const date = asString(r.date).trim();
      const snippet = cleanText(r.snippet, 2000);
      const sourceLine = `来源：${site || '网页'}${date ? `（${truncate(date, 40)}）` : ''}`;
      const content = truncate([sourceLine, snippet || asString(r.title).trim()].join('\n'), LIMITS.materialContent);
      const tags = [title ? truncate(`检索:${title}`, LIMITS.materialTagLen) : '联网检索'];
      const material = {
        id: makeId('mat', 5),
        title: truncate(cleanText(r.title, 0) || '未命名网页', LIMITS.materialTitle),
        content,
        url,
        type: '网页检索',
        tags,
        authorId: member.id,
        authorName: member.name,
        source: 'search',
        verified: true, // 契约 2.4：联网检索结果视为来源可追溯，标记 verified=true
        argumentId,
        needId,
        suggestionId,
        credibility: 'medium', // 有真实链接但未经人工核对口径，默认可信度中
        pinned: false,
        likes: [],
        comments: [],
        createdAt: now,
        updatedAt: now,
      };
      room.materials.push(material);
      added.push(material);
      linkMaterialToSuggestion(room, suggestionId, material.id);
    }

    room.updatedAt = now;
    save();
    return {
      ok: true,
      searchConfigured: true,
      query,
      added: clone(added),
      duplicates,
      room: serializeRoom(room),
      ...(title ? { title } : {}),
    };
  }

  // ---------- 共享资料 ----------

  function addMaterial(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    const member = requireMember(room, body.memberId);
    const mat = body.material;
    if (!isPlainObject(mat)) throw new PrepError(400, '缺少资料内容 material');

    const title = truncate(cleanText(mat.title, 0), LIMITS.materialTitle);
    if (!title) throw new PrepError(400, '资料标题不能为空');
    const content = cleanText(mat.content, LIMITS.materialContent);
    const url = parseHttpUrl(mat.url);
    if (url === null) throw new PrepError(400, '来源链接需为 http:// 或 https:// 开头的合法链接');
    if (url.length > LIMITS.materialUrl) throw new PrepError(400, `来源链接不能超过 ${LIMITS.materialUrl} 字`);
    if (!content && !url) throw new PrepError(400, '资料内容与来源链接不能同时为空');

    let type = '其他';
    if (mat.type !== undefined && mat.type !== null && mat.type !== '') {
      if (!MATERIAL_TYPES.includes(mat.type)) {
        throw new PrepError(400, `资料类型不合法，应为：${MATERIAL_TYPES.join(' / ')}`);
      }
      type = mat.type;
    }
    const tags = normalizeTags(mat.tags);
    const verified = mat.verified === true;
    let credibility = null;
    if (mat.credibility !== undefined && mat.credibility !== null && mat.credibility !== '') {
      credibility = validateCredibility(mat.credibility);
    }
    const argumentId = cleanRefId(mat.argumentId);
    const needId = cleanRefId(mat.needId);
    const suggestionId = cleanRefId(mat.suggestionId);
    const source = mat.source === 'import' ? 'import' : 'manual';
    const now = nowIso();

    // 按 url 去重：同 url 返回已有项，补齐关联（不新建）
    if (url) {
      const existing = (room.materials || []).find(m => m && m.url && canonicalUrl(m.url) === canonicalUrl(url));
      if (existing) {
        let changed = false;
        if (!existing.argumentId && argumentId) { existing.argumentId = argumentId; changed = true; }
        if (!existing.needId && needId) { existing.needId = needId; changed = true; }
        if (!existing.suggestionId && suggestionId) { existing.suggestionId = suggestionId; changed = true; }
        if (suggestionId) {
          linkMaterialToSuggestion(room, suggestionId, existing.id);
          changed = true;
        }
        if (changed) {
          existing.updatedAt = now;
          room.updatedAt = now;
          save();
        }
        return { room: serializeRoom(room), material: clone(existing), duplicate: true };
      }
    }

    if (room.materials.length >= LIMITS.materials) {
      throw new PrepError(400, `共享资料数量已达上限（${LIMITS.materials} 条）`);
    }

    const material = {
      id: makeId('mat', 5),
      title,
      content,
      url: url || null,
      type,
      tags,
      authorId: member.id,
      authorName: member.name,
      source,
      verified,
      argumentId,
      needId,
      suggestionId,
      credibility,
      pinned: false,
      likes: [],
      comments: [],
      createdAt: now,
      updatedAt: now,
    };
    room.materials.push(material);
    if (suggestionId) linkMaterialToSuggestion(room, suggestionId, material.id);
    room.updatedAt = now;
    save();
    return { room: serializeRoom(room), material: clone(material), duplicate: false };
  }

  /** 把已有资料挂到证据检索建议上（标记建议为已检索；不新建/不重复入库） */
  function linkMaterialSuggestion(id, mid, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireMember(room, body.memberId);
    const material = findMaterialOrThrow(room, mid);
    const suggestion = findSuggestion(room, body.suggestionId);
    if (body.suggestionId && !suggestion) throw new PrepError(404, '证据检索建议不存在');
    if (!suggestion) throw new PrepError(400, '缺少 suggestionId');
    const now = nowIso();
    // 模块级 linkMaterialToSuggestion(room, suggestionId, materialId)：合并 materialIds 并置 searched
    linkMaterialToSuggestion(room, suggestion.id, material.id);
    if (!material.suggestionId) material.suggestionId = suggestion.id;
    if (!material.argumentId && suggestion.argumentId) material.argumentId = suggestion.argumentId;
    if (!material.needId && suggestion.needId) material.needId = suggestion.needId;
    material.updatedAt = now;
    room.updatedAt = now;
    save();
    return { room: serializeRoom(room), material: clone(material), suggestion: clone(suggestion) };
  }

  function patchMaterial(id, mid, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireMember(room, body.memberId);
    const material = findMaterialOrThrow(room, mid);
    const patch = body.patch;
    if (!isPlainObject(patch)) throw new PrepError(400, '缺少 patch 对象');
    const now = nowIso();
    const next = { ...material };
    let changed = false;

    if (has(patch, 'title')) {
      if (typeof patch.title !== 'string') throw new PrepError(400, '资料标题格式不合法');
      const title = cleanText(patch.title, 0);
      if (!title) throw new PrepError(400, '资料标题不能为空');
      next.title = truncate(title, LIMITS.materialTitle);
      changed = true;
    }
    if (has(patch, 'content')) {
      if (patch.content !== null && typeof patch.content !== 'string') throw new PrepError(400, '资料内容格式不合法');
      next.content = cleanText(patch.content, LIMITS.materialContent);
      changed = true;
    }
    if (has(patch, 'url')) {
      const u = parseHttpUrl(patch.url);
      if (u === null) throw new PrepError(400, '来源链接需为 http:// 或 https:// 开头的合法链接');
      if (u.length > LIMITS.materialUrl) throw new PrepError(400, `来源链接不能超过 ${LIMITS.materialUrl} 字`);
      next.url = u || null;
      changed = true;
    }
    if (has(patch, 'type')) {
      if (!MATERIAL_TYPES.includes(patch.type)) {
        throw new PrepError(400, `资料类型不合法，应为：${MATERIAL_TYPES.join(' / ')}`);
      }
      next.type = patch.type;
      changed = true;
    }
    if (has(patch, 'tags')) {
      next.tags = normalizeTags(patch.tags);
      changed = true;
    }
    if (has(patch, 'verified')) {
      next.verified = patch.verified === true;
      changed = true;
    }
    if (has(patch, 'pinned')) {
      next.pinned = patch.pinned === true;
      changed = true;
    }
    if (has(patch, 'credibility')) {
      next.credibility = validateCredibility(patch.credibility);
      changed = true;
    }
    if (has(patch, 'argumentId')) {
      next.argumentId = cleanRefId(patch.argumentId);
      changed = true;
    }
    if (has(patch, 'needId')) {
      next.needId = cleanRefId(patch.needId);
      changed = true;
    }

    if (!next.content && !next.url) throw new PrepError(400, '资料内容与来源链接不能同时为空');
    if (next.url) {
      const conflict = (room.materials || []).find(
        m => m && m.id !== material.id && m.url && canonicalUrl(m.url) === canonicalUrl(next.url),
      );
      if (conflict) throw new PrepError(409, '已存在相同链接的资料，不能重复添加');
    }

    Object.assign(material, next, { updatedAt: now });
    if (changed) {
      room.updatedAt = now;
      save();
    }
    return { room: serializeRoom(room), material: clone(material) };
  }

  function deleteMaterial(id, mid, memberIdRaw) {
    const room = findRoomOrThrow(id);
    const memberId = asString(memberIdRaw).trim();
    if (!memberId) throw new PrepError(403, '无权限：缺少成员身份（memberId）');
    const member = requireMember(room, memberId);
    const material = findMaterialOrThrow(room, mid);
    if (material.authorId !== member.id && member.role !== 'owner') {
      throw new PrepError(403, '只有资料作者或房间创建者可以删除该资料');
    }
    room.materials = (room.materials || []).filter(m => m && m.id !== material.id);
    unlinkMaterialFromSuggestions(room, material.id);
    room.updatedAt = nowIso();
    save();
    return { room: serializeRoom(room) };
  }

  function toggleLike(id, mid, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    const member = requireMember(room, body.memberId);
    const material = findMaterialOrThrow(room, mid);
    if (!Array.isArray(material.likes)) material.likes = [];
    const idx = material.likes.indexOf(member.id);
    if (idx >= 0) material.likes.splice(idx, 1);
    else material.likes.push(member.id);
    const now = nowIso();
    material.updatedAt = now;
    room.updatedAt = now;
    save();
    return { room: serializeRoom(room), material: clone(material) };
  }

  function addComment(id, mid, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    const member = requireMember(room, body.memberId);
    const material = findMaterialOrThrow(room, mid);
    const text = cleanText(body.text, 0);
    if (!text) throw new PrepError(400, '评论内容不能为空');
    if (text.length > LIMITS.commentText) throw new PrepError(400, `评论内容不能超过 ${LIMITS.commentText} 字`);
    if (!Array.isArray(material.comments)) material.comments = [];
    if (material.comments.length >= LIMITS.comments) {
      throw new PrepError(400, `该资料的评论数量已达上限（${LIMITS.comments} 条）`);
    }
    const now = nowIso();
    const comment = {
      id: makeId('cmt', 4),
      authorId: member.id,
      authorName: member.name,
      text,
      at: now,
    };
    material.comments.push(comment);
    material.updatedAt = now;
    room.updatedAt = now;
    save();
    return { room: serializeRoom(room), material: clone(material) };
  }

  // ---------- 提纲 PATCH ----------

  function patchDossier(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireMember(room, body.memberId);
    const patch = body.patch;
    if (!isPlainObject(patch)) throw new PrepError(400, '缺少 patch 对象');
    const current = { ...emptyDossier(), ...(room.dossier || {}) };
    const normalized = normalizeDossierPatch(patch, current);
    room.dossier = { ...current, ...normalized };
    const now = nowIso();
    room.updatedAt = now;
    save();
    return serializeRoom(room);
  }

  // ---------- 验证 ----------

  function validate(id, input) {
    const room = findRoomOrThrow(id);
    const body = isPlainObject(input) ? input : {};
    requireOptionalMember(room, body.memberId);
    // debate 缺失/非法时按空辩论处理（不崩溃）；history 缺省按空；library 缺省跳过 source 补全
    const debate = isPlainObject(body.debate) ? body.debate : {};
    const report = buildValidationReport(room, debate);
    const now = nowIso();
    room.validationReports = [
      ...(Array.isArray(room.validationReports) ? room.validationReports : []),
      report,
    ].slice(-LIMITS.validationReports);
    room.updatedAt = now;
    save();
    return { report, room: serializeRoom(room) };
  }

  // ---------- 导出 ----------

  function exportRoom(id) {
    const room = findRoomOrThrow(id);
    return buildExportMarkdown(room);
  }

  load();

  return {
    dataFile: memoryOnly ? null : dataFile,
    memoryOnly,
    // 房间
    createRoom,
    joinRoom,
    listRooms,
    listAllRooms,
    getRoom,
    patchRoom,
    getGuide,
    // 模型
    generateOutline,
    generateEvidenceSuggestions,
    // 检索与资料
    research,
    addMaterial,
    patchMaterial,
    linkMaterialSuggestion,
    deleteMaterial,
    toggleLike,
    addComment,
    // 提纲与验证
    patchDossier,
    validate,
    exportRoom,
  };
}

module.exports = { createPrepService, DEFAULT_DATA_FILE, hydrateRoom, normalizeDossierPatch };
