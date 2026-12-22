/**
 * 培训验证 buildValidationReport：把「备赛房间」与「一场实战辩论」对照，输出可解释的指标报告。
 * 纯确定性计算，不调用模型。
 *
 * 指标口径（同时写入 report.notes；权重见 WEIGHTS，总和 1）：
 * 1) readiness = guide.readiness（0–100，复用智能引导加权分）。
 * 2) evidenceCoverage = 已覆盖证据需求数 / 证据需求总数；needCount 为 0 时：有共享资料记 1，否则 0。
 * 3) searchedSuggestionRate = status==='searched' 的检索建议数 / 检索建议总数；无建议记 0。
 * 4) citationValidity = 有效引用数 /（有效引用数 + 无效引用数）；无引用记 0。
 *    - 有效引用：history[].citations[]（对象 {id,title,url}；缺 title/url 时尝试用 debate.library 按 id 补齐）；
 *    - 无效引用：history[].invalidCitations[]（引擎校验出的编造/越界编号，每个元素计 1 处）。
 * 5) prepCitationShare = 可追溯引用数 / 有效引用数；无有效引用记 0。
 *    - 可追溯：引用来源的 URL 与房间共享资料 URL 规范化后相等，或标题归一化后相等/互相包含
 *      （短标题需 ≥4 个归一化字符才按「包含」匹配，避免过短标题造成过宽命中；空值不命中）。
 * 6) argumentCoverage（启发式）= 被覆盖论点数 / 论点数；无论点记 0。
 *    - 论点被覆盖 = ① 该论点关联材料（material.argumentId === arg.id）被我方发言的有效引用命中；
 *      或 ② 我方发言文本命中论点关键词：关键词取自 title + claim，中文按 2 字滑窗切分并去停用 bigram、
 *      英文按单词（去英文停用词）；命中 ≥2 个不同关键词，或命中 title 的连续 4 个汉字片段。
 *    - 我方发言：房间 side='affirmative' 取 position 含 affirmative/正方 的发言；'negative' 取含 negative/反方；
 *      'both' 取全部发言。position 判断不出时回退看 speaker 的中文正/反方标记，仍判断不出则不计入我方。
 * 7) opponentHitRate（启发式）= 命中的对方预判论点数 / 预判对方论点总数；无预判记 0。
 *    - 对方发言：side='affirmative' 时取 negative 发言；'negative' 时取 affirmative；'both' 时取全部发言。
 *    - 命中判定同 6)：关键词取自预判论点的 title + evidence（不含我方 response，避免自我命中）；
 *      取首个命中发言的轮次、发言人与前 60 字片段。
 * 8) mechanismCoverage（机制举证覆盖，2026-12 校准新增）= 机制举证命中的论点数 / 论点数；无论点记 0。
 *    - 对每个论点取 mechanism 文本 extractKeywords；在我方发言中命中 ≥2 个不同关键词即 mechanismMatched=true
 *      （复用 matchSpeech，fragments 传空数组；不使用 title 片段兜底）；mechanism 为空 → false。
 *    - 只判断机制关键词是否说出，不判断机制逻辑是否正确；评委述票口径见 docs/training-validation.md。
 * 9) composite = 100 × Σ(metric × weight)，readiness 先按 /100 折算，其余指标为 0–1 比例；保留 1 位小数。
 *    权重（和=1）：readiness 0.20、evidenceCoverage 0.15、searchedSuggestionRate 0.10、prepCitationShare 0.20、
 *    citationValidity 0.15、argumentCoverage 0.05、mechanismCoverage 0.05、opponentHitRate 0.10。
 *    （composite 用未舍入的原始比例计算，展示用比例保留 3 位小数，可能有 ±0.1 的展示误差。）
 */
const {
  SIDE_LABEL,
  asString,
  isPlainObject,
  canonicalUrl,
  normText,
  round1,
  round3,
  clamp,
  makeId,
  nowIso,
} = require('./constants');
const { serializeRoom } = require('./serialize');
const { buildGuide } = require('./guide');

const WEIGHTS = {
  readiness: 0.20,
  evidenceCoverage: 0.15,
  searchedSuggestionRate: 0.10,
  prepCitationShare: 0.20,
  citationValidity: 0.15,
  argumentCoverage: 0.05,
  mechanismCoverage: 0.05,
  opponentHitRate: 0.10,
};

const DIMENSION_LABELS = {
  readiness: '备赛就绪度',
  evidenceCoverage: '证据覆盖率',
  searchedSuggestionRate: '检索执行率',
  prepCitationShare: '备赛资料引用占比',
  citationValidity: '引用有效率',
  argumentCoverage: '论点覆盖',
  mechanismCoverage: '机制举证覆盖',
  opponentHitRate: '攻防预判命中率',
};
const DIMENSION_ORDER = [
  'readiness',
  'evidenceCoverage',
  'searchedSuggestionRate',
  'prepCitationShare',
  'citationValidity',
  'argumentCoverage',
  'mechanismCoverage',
  'opponentHitRate',
];

