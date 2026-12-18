import { useState, useEffect } from 'react';
import { analyzeTopic as analyzeTopicSSE, searchMaterials as searchMaterialsSSE, createDebate, getStyles, getPositions, getHealth } from './services/api';
import ArenaRoom from './arena/ArenaRoom';
import ArenaHall from './arena/ArenaHall';
import PrepWorkbench from './prep/PrepWorkbench';

const MODEL_PRESETS = {
  deepseek: { label: 'DeepSeek', baseURL: 'https://api.deepseek.com', model: 'deepseek-flash' },
  openai: { label: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o' },
  moonshot: { label: 'Moonshot', baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
};

// 竞技场房间会话与页面偏好持久化（刷新/分享链接恢复）
const SESSION_KEY = 'arena_session';
const LAST_TAB_KEY = 'arena_last_tab';
const VALID_TABS = ['prep', 'analysis', 'config', 'arena', 'hall'];

function readSavedSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return saved && saved.roomId ? saved : null;
  } catch {
    return null;
  }
}

function newViewerId(prefix = 'v') {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

// 首次加载时的路由：分享链接 /?room=CODE → 恢复本机会话或去大厅；否则恢复上次页面
function resolveInitialRoute() {
  const saved = readSavedSession();
  let roomParam = '';
  try { roomParam = new URLSearchParams(window.location.search).get('room') || ''; } catch { /* ignore */ }
  let last = 'prep';
  try { last = localStorage.getItem(LAST_TAB_KEY) || 'prep'; } catch { /* ignore */ }
  if (roomParam) {
    if (saved && (saved.code === roomParam || saved.roomId === roomParam)) {
      return { tab: 'arena', session: saved, hallCode: '' };
    }
    return { tab: 'hall', session: null, hallCode: roomParam };
  }
  if (last === 'arena' && saved) return { tab: 'arena', session: saved, hallCode: '' };
  if (VALID_TABS.includes(last) && last !== 'arena') return { tab: last, session: null, hallCode: '' };
  return { tab: 'prep', session: null, hallCode: '' };
}

function App() {
  const [initialRoute] = useState(resolveInitialRoute);
  const [tab, setTab] = useState(initialRoute.tab);
  const [topic, setTopic] = useState('');
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('debate_apikey') || '');
  const [modelPreset, setModelPreset] = useState('deepseek');
  const [customModel, setCustomModel] = useState('');
  const [customBaseURL, setCustomBaseURL] = useState('');
  const [loading, setLoading] = useState(false);
  const [styles, setStyles] = useState([]);
  const [positions, setPositions] = useState([]);

  // 分析结果
  const [analysis, setAnalysis] = useState(null);
  const [materials, setMaterials] = useState([]);
  const [materialKeyword, setMaterialKeyword] = useState([]);
  const [materialsMeta, setMaterialsMeta] = useState(null); // { mode, droppedCount }
  const [researchSteps, setResearchSteps] = useState([]);
  const [webSearch, setWebSearch] = useState(null); // 后端配置的搜索服务名，null 表示未配置
  const [allowWebSearch, setAllowWebSearch] = useState(true);

  // 赛制配置
  const [rounds, setRounds] = useState([
    { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
    { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
    { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
    { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
    { position: 'affirmative_3', styleId: 'generic_aggressive', timeLimit: 300 },
    { position: 'negative_3', styleId: 'generic_aggressive', timeLimit: 300 },
    { position: 'affirmative_4', styleId: 'generic_defensive', timeLimit: 300 },
    { position: 'negative_4', styleId: 'generic_defensive', timeLimit: 300 },
  ]);

  // 竞技场实时房间会话（主持人带 hostToken；观众无 hostToken）；跨刷新恢复
  const [activeSession, setActiveSession] = useState(initialRoute.session);
  const [hallInitialCode, setHallInitialCode] = useState(initialRoute.hallCode);

  // 初始化加载辩手风格、辩位和后端能力
  useEffect(() => {
    getStyles().then(r => setStyles(r.styles || [])).catch(() => {});
    getPositions().then(r => setPositions(r.positions || [])).catch(() => {});
    getHealth().then(r => setWebSearch(r.webSearch || null)).catch(() => {});
  }, []);

  // 记住上次所在页面（刷新后恢复；无会话时不会停在空的竞技场）
  useEffect(() => {
    try { localStorage.setItem(LAST_TAB_KEY, tab); } catch { /* ignore */ }
  }, [tab]);

  // 保存 API Key
  const updateApiKey = (val) => {
    setApiKey(val);
    localStorage.setItem('debate_apikey', val);
  };

  // 获取当前模型配置
  const getModelConfig = () => {
    const preset = MODEL_PRESETS[modelPreset];
    if (modelPreset === 'custom') {
      return { baseURL: customBaseURL, model: customModel, apiKey };
    }
    return { baseURL: preset.baseURL, model: preset.model, apiKey };
  };

  // 统一错误处理
  const handleServiceError = (action, data) => {
    const msg = data.error || '未知错误';
    if (msg.includes('401') || msg.includes('Authentication') || msg.includes('api key')) {
      alert(`${action}失败：API Key 认证失败。\n\n请检查：\n1. 顶部 API Key 是否已正确填写\n2. 选择的模型预设是否匹配你的 Key（如 DeepSeek Key 不能用于 OpenAI）\n3. 你的 API Key 是否还有余额`);
    } else {
      alert(`${action}失败: ${msg}`);
    }
  };

  // 执行辩题分析
  const handleAnalyze = () => {
    if (!topic.trim()) return;
    setLoading(true);
    setAnalysis(null);
    setMaterials([]);

    analyzeTopicSSE(topic, getModelConfig(), (type, data) => {
      if (type === 'done') {
        setAnalysis(data);
        setLoading(false);
      } else if (type === 'error') {
        handleServiceError('辩题分析', data);
        setLoading(false);
      }
    });
  };

  // 资料研究 Agent：联网搜索并整理带来源的材料
  const handleSearchMaterials = () => {
    if (!topic.trim()) return;
    setLoading(true);
    setMaterials([]);
    setMaterialsMeta(null);
    setResearchSteps([]);

    searchMaterialsSSE(topic, getModelConfig(), (type, data) => {
      if (type === 'tool_call') {
        setResearchSteps(prev => [...prev, { ...data, summary: null }]);
      } else if (type === 'tool_result') {
        setResearchSteps(prev => prev.map((s, i) => (i === prev.length - 1 ? { ...s, summary: data.summary } : s)));
      } else if (type === 'done') {
        setMaterials(data.materials || []);
        setMaterialKeyword(data.searchKeywords || []);
        setMaterialsMeta({ mode: data.mode, droppedCount: data.droppedCount || 0, parseError: data.parseError });
        setLoading(false);
      } else if (type === 'error') {
        handleServiceError('材料搜索', data);
        setLoading(false);
      }
    });
  };

  // 添加轮次
  const addRound = () => {
    setRounds([...rounds, { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 }]);
  };

  // 移除轮次
  const removeRound = (idx) => {
    if (rounds.length <= 2) return;
    setRounds(rounds.filter((_, i) => i !== idx));
  };

  // 更新轮次
  const updateRound = (idx, field, value) => {
    const updated = [...rounds];
    updated[idx] = { ...updated[idx], [field]: value };
    setRounds(updated);
  };

  // ===== 竞技场房间会话 =====
  const enterRoom = (session) => {
    const safe = { ...session };
    setActiveSession(safe);
    setHallInitialCode('');
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(safe));
      localStorage.setItem(LAST_TAB_KEY, 'arena');
    } catch { /* ignore */ }
    setTab('arena');
  };

  // 离开房间：保留会话（从大厅重进同房间可恢复主持身份），回到观战大厅
  const exitRoom = () => {
    setActiveSession(null);
    try { localStorage.setItem(LAST_TAB_KEY, 'hall'); } catch { /* ignore */ }
    setTab('hall');
  };

  // 从观战大厅进入：若本机曾主持该房间，恢复 hostToken（不对外暴露）
  const handleHallEnter = (session) => {
    let merged = { ...session };
    const saved = readSavedSession();
    if (saved && saved.code === session.code && saved.hostToken) {
      merged = { ...merged, hostToken: saved.hostToken, name: saved.name || merged.name };
    }
    enterRoom(merged);
  };

  const createRoomForDebate = async ({ id, topic: debateTopic, materials: debateMaterials }) => {
    const res = await createDebate({
      id,
      topic: debateTopic,
      rounds: rounds.map(r => ({ ...r, timeLimit: Number(r.timeLimit) })),
      materials: debateMaterials || [],
      modelConfig: getModelConfig(),
      allowWebSearch,
    });
    if (res.error) throw new Error(res.error);
    const roomInfo = res.room || { id, code: '', hostToken: '' };
    return { roomInfo, debate: res.debate };
  };

  // 创建并开始辩论（赛制配置页）
  const handleStartDebate = async () => {
    if (!topic.trim()) return alert('请先输入辩题');
    if (!apiKey.trim()) return alert('请先配置 API Key（离线演示模式随便填一个即可）');

    const id = 'debate_' + Date.now();
    try {
      // 研究得到的材料：要点 + 原文摘录 + 网址一起放进资料库，辩手检索时能看到原文
      const materialsForDebate = materials.map(m => {
        const src = m.sources?.[0];
        const excerpt = (m.sources || []).map(s => s.excerpt).filter(Boolean).join('\n');
        return {
          title: m.title,
          content: excerpt ? `${m.content}\n原文摘录：${excerpt}` : m.content,
          url: src?.url,
          origin: m.verified ? 'research' : 'user',
        };
      });
      const { roomInfo } = await createRoomForDebate({ id, topic, materials: materialsForDebate });
      enterRoom({
        roomId: roomInfo.id || id,
        code: roomInfo.code || '',
        hostToken: roomInfo.hostToken || '',
        viewerId: newViewerId('host'),
        name: '主持人',
      });
    } catch (e) {
      alert('创建辩论失败: ' + e.message);
    }
  };

  // 备赛工作台 → 竞技场：把共享资料作为普通 materials 带入（显式单向桥接，备赛模块不参与对战逻辑）
  const handleLaunchFromPrep = async ({ topic: prepTopic, materials: prepMaterials } = {}) => {
    const t = String(prepTopic || '').trim();
    if (!t) throw new Error('当前备赛房间还没有辩题，请先填写辩题。');
    if (!apiKey.trim()) {
      throw new Error('请先在顶部填写 API Key 后再开赛（离线演示模式随便填一个即可）。');
    }
    const id = 'debate_' + Date.now();
    try {
      const { roomInfo } = await createRoomForDebate({
        id,
        topic: t,
        materials: Array.isArray(prepMaterials) ? prepMaterials : [],
      });
      setTopic(t);
      enterRoom({
        roomId: roomInfo.id || id,
        code: roomInfo.code || '',
        hostToken: roomInfo.hostToken || '',
        viewerId: newViewerId('host'),
        name: '主持人',
      });
    } catch (e) {
      throw new Error('创建辩论失败：' + e.message, { cause: e });
    }
  };

  return (
    <>
      {/* 导航栏 */}
      <nav className="navbar">
        <div className="navbar-brand">AI 辩论竞技场</div>
        <div className="navbar-tabs">
          <button className={tab === 'prep' ? 'active' : ''} onClick={() => setTab('prep')}>
            备赛工作台<span className="nav-badge">独立模块</span>
          </button>
          <span className="nav-sep" aria-hidden="true" />
          <button className={tab === 'analysis' ? 'active' : ''} onClick={() => setTab('analysis')}>
            辩题分析
          </button>
          <button className={tab === 'config' ? 'active' : ''} onClick={() => setTab('config')}>
            赛制配置
          </button>
          <button className={tab === 'arena' ? 'active' : ''} onClick={() => setTab('arena')}>
            AI 辩论
          </button>
          <button className={tab === 'hall' ? 'active' : ''} onClick={() => setTab('hall')}>
            观战大厅
          </button>
        </div>
      </nav>

      {/* ===== 侧边：API Key 配置 ===== */}
      <div style={{ padding: '12px 32px', background: '#0f1322', borderBottom: '1px solid #1e2a45', display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '13px', color: '#64748b' }}>API Key:</span>
        <input
          type="password"
          value={apiKey}
          onChange={e => updateApiKey(e.target.value)}
          placeholder="输入你的 API Key"
          style={{
            padding: '8px 14px', background: '#131829', border: '1px solid #2a3050',
            borderRadius: '8px', color: '#e0e6f0', fontSize: '13px', width: '280px', outline: 'none'
          }}
        />
        <span style={{ fontSize: '13px', color: '#64748b' }}>模型:</span>
        <div className="model-preset" style={{ marginBottom: 0 }}>
          {Object.entries(MODEL_PRESETS).map(([key, p]) => (
            <button key={key} className={`preset-btn ${modelPreset === key ? 'active' : ''}`}
              onClick={() => setModelPreset(key)}>{p.label}</button>
          ))}
          <button className={`preset-btn ${modelPreset === 'custom' ? 'active' : ''}`}
            onClick={() => setModelPreset('custom')}>自定义</button>
        </div>
        {modelPreset === 'custom' && (
          <>
            <input placeholder="Base URL" value={customBaseURL} onChange={e => setCustomBaseURL(e.target.value)}
              style={{ padding: '6px 12px', background: '#131829', border: '1px solid #2a3050', borderRadius: '8px', color: '#e0e6f0', fontSize: '12px', width: '200px' }} />
            <input placeholder="Model ID" value={customModel} onChange={e => setCustomModel(e.target.value)}
              style={{ padding: '6px 12px', background: '#131829', border: '1px solid #2a3050', borderRadius: '8px', color: '#e0e6f0', fontSize: '12px', width: '140px' }} />
          </>
        )}
        <span style={{ fontSize: '12px', color: '#475569', marginLeft: 'auto' }}>
          观战无需 Key · 备赛/开赛需模型 Key（离线演示：选「自定义」，Base URL 与 Model ID 留空，Key 随便填）
        </span>
      </div>

      {/* ===== 页面内容 ===== */}
      {tab === 'prep' && (
        <PrepWorkbench modelConfig={getModelConfig()} onLaunchDebate={handleLaunchFromPrep} />
      )}

      {tab === 'analysis' && (
        <div className="page-container">
          <h2 className="page-title">辩题分析</h2>
          <p className="page-subtitle">输入辩题，AI 将为你全面分析正反双方论点、检索相关论证材料</p>

          <div className="card">
            <div className="input-group">
              <input
                type="text"
                value={topic}
                onChange={e => setTopic(e.target.value)}
                placeholder="输入辩题，例如：人工智能的发展对人类利大于弊"
                onKeyDown={e => e.key === 'Enter' && handleAnalyze()}
              />
              <button className="btn btn-primary" onClick={handleAnalyze} disabled={loading || !topic.trim()}>
                {loading ? '分析中...' : '辩题分析'}
              </button>
              <button className="btn btn-secondary" onClick={handleSearchMaterials} disabled={loading || !topic.trim()}>
                {loading ? '搜索中...' : '搜索材料'}
              </button>
            </div>
          </div>

          {/* 加载状态 */}
          {loading && (
            <div className="card">
              <div className="spinner">
                <div className="spinner-dot" /><div className="spinner-dot" /><div className="spinner-dot" />
                <span>{researchSteps.length > 0 ? '资料研究 Agent 正在联网搜索...' : 'AI 正在分析中，请稍候...'}</span>
              </div>
              <ToolSteps steps={researchSteps} />
            </div>
          )}

          {/* 分析结果 */}
          {analysis && !analysis.raw && (
            <div className="card">
              <h3 className="card-title">分析结果</h3>
              {analysis.topicSummary && (
                <p style={{ color: '#94a3b8', marginBottom: '16px' }}>{analysis.topicSummary}</p>
              )}

              {analysis.keyConcepts && (
                <div style={{ marginBottom: '16px' }}>
                  <span style={{ fontSize: '13px', color: '#64748b' }}>关键概念：</span>
                  {analysis.keyConcepts.map((c, i) => <span key={i} className="tag">{c}</span>)}
                </div>
              )}

              {analysis.clashPoints && (
                <div style={{ marginBottom: '16px' }}>
                  <span style={{ fontSize: '13px', color: '#64748b' }}>核心交锋点：</span>
                  {analysis.clashPoints.map((c, i) => <span key={i} className="tag warn">{c}</span>)}
                </div>
              )}

              <div className="analysis-grid">
                <div className="analysis-column affirmative">
                  <h3>正方论点</h3>
                  {analysis.affirmativeArguments?.map((arg, i) => (
                    <div key={i} className="argument-item">
                      <div className="point">{i + 1}. {arg.point}</div>
                      <div className="evidence">{arg.evidence}</div>
                    </div>
                  ))}
                </div>
                <div className="analysis-column negative">
                  <h3>反方论点</h3>
                  {analysis.negativeArguments?.map((arg, i) => (
                    <div key={i} className="argument-item">
                      <div className="point">{i + 1}. {arg.point}</div>
                      <div className="evidence">{arg.evidence}</div>
                    </div>
                  ))}
                </div>
              </div>

              {analysis.debateTips && (
                <div style={{ padding: '14px', background: '#0f1322', borderRadius: '10px', marginTop: '12px' }}>
                  <span style={{ color: '#fbbf24', fontSize: '13px', fontWeight: 600 }}>策略建议：</span>
                  <span style={{ color: '#94a3b8', fontSize: '13px' }}> {analysis.debateTips}</span>
                </div>
              )}
            </div>
          )}

          {analysis?.raw && (
            <div className="card">
              <div className="speech-content">{analysis.raw}</div>
            </div>
          )}

          {/* 材料搜索结果 */}
          {materialsMeta?.mode === 'model_only' && !loading && (
            <div className="notice warn">
              后端未配置联网搜索，以下材料由模型凭记忆生成，<b>未经检索验证</b>，使用前请自行核实。
            </div>
          )}
          {materialsMeta?.parseError && !loading && (
            <div className="notice warn">模型没有按格式输出材料，请重试。</div>
          )}
          {materials.length > 0 && (
            <div className="card">
              <h3 className="card-title">相关资料</h3>
              {materialKeyword.length > 0 && (
                <div style={{ marginBottom: '16px' }}>
                  <span style={{ fontSize: '13px', color: '#64748b' }}>{materialsMeta?.mode === 'web' ? '实际搜索词：' : '建议搜索词：'}</span>
                  {materialKeyword.map((k, i) => <span key={i} className="tag">{k}</span>)}
                </div>
              )}
              {materialsMeta?.droppedCount > 0 && (
                <div className="notice">已丢弃 {materialsMeta.droppedCount} 条找不到搜索来源的材料。</div>
              )}
              <div className="materials-grid">
                {materials.map((m, i) => (
                  <div key={i} className="material-card">
                    <div className="mat-type">
                      {m.type}
                      {m.verified ? <span className="badge ok">有来源</span> : <span className="badge warn">未验证</span>}
                    </div>
                    <div className="mat-title">{m.title}</div>
                    <div className="mat-content">{m.content}</div>
                    <div className="mat-usage">用法：{m.usage}</div>
                    {m.sources?.map(s => (
                      <a key={s.id} className="source-link" href={s.url} target="_blank" rel="noreferrer">↗ {s.title}</a>
                    ))}
                  </div>
                ))}
              </div>
              <div style={{ fontSize: '13px', color: '#64748b', marginTop: '12px' }}>
                创建辩论时，这些材料会放进本场资料库，辩手发言前会检索并用 [S编号] 引用。
              </div>
            </div>
          )}

          {!analysis && materials.length === 0 && !loading && (
            <div className="empty-state">
              输入辩题，点击 "辩题分析" 或 "搜索材料" 开始
            </div>
          )}
        </div>
      )}

      {/* ===== 赛制配置页 ===== */}
      {tab === 'config' && (
        <div className="page-container">
          <h2 className="page-title">赛制配置</h2>
          <p className="page-subtitle">自定义辩论轮次、辩位和 AI 辩手风格</p>

          <div className="card">
            <div className="input-group">
              <input
                type="text"
                value={topic}
                onChange={e => setTopic(e.target.value)}
                placeholder="辩题（继续使用上方已输入的辩题）"
              />
            </div>
          </div>

          <div className="card">
            <h3 className="card-title">辩论轮次配置</h3>
            {rounds.map((round, idx) => {
              const sty = styles.find(s => s.id === round.styleId);
              return (
                <div key={idx} className="round-item">
                  <div className="round-number">{idx + 1}</div>
                  <select value={round.position} onChange={e => updateRound(idx, 'position', e.target.value)}>
                    {positions.map(p => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                  <select value={round.styleId} onChange={e => updateRound(idx, 'styleId', e.target.value)}>
                    {styles.map(s => (
                      <option key={s.id} value={s.id}>{s.name} ({s.style})</option>
                    ))}
                  </select>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>字数:</span>
                    <input type="number" value={round.timeLimit} onChange={e => updateRound(idx, 'timeLimit', e.target.value)}
                      style={{ width: '70px', padding: '6px 10px', background: '#0f1322', border: '1px solid #2a3050', borderRadius: '8px', color: '#e0e6f0', fontSize: '13px' }} />
                  </span>
                  {sty && <span className="round-info">{sty.name} · {sty.style}</span>}
                  <div className="round-actions">
                    <button className="btn btn-sm btn-danger" onClick={() => removeRound(idx)} disabled={rounds.length <= 2}>删除</button>
                  </div>
                </div>
              );
            })}
            <button className="btn btn-sm btn-secondary" onClick={addRound} style={{ marginTop: '8px' }}>
              + 添加轮次
            </button>

            <div style={{ marginTop: '24px', display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={handleStartDebate}>
                创建并进入实时房间
              </button>
              <span style={{ fontSize: '13px', color: '#64748b' }}>
                共 {rounds.length} 轮 · 资料库 {materials.length} 条 · 创建后可分享观战链接
              </span>
              <label style={{ fontSize: '13px', color: webSearch ? '#94a3b8' : '#475569', display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input type="checkbox" checked={allowWebSearch && !!webSearch} disabled={!webSearch}
                  onChange={e => setAllowWebSearch(e.target.checked)} />
                辩手可联网搜索{webSearch ? `（${webSearch}，每轮最多 2 次）` : '（后端未配置搜索 Key）'}
              </label>
            </div>

            {/* 辩论预设模板 */}
            <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px solid #1e2a45' }}>
              <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '12px' }}>快速模板：</div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {[
                  { label: '4v4 华语辩论', rounds: [
                    { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 300 },
                    { position: 'negative_1', styleId: 'generic_pro', timeLimit: 300 },
                    { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'affirmative_3', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'negative_3', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'affirmative_4', styleId: 'generic_defensive', timeLimit: 300 },
                    { position: 'negative_4', styleId: 'generic_defensive', timeLimit: 300 },
                  ]},
                  { label: '2v2 短辩论', rounds: [
                    { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 200 },
                    { position: 'negative_1', styleId: 'generic_pro', timeLimit: 200 },
                    { position: 'affirmative_2', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'negative_2', styleId: 'generic_aggressive', timeLimit: 300 },
                  ]},
                  { label: '明星辩手 4v4', rounds: [
                    { position: 'affirmative_1', styleId: 'huangzhizhong', timeLimit: 300 },
                    { position: 'negative_1', styleId: 'chenming', timeLimit: 300 },
                    { position: 'affirmative_2', styleId: 'zhouxuan', timeLimit: 300 },
                    { position: 'negative_2', styleId: 'majianong', timeLimit: 300 },
                    { position: 'affirmative_3', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'negative_3', styleId: 'generic_aggressive', timeLimit: 300 },
                    { position: 'affirmative_4', styleId: 'huangzhizhong', timeLimit: 300 },
                    { position: 'negative_4', styleId: 'chenming', timeLimit: 300 },
                  ]},
                ].map(tpl => (
                  <button key={tpl.label} className="btn btn-sm btn-secondary"
                    onClick={() => setRounds(tpl.rounds)}>
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== 竞技场：实时对战 / 观战房间 ===== */}
      {tab === 'arena' && (
        activeSession ? (
          <ArenaRoom session={activeSession} onExit={exitRoom} />
        ) : (
          <div className="page-container">
            <div className="empty-state">
              <p style={{ marginBottom: '16px' }}>还没有进入任何辩论房间。</p>
              <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <button className="btn btn-primary" onClick={() => setTab('hall')}>去观战大厅</button>
                <button className="btn btn-secondary" onClick={() => setTab('config')}>去赛制配置开赛</button>
              </div>
            </div>
          </div>
        )
      )}

      {/* ===== 观战大厅 ===== */}
      {tab === 'hall' && (
        <ArenaHall initialCode={hallInitialCode} onEnter={handleHallEnter} />
      )}
    </>
  );
}

const TOOL_LABELS = { web_search: '联网搜索', search_library: '检索资料库' };

/** 展示 Agent 的工具调用过程；collapsed 时折叠成一行，点开看详情 */
function ToolSteps({ steps, collapsed }) {
  if (!steps || steps.length === 0) return null;
  const list = (
    <ul className="tool-steps">
      {steps.map((s, i) => (
        <li key={i}>
          <span className="tool-name">{TOOL_LABELS[s.name] || s.name}</span>
          <span className="tool-query">{s.args?.query || JSON.stringify(s.args)}</span>
          <span className="tool-summary">{s.summary ? `→ ${s.summary}` : '…'}</span>
        </li>
      ))}
    </ul>
  );
  if (!collapsed) return list;
  return (
    <details className="tool-details">
      <summary>Agent 调用了 {steps.length} 次工具</summary>
      {list}
    </details>
  );
}

export default App;