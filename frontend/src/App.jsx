import { useState, useEffect, useRef } from 'react';
import { analyzeTopic as analyzeTopicSSE, searchMaterials as searchMaterialsSSE, runNextRound, runAllRounds, createDebate, getStyles, getPositions, getHealth } from './services/api';

const MODEL_PRESETS = {
  deepseek: { label: 'DeepSeek', baseURL: 'https://api.deepseek.com', model: 'deepseek-flash' },
  openai: { label: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o' },
  moonshot: { label: 'Moonshot', baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
};

function App() {
  const [tab, setTab] = useState('analysis');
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

  // 辩论状态
  const [debateId, setDebateId] = useState(null);
  const [debateHistory, setDebateHistory] = useState([]);
  const [streamingContent, setStreamingContent] = useState('');
  const [debating, setDebating] = useState(false);
  const [currentRound, setCurrentRound] = useState(0);
  const [toolSteps, setToolSteps] = useState([]); // 当前发言中的工具调用
  const streamRef = useRef(null);

  // 初始化加载辩手风格、辩位和后端能力
  useEffect(() => {
    getStyles().then(r => setStyles(r.styles || [])).catch(() => {});
    getPositions().then(r => setPositions(r.positions || [])).catch(() => {});
    getHealth().then(r => setWebSearch(r.webSearch || null)).catch(() => {});
  }, []);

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

  // 创建并开始辩论
  const handleStartDebate = async () => {
    if (!topic.trim()) return alert('请先输入辩题');
    if (!apiKey.trim()) return alert('请先配置 API Key');

    const id = 'debate_' + Date.now();
    setDebateId(id);
    setDebateHistory([]);
    setCurrentRound(0);
    setStreamingContent('');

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
      const res = await createDebate({
        id, topic,
        rounds: rounds.map(r => ({ ...r, timeLimit: Number(r.timeLimit) })),
        materials: materialsForDebate,
        modelConfig: getModelConfig(),
        allowWebSearch,
      });
      if (res.error) throw new Error(res.error);

      setTab('arena');
    } catch (e) {
      alert('创建辩论失败: ' + e.message);
    }
  };

  // 处理一场辩论的 SSE 事件；stopOnRoundEnd 为 true 时单轮结束即解除"进行中"
  const handleDebateEvent = (type, data, stopOnRoundEnd) => {
    if (type === 'round_start') {
      setCurrentRound(data.round);
      setStreamingContent('');
      setToolSteps([]);
    } else if (type === 'step_start') {
      // 新的一步：丢掉模型在调用工具前说的过渡语
      setStreamingContent('');
    } else if (type === 'tool_call') {
      setToolSteps(prev => [...prev, { name: data.name, args: data.args, summary: null }]);
    } else if (type === 'tool_result') {
      setToolSteps(prev => prev.map((s, i) => (i === prev.length - 1 ? { ...s, summary: data.summary } : s)));
    } else if (type === 'chunk') {
      setStreamingContent(data.full);
    } else if (type === 'round_end') {
      setDebateHistory(prev => [...prev, data]);
      setStreamingContent('');
      setToolSteps([]);
      if (stopOnRoundEnd) setDebating(false);
    } else if (type === 'done') {
      setDebating(false);
    } else if (type === 'error') {
      handleServiceError('辩论', data);
      setDebating(false);
    }
  };

  // 执行下一轮
  const handleNextRound = () => {
    if (!debateId || debating) return;
    setDebating(true);
    setStreamingContent('');
    runNextRound(debateId, (type, data) => handleDebateEvent(type, data, true));
  };

  // 自动运行剩余全部轮次（已完成的轮次保留）
  const handleRunAll = () => {
    if (!debateId || debating) return;
    setDebating(true);
    runAllRounds(debateId, (type, data) => handleDebateEvent(type, data, false));
  };

  // 滚动到最新发言
  const streamEndRef = useRef(null);
  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [debateHistory, streamingContent]);

  // ====== 判断辩论是否结束 ======
  const debateFinished = debateHistory.length >= rounds.length;
  const totalRounds = rounds.length;

  return (
    <>
      {/* 导航栏 */}
      <nav className="navbar">
        <div className="navbar-brand">辩论竞技场</div>
        <div className="navbar-tabs">
          <button className={tab === 'analysis' ? 'active' : ''} onClick={() => setTab('analysis')}>
            辩题分析
          </button>
          <button className={tab === 'config' ? 'active' : ''} onClick={() => setTab('config')}>
            赛制配置
          </button>
          <button className={tab === 'arena' ? 'active' : ''} onClick={() => setTab('arena')}>
            AI 辩论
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
      </div>

      {/* ===== 页面内容 ===== */}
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
                创建并开始辩论
              </button>
              <span style={{ fontSize: '13px', color: '#64748b' }}>
                共 {rounds.length} 轮 · 资料库 {materials.length} 条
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

      {/* ===== AI 辩论页 ===== */}
      {tab === 'arena' && (
        <div className="page-container">
          <h2 className="page-title">AI 辩论</h2>
          <p className="page-subtitle">辩题：{topic || '未设置'}</p>

          {!debateId ? (
            <div className="empty-state">
              请先在「赛制配置」中创建辩论
            </div>
          ) : (
            <div className="card">
              <div className="debate-stream" ref={streamRef}>
                {debateHistory.map((record, idx) => (
                  <div key={idx} className="speech-bubble">
                    <div className="speech-header">
                      <div className={`speech-avatar ${record.position?.startsWith('affirmative') ? 'affirmative' : 'negative'}`}>
                        {record.position?.startsWith('affirmative') ? '正' : '反'}
                      </div>
                      <div>
                        <div className="speech-speaker">{record.speaker}</div>
                        <div className="speech-style">{record.style} · 第{record.round}轮</div>
                      </div>
                    </div>
                    <ToolSteps steps={record.toolCalls} collapsed />
                    <div className="speech-content">{record.content}</div>
                    <Citations record={record} />
                  </div>
                ))}

                {debating && (streamingContent || toolSteps.length > 0) && (
                  <div className="speech-bubble">
                    <div className="speech-header">
                      <div className="speech-avatar affirmative" style={{ opacity: 0.6 }}>...</div>
                      <div>
                        <div className="speech-speaker">发言中...</div>
                        <div className="speech-style">{streamingContent ? 'AI 正在生成' : 'Agent 正在查资料'}</div>
                      </div>
                    </div>
                    <ToolSteps steps={toolSteps} />
                    {streamingContent && <div className="speech-content streaming cursor-blink">{streamingContent}</div>}
                  </div>
                )}

                {debating && !streamingContent && toolSteps.length === 0 && (
                  <div className="spinner" style={{ padding: '30px' }}>
                    <div className="spinner-dot" /><div className="spinner-dot" /><div className="spinner-dot" />
                    <span>准备第 {currentRound + 1} 轮发言...</span>
                  </div>
                )}

                {debateFinished && (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#60a5fa', fontSize: '18px', fontWeight: 600 }}>
                    辩论结束
                  </div>
                )}

                <div ref={streamEndRef} />
              </div>

              <div className="debate-controls">
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${(debateHistory.length / totalRounds) * 100}%` }} />
                </div>
                <span className="round-indicator">{debateHistory.length} / {totalRounds} 轮</span>
                {!debateFinished && (
                  <button className="btn btn-primary btn-sm" onClick={handleNextRound} disabled={debating}>
                    {debating ? '进行中...' : '下一轮'}
                  </button>
                )}
                {!debateFinished && (
                  <button className="btn btn-secondary btn-sm" onClick={handleRunAll} disabled={debating}>
                    自动运行全部
                  </button>
                )}
                {debateFinished && (
                  <button className="btn btn-secondary btn-sm"
                    onClick={() => { setDebateId(null); setDebateHistory([]); setCurrentRound(0); }}>
                    返回配置
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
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

/** 发言引用的来源；编造的编号单独提示 */
function Citations({ record }) {
  const sources = record.citations || [];
  const invalid = record.invalidCitations || [];
  if (sources.length === 0 && invalid.length === 0) return null;
  return (
    <div className="citations">
      {sources.map(s => (
        <div key={s.id} className="citation">
          <span className="cite-id">[{s.id}]</span>
          {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : <span>{s.title}</span>}
        </div>
      ))}
      {invalid.length > 0 && (
        <div className="citation invalid">⚠ 资料库中不存在的引用：{invalid.join('、')}（模型编造）</div>
      )}
    </div>
  );
}

export default App;