// ---------- 关键词提取与命中 ----------

/** 中文停用 bigram：高频功能词/泛化词，不参与关键词命中 */
const STOP_BIGRAMS = new Set([
  '我们', '你们', '他们', '她们', '它们', '咱们', '自己', '大家', '这个', '那个', '这些', '那些',
  '这样', '那样', '这里', '那里', '这种', '那种', '一个', '一种', '一些', '一样', '一下', '一直',
  '一定', '一般', '因为', '所以', '但是', '然而', '而且', '并且', '如果', '那么', '虽然', '尽管',
  '因此', '从而', '于是', '然后', '接着', '此外', '另外', '同时', '总之', '综上', '首先', '其次',
  '最后', '不是', '就是', '只是', '还是', '或者', '以及', '及其', '可以', '能够', '应该', '应当',
  '必须', '需要', '没有', '已经', '正在', '将要', '进行', '通过', '对于', '关于', '由于', '为了',
  '根据', '按照', '基于', '针对', '围绕', '作为', '成为', '认为', '主张', '提出', '表示', '指出',
  '强调', '说明', '表明', '显示', '证明', '支持', '反对', '什么', '怎么', '为什么', '如何', '是否',
  '哪些', '哪个', '多少', '怎样', '难道', '能否', '可否', '可能', '或许', '也许', '大概', '几乎',
  '非常', '十分', '更加', '比较', '尤其', '特别', '完全', '全部', '所有', '一切', '任何', '某些',
  '部分', '很多', '许多', '大量', '少量', '少数', '多数', '其他', '其它', '其中', '之间', '之后',
  '之前', '以上', '以下', '之一', '等等', '问题', '方面', '情况', '影响', '作用', '意义', '价值',
  '观点', '看法', '立场', '角度', '层面', '程度', '过程', '结果', '原因', '目的', '方式', '方法',
  '条件', '基础', '前提', '关键', '核心', '重要', '必要', '主要', '根本', '基本', '直接', '间接',
  '长期', '短期', '当前', '目前', '现在', '未来', '过去', '今天', '明天', '人们', '个人',
  '发展', '提高', '提升', '降低', '减少', '增加', '促进', '推动', '实现', '带来', '造成', '产生',
  '形成', '具有', '存在', '出现', '面临', '要求', '不断', '持续', '进一步', '有效', '积极', '充分',
  '合理', '正确', '科学', '全面', '深入', '切实', '真正', '实际', '现实', '具体', '明确', '清晰',
  '显著', '明显', '巨大', '重大', '深刻', '广泛', '普遍', '严重', '突出', '常见', '简单', '容易',
  '困难', '复杂', '共同', '相互', '彼此', '各自', '分别', '一起', '一同', '第一', '第二', '第三',
  '再次', '一是', '二是', '三是', '其一', '其二', '其三', '正方', '反方', '双方', '对方', '我方',
  '辩题', '辩论', '辩手', '论证', '论点', '论据', '证据', '资料', '事实', '数据', '研究', '调查',
  '报告', '统计', '指出', '认为', '觉得', '看到', '发现', '而言', '来说', '而言', '的话', '时候',
]);

const EN_STOP = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our',
  'out', 'has', 'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see', 'two', 'way', 'who', 'did',
  'get', 'let', 'put', 'say', 'she', 'too', 'use', 'that', 'with', 'have', 'this', 'will', 'your',
  'from', 'they', 'know', 'want', 'been', 'good', 'much', 'some', 'time', 'very', 'when', 'come',
  'here', 'just', 'like', 'long', 'make', 'many', 'more', 'only', 'over', 'such', 'take', 'than',
  'them', 'well', 'were', 'what', 'into', 'also', 'back', 'after', 'most', 'other', 'should',
  'could', 'would', 'about', 'there', 'which', 'their', 'these', 'those', 'being', 'where', 'while',
  'because', 'before', 'through', 'between', 'during', 'without', 'within', 'against', 'among',
  'cannot', 'might', 'must', 'shall', 'does', 'doing', 'done', 'each', 'few', 'own', 'same', 'then',
  'once', 'both', 'either', 'neither', 'nor', 'per', 'via', 'etc', 'is', 'are', 'am', 'be', 'to',
  'of', 'in', 'on', 'at', 'by', 'as', 'it', 'or', 'an', 'if', 'so', 'we', 'he', 'do', 'no', 'up',
]);

/**
 * 虚词字符集（2026-12 真实辩题校准）：中文 2 字滑窗会把「的降」「系的」「子以」等跨词片段当关键词，
 * 这类 bigram 只要发言里出现「的/系/子」等虚词就可能误命中。含这些虚词字符的 bigram 一律丢弃；
 * 仅保留「两个字符都不是虚词」的 bigram（如「搭子」「可替」「替代」「信任」「边界」）。
 */
