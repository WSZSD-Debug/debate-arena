/**
 * 备赛房间的数据形状与序列化（派生字段计算）。
 * 落盘对象保持「最小事实集」；serializeRoom 额外计算：
 *   - 每个 evidenceNeeds[] 的 covered / materialIds（materials 中 needId 匹配）
 *   - room.stats 汇总
 * 派生字段不落盘，也不会污染存储中的房间对象（deep clone）。
 */
const { clone, asString, LIMITS } = require('./constants');

function emptyDossier() {
  return {
    definitions: [],
    criterion: null,
    battlefields: [],
    arguments: [],
    opposingArguments: [],
    crossExamination: [],
    evidenceSuggestions: [],
    generatedAt: null,
    outlineVersion: 0,
    suggestionsGeneratedAt: null,
  };
}

function emptyRoom() {
  return {
    id: '',
    code: '',
    name: '',
    topic: '',
    side: 'affirmative',
    format: '华辩',
    debateType: 'auto',
    createdAt: '',
    updatedAt: '',
    members: [],
    materials: [],
    dossier: emptyDossier(),
    validationReports: [],
  };
}

/**
 * 计算 evidenceNeeds 覆盖关系与房间统计。
 * covered 口径：materials 中存在 material.needId === need.id（同一 needId 可被多条材料覆盖）。
 */
function serializeRoom(rawRoom) {
  const room = clone(rawRoom) || emptyRoom();
  const members = Array.isArray(room.members) ? room.members : [];
  const materials = Array.isArray(room.materials) ? room.materials : [];
  const dossier = { ...emptyDossier(), ...(room.dossier && typeof room.dossier === 'object' ? room.dossier : {}) };

  // needId -> 材料 id 列表（按资料创建顺序）
  const materialsByNeed = new Map();
  for (const m of materials) {
    if (!m || !m.id || !m.needId) continue;
    if (!materialsByNeed.has(m.needId)) materialsByNeed.set(m.needId, []);
    materialsByNeed.get(m.needId).push(m.id);
  }

  const argumentsList = (Array.isArray(dossier.arguments) ? dossier.arguments : []).map(arg => {
    const needs = Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : [];
    return {
      ...arg,
      evidenceNeeds: needs.map(need => {
        const materialIds = materialsByNeed.get(need.id) || [];
        return { ...need, covered: materialIds.length > 0, materialIds: [...materialIds] };
      }),
    };
  });
  dossier.arguments = argumentsList;

  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  dossier.evidenceSuggestions = suggestions;

  const needCount = argumentsList.reduce((n, a) => n + (a.evidenceNeeds || []).length, 0);
  const coveredNeedCount = argumentsList.reduce(
    (n, a) => n + (a.evidenceNeeds || []).filter(x => x.covered).length,
    0,
  );

  const stats = {
    materialCount: materials.length,
    verifiedCount: materials.filter(m => m && m.verified === true).length,
    contributorCount: new Set(materials.map(m => m && m.authorId).filter(Boolean)).size,
    commentCount: materials.reduce(
      (n, m) => n + (m && Array.isArray(m.comments) ? m.comments.length : 0),
      0,
    ),
    needCount,
    coveredNeedCount,
    suggestionCount: suggestions.length,
    searchedSuggestionCount: suggestions.filter(s => s && s.status === 'searched').length,
  };

  return {
    ...room,
    members,
    materials,
    dossier,
    validationReports: Array.isArray(room.validationReports) ? room.validationReports : [],
    stats,
  };
}

/** 房间列表项（GET /rooms?memberId=） */
function serializeRoomSummary(room) {
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    topic: room.topic,
    side: room.side,
    format: room.format,
    memberCount: Array.isArray(room.members) ? room.members.length : 0,
    materialCount: Array.isArray(room.materials) ? room.materials.length : 0,
    updatedAt: room.updatedAt,
  };
}

/** 供提示词使用的共享资料上下文：标题 + 摘要 + URL，总长 ≤ maxChars */
function buildMaterialsContext(materials, {
  maxChars = 4000,
  maxItems = 12,
  snippetLen = 220,
} = {}) {
  const list = Array.isArray(materials) ? materials : [];
  if (list.length === 0) return '';
  const parts = [];
  let total = 0;
  for (let i = 0; i < list.length && i < maxItems; i++) {
    const m = list[i] || {};
    const title = asString(m.title).trim() || '未命名资料';
    const snippet = asString(m.content).replace(/\s+/g, ' ').trim().slice(0, snippetLen);
    const lines = [
      `[${i + 1}] ${title}｜类型：${m.type || '其他'}｜${m.verified ? '已核实' : '未核实'}｜作者：${m.authorName || '未知'}${m.url ? `｜链接：${m.url}` : ''}`,
      snippet ? `摘要：${snippet}` : '',
    ].filter(Boolean);
    const block = lines.join('\n');
    if (total + block.length + 2 > maxChars) break;
    parts.push(block);
    total += block.length + 2;
  }
  return parts.join('\n\n');
}

module.exports = {
  emptyDossier,
  emptyRoom,
  serializeRoom,
  serializeRoomSummary,
  buildMaterialsContext,
  LIMITS,
};