const FUNCTION_CHARS = new Set('的了着过吗呢吧啊之其与及和或而但却就也还又再才只把被让给对向往从自由于在为以因所这那哪我你他她它个些便则即若如且并请们的是和与及或的了地得'.split(''));

function isContentBigram(b) {
  if (b.length !== 2) return false;
  return !FUNCTION_CHARS.has(b[0]) && !FUNCTION_CHARS.has(b[1]);
}

/**
 * 提取关键词集合：
 * - 英文/数字词：长度 ≥2 的连续 [a-z0-9_+-]，去掉常见英文停用词；
 * - 中文：对每个连续汉字串做 2 字滑窗，去掉停用 bigram 与含虚词的跨词 bigram。
 */
function extractKeywords(text) {
  const out = new Set();
  const s = asString(text).toLowerCase();
  for (const m of s.matchAll(/[a-z][a-z0-9_+-]{1,}/g)) {
    const word = m[0];
    if (word.length >= 2 && !EN_STOP.has(word)) out.add(word);
  }
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = m[0];
    for (let i = 0; i + 2 <= run.length; i++) {
      const bigram = run.slice(i, i + 2);
      if (STOP_BIGRAMS.has(bigram)) continue;
      if (!isContentBigram(bigram)) continue;
      out.add(bigram);
    }
  }
  return out;
}

/** 取 title 中所有连续 4 个汉字片段（用于「命中 title 连续 4 字」判定） */
function titleFragments(title) {
  const out = [];
  const seen = new Set();
  const s = asString(title).toLowerCase();
  for (const m of s.matchAll(/[\u4e00-\u9fff]{4,}/g)) {
    const run = m[0];
    for (let i = 0; i + 4 <= run.length; i++) {
      const frag = run.slice(i, i + 4);
      if (!seen.has(frag)) {
        seen.add(frag);
        out.push(frag);
      }
    }
  }
  return out;
}

/**
 * 一段发言是否命中给定关键词集合。
 * 命中条件：含 title 的连续 4 字片段，或命中 ≥2 个不同关键词。
 * 真实辩题校准（2026-12 真实演练）：必须排除「辩题词」本身（如辩题里的「搭子/社交/降级」）——
 * 否则只要发言提到辩题，就会被判命中全部论点/机制/预判，指标虚高到 100%，失去鉴别力。
 * 规则：先剔除辩题词；剩余区分词 ≥2 个时按「命中 ≥2 个区分词」判定；剩余不足 2 个时退回全量关键词并需命中 ≥3 个。
 * @param {{lower:string, keywords:Set<string>}} speech
 * @param {Set<string>|string[]} keywords 目标关键词（论点 title/claim、机制、预判 title/evidence）
 * @param {string[]} [fragments] title 连续 4 字片段（可选）
 * @param {Set<string>} [topicKeywords] 辩题词（来自 room.topic），会被剔除
 */
function matchSpeech(speech, keywords, fragments = [], topicKeywords = null) {
  const frag = (fragments || []).find(f => speech.lower.includes(f));
  if (frag) return { hit: true, matched: [frag], by: 'title-fragment' };
  const all = keywords instanceof Set ? keywords : new Set(keywords || []);
  const excluded = topicKeywords instanceof Set ? topicKeywords : new Set(topicKeywords || []);
  const discriminative = [];
  for (const k of all) if (!excluded.has(k)) discriminative.push(k);
  const pool = discriminative.length >= 2 ? discriminative : [...all];
  const threshold = discriminative.length >= 2 ? 2 : 3;
  const matched = [];
  for (const k of pool) {
    if (speech.keywords.has(k)) matched.push(k);
  }
  return { hit: matched.length >= threshold, matched, by: matched.length >= threshold ? 'keyword' : null };
}

/** 取发言中命中词附近的片段（默认 60 字），比固定取开头更能说明「命中在哪」 */
function snippetAround(speech, matched = [], size = 60) {
  const content = asString(speech && speech.content);
  if (!content) return '';
  const terms = (matched || []).filter(t => t && t.length >= 2);
  const lower = content.toLowerCase();
  for (const t of terms) {
    const idx = lower.indexOf(String(t).toLowerCase());
    if (idx >= 0) {
      const start = Math.max(0, idx - Math.min(16, Math.floor(size / 3)));
      return content.slice(start, start + size);
    }
  }
  return content.slice(0, size);
}

/** 辩题词：从 room.topic 提取的关键词集合（含 2 字窗口），用于从匹配关键词中剔除 */
function topicKeywordSet(topic) {
  return extractKeywords(topic);
}

// ---------- 引用与侧别 ----------

function sideOfSpeech(entry) {
  const pos = asString(entry.position).toLowerCase();
  if (pos.includes('affirmative') || pos.includes('正方')) return 'affirmative';
  if (pos.includes('negative') || pos.includes('反方')) return 'negative';
  const speaker = asString(entry.speaker);
  if (speaker.includes('正方')) return 'affirmative';
  if (speaker.includes('反方')) return 'negative';
  return 'unknown';
}

/** 引用与共享资料是否可追溯：URL 规范化相等，或标题归一化后相等/互相包含（短标题需 ≥4 字符） */
function citationMatchesMaterial(title, url, material) {
  if (!material) return false;
  const cu = canonicalUrl(url);
  const mu = canonicalUrl(material.url);
  if (cu && mu && cu === mu) return true;
  const ct = normText(title);
  const mt = normText(material.title);
  if (!ct || !mt) return false;
  if (ct === mt) return true;
  const shorter = Math.min(ct.length, mt.length);
  return shorter >= 4 && (ct.includes(mt) || mt.includes(ct));
}

function positionLabel(position) {
  const p = asString(position).toLowerCase();
  if (!p) return '';
  if (p.includes('affirmative')) return '正方';
  if (p.includes('negative')) return '反方';
  return asString(position);
}

/**
 * 生成验证报告。
 * @param {object} rawRoom 房间原始对象（或序列化对象）
 * @param {object} debate { id?, topic?, history?, library?, rounds? }，缺字段按空处理，不抛异常
 */
function buildValidationReport(rawRoom, debate) {
  const room = serializeRoom(rawRoom);
  const d = isPlainObject(debate) ? debate : {};
  const history = (Array.isArray(d.history) ? d.history : []).filter(h => isPlainObject(h));
  const guide = buildGuide(room);
  const materials = Array.isArray(room.materials) ? room.materials : [];
  const dossier = room.dossier || {};
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const suggestions = Array.isArray(dossier.evidenceSuggestions) ? dossier.evidenceSuggestions : [];
  const opposing = Array.isArray(dossier.opposingArguments) ? dossier.opposingArguments : [];

  // 辩题词（如辩题里的「搭子/社交/降级」）：命中判定时剔除，避免「只要提到辩题就算命中」的指标虚高。
  // 辩论主题默认取房间辩题；debate.topic 若与房间一致使用房间的（两者通常相同）。
  const topicKeywords = topicKeywordSet(room.topic || d.topic || '');

  // debate.library：用于给缺 title/url 的引用补 source 信息；缺失时跳过，不影响其它计算
  const libraryById = new Map();
  for (const item of Array.isArray(d.library) ? d.library : []) {
    if (item && item.id != null) libraryById.set(String(item.id), item);
  }

  // ---------- 1) 遍历发言与引用 ----------
  const speeches = [];
  const validCitations = [];
  const unmatchedSources = [];
  const unmatchedSeen = new Set();
  const citedMaterialIds = new Set();
  let validCount = 0;
  let invalidCount = 0;

  history.forEach((entry, index) => {
    const content = asString(entry.content);
    const round = Number.isFinite(Number(entry.round)) ? Number(entry.round) : index + 1;
    const speaker = asString(entry.speaker).trim()
      || positionLabel(entry.position)
      || `第 ${round} 轮发言`;
    const position = asString(entry.position);
    const side = sideOfSpeech(entry);
    const matchedHere = new Set();
    const cites = [];

    for (const raw of Array.isArray(entry.citations) ? entry.citations : []) {
      const cObj = typeof raw === 'string' ? { id: raw } : isPlainObject(raw) ? raw : null;
      if (!cObj) continue;
      const lib = cObj.id != null ? libraryById.get(String(cObj.id)) : null;
      const title = asString(cObj.title).trim() || asString(lib && lib.title).trim();
      const url = asString(cObj.url).trim() || asString(lib && lib.url).trim() || null;
      validCount++;
      const matchedMaterials = materials.filter(m => citationMatchesMaterial(title, url, m));
      for (const m of matchedMaterials) {
        citedMaterialIds.add(m.id);
        matchedHere.add(m.id);
      }
      const traceable = matchedMaterials.length > 0;
      const cite = {
        id: cObj.id != null ? String(cObj.id) : '',
        title,
        url,
        traceable,
        round,
        speaker,
      };
      validCitations.push(cite);
      cites.push(cite);
      if (!traceable) {
        const key = cite.id
          ? `id:${cite.id}`
          : cite.url
            ? `url:${canonicalUrl(cite.url)}`
            : `title:${normText(cite.title)}`;
        if (!unmatchedSeen.has(key)) {
          unmatchedSeen.add(key);
          unmatchedSources.push({ id: cite.id || '', title: cite.title || '', url: cite.url || null });
        }
      }
    }

    const invalidList = Array.isArray(entry.invalidCitations) ? entry.invalidCitations : [];
    invalidCount += invalidList.length;

    speeches.push({
      index,
      round,
      speaker,
      position,
      side,
      content,
      lower: content.toLowerCase(),
      keywords: extractKeywords(content),
      cites,
      matchedMaterialIds: matchedHere,
    });
  });

  const traceableCount = validCitations.filter(c => c.traceable).length;

  // ---------- 2) 侧别划分 ----------
  const roomSide = ['affirmative', 'negative', 'both'].includes(room.side) ? room.side : 'affirmative';
  const ourSpeeches = roomSide === 'both' ? speeches : speeches.filter(s => s.side === roomSide);
  const opponentSpeeches = roomSide === 'both'
    ? speeches
    : speeches.filter(s => s.side === (roomSide === 'affirmative' ? 'negative' : 'affirmative'));

  // ---------- 3) 论点覆盖（启发式） ----------
  const argumentsBreakdown = [];
  let argumentsMatched = 0;
  let mechanismMatched = 0;
  for (const arg of args) {
    const linked = materials.filter(m => m.argumentId === arg.id);
    const keywords = extractKeywords(`${arg.title} ${arg.claim}`);
    const fragments = titleFragments(arg.title);
    let evidenceCited = false;
    let keywordMatched = false;
    let firstHit = null;
    for (const s of ourSpeeches) {
      const citeHit = linked.length > 0 && linked.some(m => s.matchedMaterialIds.has(m.id));
      if (citeHit) evidenceCited = true;
      const kw = matchSpeech(s, keywords, fragments, topicKeywords);
      if (kw.hit) keywordMatched = true;
      if (!firstHit && (citeHit || kw.hit)) {
        firstHit = {
          round: s.round,
          by: citeHit ? 'citation' : kw.by || 'keyword',
          snippet: kw.hit ? snippetAround(s, kw.matched, 60) : s.content.slice(0, 60),
          matched: kw.hit ? kw.matched.slice(0, 8) : [],
        };
      }
    }
    const matchedInDebate = evidenceCited || keywordMatched;
    if (matchedInDebate) argumentsMatched++;

    // 机制举证覆盖：论点 mechanism 关键词在我方发言中命中 ≥2 个区分词（fragments 传空数组，排除辩题词）
    let mechanismMatchedHere = false;
    const mechanismKeywords = extractKeywords(arg.mechanism);
    if (mechanismKeywords.size > 0) {
      for (const s of ourSpeeches) {
        const res = matchSpeech(s, mechanismKeywords, [], topicKeywords);
        if (res.hit) {
          mechanismMatchedHere = true;
          break;
        }
      }
    }
    if (mechanismMatchedHere) mechanismMatched++;

    argumentsBreakdown.push({
      id: arg.id,
      title: arg.title,
      matchedInDebate,
      mechanismMatched: mechanismMatchedHere,
      evidenceCited,
      linkedMaterialCount: linked.length,
      matchedRound: firstHit ? firstHit.round : null,
      matchedBy: firstHit ? firstHit.by : null,
      hitSnippet: firstHit ? firstHit.snippet : '',
      matchedKeywords: firstHit && firstHit.matched ? firstHit.matched : [],
    });
  }

  // ---------- 4) 证据需求覆盖 ----------
  const materialByNeed = new Map();
  for (const m of materials) {
    if (!m || !m.needId) continue;
    if (!materialByNeed.has(m.needId)) materialByNeed.set(m.needId, []);
    materialByNeed.get(m.needId).push(m);
  }
  const needsBreakdown = [];
  for (const arg of args) {
    for (const need of Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : []) {
      const linkedMaterials = materialByNeed.get(need.id) || [];
      needsBreakdown.push({
        id: need.id,
        description: need.description,
        covered: linkedMaterials.length > 0,
        citedInDebate: linkedMaterials.some(m => citedMaterialIds.has(m.id)),
        argumentId: arg.id,
        argumentTitle: arg.title,
      });
    }
  }
  const needCount = needsBreakdown.length;
  const needsCovered = needsBreakdown.filter(n => n.covered).length;

  // ---------- 5) 攻防预判命中（启发式） ----------
  const opposingBreakdown = [];
  let opponentHits = 0;
  for (const opp of opposing) {
    const keywords = extractKeywords(`${opp.title} ${opp.evidence}`);
    const fragments = titleFragments(opp.title);
    let hitInfo = null;
    for (const s of opponentSpeeches) {
      const res = matchSpeech(s, keywords, fragments, topicKeywords);
      if (res.hit) {
        hitInfo = { speech: s, matched: res.matched };
        break;
      }
    }
    if (hitInfo) {
      opponentHits++;
      opposingBreakdown.push({
        id: opp.id,
        title: opp.title,
        hit: true,
        hitRound: hitInfo.speech.round,
        hitBy: hitInfo.speech.speaker,
        hitSnippet: snippetAround(hitInfo.speech, hitInfo.matched, 60),
        matchedKeywords: hitInfo.matched.slice(0, 8),
      });
    } else {
      opposingBreakdown.push({
        id: opp.id,
        title: opp.title,
        hit: false,
        hitRound: null,
        hitBy: null,
        hitSnippet: '',
        matchedKeywords: [],
      });
    }
  }

  // ---------- 6) 原始指标（0–1 比例；readiness 0–100） ----------
  const suggestionsSearched = suggestions.filter(s => s && s.status === 'searched').length;
  const evidenceCoverageRaw = needCount > 0 ? needsCovered / needCount : materials.length > 0 ? 1 : 0;
  const searchedSuggestionRateRaw = suggestions.length > 0 ? suggestionsSearched / suggestions.length : 0;
  const citationValidityRaw = validCount + invalidCount > 0 ? validCount / (validCount + invalidCount) : 0;
  const prepCitationShareRaw = validCount > 0 ? traceableCount / validCount : 0;
  const argumentCoverageRaw = args.length > 0 ? argumentsMatched / args.length : 0;
  const mechanismCoverageRaw = args.length > 0 ? mechanismMatched / args.length : 0;
  const opponentHitRateRaw = opposing.length > 0 ? opponentHits / opposing.length : 0;

  const rawMetrics = {
    readiness: guide.readiness,
    evidenceCoverage: evidenceCoverageRaw,
    searchedSuggestionRate: searchedSuggestionRateRaw,
    prepCitationShare: prepCitationShareRaw,
    citationValidity: citationValidityRaw,
    argumentCoverage: argumentCoverageRaw,
    mechanismCoverage: mechanismCoverageRaw,
    opponentHitRate: opponentHitRateRaw,
  };

  // composite：100 × Σ(metric × weight)，readiness 按 /100 折算；用未舍入比例计算后保留 1 位小数
  const weighted = DIMENSION_ORDER.reduce((sum, key) => {
    const value = key === 'readiness' ? rawMetrics[key] / 100 : rawMetrics[key];
    return sum + value * WEIGHTS[key];
  }, 0);
  const composite = clamp(round1(100 * weighted), 0, 100);

  const metrics = {
    readiness: rawMetrics.readiness,
    evidenceCoverage: round3(evidenceCoverageRaw),
    searchedSuggestionRate: round3(searchedSuggestionRateRaw),
    prepCitationShare: round3(prepCitationShareRaw),
    citationValidity: round3(citationValidityRaw),
    argumentCoverage: round3(argumentCoverageRaw),
    mechanismCoverage: round3(mechanismCoverageRaw),
    opponentHitRate: round3(opponentHitRateRaw),
    composite,
  };

  const counts = {
    speeches: history.length,
    arguments: args.length,
    argumentsMatched,
    mechanismMatched,
    needs: needCount,
    needsCovered,
    suggestions: suggestions.length,
    suggestionsSearched,
    validCitations: validCount,
    invalidCitations: invalidCount,
    traceableCitations: traceableCount,
    opposing: opposing.length,
    opponentHits,
  };

  const dimensions = DIMENSION_ORDER.map(key => ({
    key,
    label: DIMENSION_LABELS[key],
    score: key === 'readiness' ? rawMetrics[key] : round1(rawMetrics[key] * 100),
    weight: WEIGHTS[key],
  }));

  // ---------- 7) 口径说明 ----------
  const notes = [
    '备赛就绪度（readiness）复用智能引导得分（0–100）：按 5 个维度加权——辩题设定 0.10、拆题立论 0.30、资料证据 0.20、攻防质询 0.25、辩位演练 0.15。',
    '证据覆盖率 = 已覆盖证据需求数 / 证据需求总数；无证据需求时，有共享资料记 1，否则记 0。',
    '检索执行率 = 状态为「已检索」的检索建议数 / 检索建议总数；无检索建议记 0。',
    '引用有效率 = 有效引用数 /（有效引用数 + 无效引用数）；无引用记 0。有效引用取 history[].citations，无效引用取 history[].invalidCitations（每个元素计 1 处）。',
    '备赛资料引用占比 = 可追溯引用数 / 有效引用数；无有效引用记 0。可追溯 = 引用 URL 与共享资料 URL 规范化后相等，或标题归一化后相等/互相包含（短标题需 ≥4 个归一化字符才按包含匹配）。',
    '论点覆盖 = 被覆盖论点数 / 论点数：论点关联材料（material.argumentId）被引用，或我方发言命中论点 title/claim 的关键词（中文 2 字切分去停用 bigram、英文按词；命中 ≥2 个不同关键词，或命中 title 连续 4 个汉字片段）。',
    '机制举证覆盖 = 机制举证命中论点数 / 论点数：对每个论点取 mechanism 文本关键词（中文 2 字切分去停用 bigram、英文按词），在我方发言中命中 ≥2 个不同关键词即算命中（不用 title 片段兜底；并剔除辩题词，避免「只提辩题就算命中」）；mechanism 为空记未命中；无论点记 0。只判断机制关键词是否说出，不判断机制逻辑是否正确。',
    '攻防预判命中率 = 命中预判论点的数量 / 预判对方论点总数：对方发言命中预判论点 title/evidence 的关键词（规则同上，不含我方 response 以免自我命中；并剔除辩题词）；取首个命中发言的轮次/发言人与命中词附近 60 字片段；无预判记 0。',
    '匹配口径（真实辩题校准）：从目标文本提取的关键词中剔除辩题词（room.topic 的 2 字窗口）；剩余区分词 ≥2 个时，命中 ≥2 个区分词才算「命中」；区分词不足 2 个时退回全量关键词并需命中 ≥3 个。这样避免辩题里的通用词（如「搭子」「社交」「降级」）占用命中名额、把指标抬高到 100%。',
    '综合得分 composite = 100 × Σ(指标 × 权重)，readiness 按 /100 折算、其余指标为 0–1 比例；权重合计 1：readiness 0.20、证据覆盖率 0.15、检索执行率 0.10、备赛资料引用占比 0.20、引用有效率 0.15、论点覆盖 0.05、机制举证覆盖 0.05、攻防预判命中率 0.10。composite 用未舍入比例计算后保留 1 位小数，展示比例保留 3 位小数。',
    '评委述票口径提示：评委更看重机制层举证（「不认没有经过机理层面举证的论断」），其次是判准合题性、数据实证与对冲、交锋回应与战场、技术动作与价值态度一致性；自动指标只是备赛→实战的体检，需结合人工 rubric 复盘。',
  ];
  if (roomSide === 'both') {
    notes.push('房间为双持方：双方发言均计作「我方」用于论点覆盖，也均计作「对方」用于攻防预判命中。');
  }
  if (validCount === 0) notes.push('本场没有有效引用：引用有效率与备赛资料引用占比均按 0 计。');
  if (invalidCount > 0) notes.push(`本场检测到 ${invalidCount} 处无效引用，已计入引用有效率的分母。`);
  if (needCount === 0) notes.push('尚未拆解证据需求：证据覆盖率在有共享资料时记 1，否则记 0；证据需求覆盖明细为空。');
  if (suggestions.length === 0) notes.push('尚未生成检索建议：检索执行率按 0 计。');
  if (opposing.length === 0) notes.push('尚未预判对方论点：攻防预判命中率按 0 计。');
  if (args.length === 0) notes.push('尚未生成论点提纲：论点覆盖与机制举证覆盖均按 0 计。');
  if (history.length === 0) notes.push('本场无发言记录（history 为空）：引用与命中类指标按 0 计，报告主要反映备赛准备度。');
  notes.push('说明：验证报告是「备赛 → 实战」的自动体检，不是裁判评分；自动启发式指标建议结合教练/评委 rubric 人工复盘（见 docs/training-validation.md）。');

  // ---------- 8) 改进建议（按低分项，1–3 条） ----------
  const improvement = [];
  const pct = v => `${Math.round(v * 100)}%`;

  if (history.length === 0) {
    improvement.push('本场没有发言记录：请传入包含 history 的辩论数据（如 GET /api/debate/:id 返回的 debate）再评估备赛与实战的衔接。');
  }

  // 证据缺口：优先指出缺口最多的论点
  if (needCount > 0 && needsCovered < needCount) {
    const uncovered = needsBreakdown.filter(n => !n.covered);
    const byArg = new Map();
    for (const n of uncovered) {
      if (!byArg.has(n.argumentId)) byArg.set(n.argumentId, { title: n.argumentTitle, items: [] });
      byArg.get(n.argumentId).items.push(n);
    }
    const top = [...byArg.values()].sort((a, b) => b.items.length - a.items.length)[0];
    const shown = top.items.slice(0, 2).map(n => `「${n.description.length > 36 ? `${n.description.slice(0, 36)}…` : n.description}」`).join('、');
    improvement.push(
      `证据缺口：论点「${top.title}」的 ${top.items.length} 项证据需求未覆盖（${shown}${uncovered.length > top.items.length ? `；全房间共 ${uncovered.length} 项未覆盖` : ''}）。建议在共享资料中补充可追溯的官方统计/权威报告，并关联到对应证据需求。`,
    );
  }

  // 引用规范
  if (invalidCount > 0) {
    improvement.push(
      `引用规范：本场出现 ${invalidCount} 处无效/编造引用（引用有效率 ${pct(citationValidityRaw)}）。发言时只引用已进入资料库的来源编号，赛前用验证报告复核来源。`,
    );
  } else if (validCount + invalidCount === 0) {
    improvement.push('引用记录：本场没有引用任何资料。建议在立论与驳论中至少引用共享资料库中的来源编号，让论证可追溯、可核验。');
  }

  // 备赛资料衔接
  if (validCount > 0 && prepCitationShareRaw < 1) {
    const untraceable = validCount - traceableCount;
    improvement.push(
      `备赛衔接：备赛资料引用占比 ${pct(prepCitationShareRaw)}（${untraceable}/${validCount} 条有效引用无法追溯到本房间共享资料）。建议把关键证据沉淀到共享资料，开赛时「用备赛资料开赛」带入资料库。`,
    );
  }

  // 机制举证：论点覆盖 ≠ 机制讲清；评委明确表示不认没有机理层面举证的论断
  // （放在论点执行之前：机制层举证是评委述票重点关注项，缺口时优先出现在改进建议中）
  if (args.length > 0 && mechanismMatched < args.length) {
    const unmechanized = argumentsBreakdown.filter(a => !a.mechanismMatched).map(a => `「${a.title.length > 30 ? `${a.title.slice(0, 30)}…` : a.title}」`);
    improvement.push(
      `机制举证：论点覆盖 ${argumentsMatched}/${args.length} 但机制展开命中 ${mechanismMatched}/${args.length}；评委明确表示不认没有机理层面举证的论断，建议发言时讲清因果链并用证据落点（${unmechanized.slice(0, 2).join('、')}${unmechanized.length > 2 ? ' 等' : ''}机制未说清）。`,
    );
  }

  // 论点执行
  if (args.length > 0 && argumentsMatched < args.length) {
    const unmatched = argumentsBreakdown.filter(a => !a.matchedInDebate).map(a => `「${a.title.length > 30 ? `${a.title.slice(0, 30)}…` : a.title}」`);
    improvement.push(
      `论点执行：预置论点覆盖 ${argumentsMatched}/${args.length}，${unmatched.slice(0, 2).join('、')}${unmatched.length > 2 ? ' 等' : ''}未在发言中体现。建议明确由哪位辩手在哪个环节展开，或降级为 reserve。`,
    );
  }

  // 攻防预判
  if (opposing.length === 0) {
    improvement.push('攻防预判：尚未预判对方论点，攻防预判命中率记为 0。建议在提纲中至少预判 2 个对方核心论点并准备回应。');
  } else if (opponentHits < opposing.length) {
    const unhit = opposingBreakdown.filter(o => !o.hit).map(o => `「${o.title.length > 30 ? `${o.title.slice(0, 30)}…` : o.title}」`);
    improvement.push(
      `攻防预判：预判对方论点命中 ${opponentHits}/${opposing.length}，${unhit.slice(0, 2).join('、')}${unhit.length > 2 ? ' 等' : ''}未被对方触及。可把它们作为我方主动进攻点，或降低准备优先级。`,
    );
  }

  // 检索执行
  if (suggestions.length > 0 && suggestionsSearched < suggestions.length) {
    improvement.push(
      `检索执行：还有 ${suggestions.length - suggestionsSearched} 条证据检索建议处于「待检索」。建议按检索词补齐资料，并在共享资料中关联对应证据需求。`,
    );
  }

  const improvementOut = improvement.slice(0, 3);
  if (improvementOut.length === 0) {
    if (composite >= 80) {
      improvementOut.push(`整体衔接良好（综合 ${composite} 分）：备赛资料在实战中被有效引用、论点覆盖充分。可用下一场辩论再次验证并对比分数变化。`);
    } else {
      improvementOut.push(`综合得分 ${composite} 分：建议优先补齐低分项（引用可追溯性、论点执行与攻防预判），再生成下一份验证报告对比变化。`);
    }
  }

  return {
    id: makeId('vr', 5),
    debateId: typeof d.id === 'string' && d.id.trim() ? d.id.trim() : '未关联辩论',
    topic: typeof d.topic === 'string' && d.topic.trim() ? d.topic.trim() : room.topic || '',
    createdAt: nowIso(),
    metrics,
    counts,
    breakdown: {
      dimensions,
      arguments: argumentsBreakdown,
      needs: needsBreakdown,
      opposing: opposingBreakdown,
      citations: {
        valid: validCount,
        invalid: invalidCount,
        traceable: traceableCount,
        unmatchedSources,
      },
    },
    weights: { ...WEIGHTS },
    notes,
    suggestions: improvementOut,
  };
}

module.exports = {
  buildValidationReport,
  extractKeywords,
  titleFragments,
  matchSpeech,
  snippetAround,
  topicKeywordSet,
  citationMatchesMaterial,
  sideOfSpeech,
  WEIGHTS,
  DIMENSION_LABELS,
};
