import { useRef, useState } from 'react';
import * as prepApi from './prepApi';
import {
  MATERIAL_TYPE_OPTIONS,
  avatarClass,
  copyText,
  formatClock,
  formatTime,
  hostOf,
  initialOf,
  materialToPlainText,
  parseTags,
  safeHttpUrl,
  sortMaterials,
  truncate,
} from './prepUtils';
import { PrepEmpty, PrepIcon, PrepInlineError, PrepSpinner } from './PrepUi';

const EMPTY_FORM = { title: '', content: '', url: '', type: '其他', tags: '', argumentId: '', needId: '', verified: false };
const CONTENT_PREVIEW = 280;

/**
 * 共享资料：新增表单、搜索/筛选、核实、点赞、评论、删除（作者或房主）、复制、关联论点/需求；
 * 轮询由 Workbench 负责（8s 静默刷新 + 手动刷新），本组件只保留表单/评论/展开等本地输入状态，轮询不会打断输入。
 */
export default function PrepMaterials({
  room,
  memberId,
  notify,
  onRoomUpdate,
  onRefresh,
  syncing,
  lastSyncedAt,
  onNavigate,
}) {
  const materials = Array.isArray(room?.materials) ? room.materials : [];
  const dossier = room?.dossier || {};
  const args = Array.isArray(dossier.arguments) ? dossier.arguments : [];
  const members = Array.isArray(room?.members) ? room.members : [];
  const myMember = members.find((m) => m.id === memberId);
  const isOwner = myMember?.role === 'owner';

  // 数据量很小（资料 ≤200、论点 ≤12），直接计算即可，避免无谓的 memo 依赖问题
  const sorted = sortMaterials(materials);
  const argMap = new Map(args.map((a) => [a.id, a]));
  const needInfoMap = new Map();
  for (const arg of args) {
    for (const need of Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : []) {
      needInfoMap.set(need.id, { need, argument: arg });
    }
  }
  const allNeeds = args.flatMap((arg) =>
    (Array.isArray(arg.evidenceNeeds) ? arg.evidenceNeeds : []).map((need) => ({
      ...need,
      argumentId: arg.id,
      argumentTitle: arg.title || '未命名论点',
    })),
  );

  /* ---------- 新增表单（本地状态；轮询更新 room 不会重置） ---------- */
  const [form, setForm] = useState(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(() => materials.length === 0);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const titleInputRef = useRef(null);

  const showForm = formOpen || materials.length === 0;
  const needOptions = form.argumentId ? allNeeds.filter((n) => n.argumentId === form.argumentId) : allNeeds;

  /* ---------- 筛选 ---------- */
  const [keyword, setKeyword] = useState('');
  const [verifyFilter, setVerifyFilter] = useState('all');
  const [argumentFilter, setArgumentFilter] = useState('all');

  const keywordLower = keyword.trim().toLowerCase();
  const filtered = sorted.filter((m) => {
    if (verifyFilter === 'verified' && !m.verified) return false;
    if (verifyFilter === 'unverified' && m.verified) return false;
    if (argumentFilter === 'none' && m.argumentId) return false;
    if (argumentFilter !== 'all' && argumentFilter !== 'none' && m.argumentId !== argumentFilter) return false;
    if (!keywordLower) return true;
    const hay = [m.title, m.content, m.authorName, m.url, m.type, ...(Array.isArray(m.tags) ? m.tags : [])]
      .join('\n')
      .toLowerCase();
    return hay.includes(keywordLower);
  });

  const filtersActive = Boolean(keyword.trim()) || verifyFilter !== 'all' || argumentFilter !== 'all';
  const resetFilters = () => {
    setKeyword('');
    setVerifyFilter('all');
    setArgumentFilter('all');
  };

  /* ---------- 卡片交互状态 ---------- */
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [openComments, setOpenComments] = useState(() => new Set());
  const [commentDrafts, setCommentDrafts] = useState({});
  const [busy, setBusy] = useState({});
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [copiedId, setCopiedId] = useState('');

  const toggleExpanded = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleComments = (id) => {
    setOpenComments((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runBusy = async (key, action) => {
    if (busy[key]) return;
    setBusy((prev) => ({ ...prev, [key]: true }));
    try {
      await action();
    } finally {
      setBusy((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  /* ---------- 新增 ---------- */
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setFormError('');
    const title = form.title.trim();
    const content = form.content.trim();
    const url = form.url.trim();
    if (!title) {
      setFormError('请填写资料标题。');
      return;
    }
    if (Array.from(title).length > 200) {
      setFormError('标题最多 200 字，请精简一下。');
      return;
    }
    if (!content) {
      setFormError('请填写资料内容或摘录。');
      return;
    }
    if (Array.from(content).length > 8000) {
      setFormError('资料内容最多 8000 字，请截取最关键的数据或段落。');
      return;
    }
    if (url && !/^https?:\/\//i.test(url)) {
      setFormError('来源链接需以 http:// 或 https:// 开头。');
      return;
    }
    if (url.length > 500) {
      setFormError('来源链接最多 500 个字符。');
      return;
    }
    const tags = parseTags(form.tags);
    if (tags.length > 8) {
      setFormError('标签最多 8 个，请合并或删减。');
      return;
    }
    const longTag = tags.find((t) => Array.from(t).length > 20);
    if (longTag) {
      setFormError(`标签「${truncate(longTag, 12)}」超过 20 字，请精简。`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await prepApi.addMaterial(room.id, memberId, {
        title,
        content,
        url: url || null,
        type: form.type || '其他',
        tags,
        verified: Boolean(form.verified),
        argumentId: form.argumentId || null,
        needId: form.needId || null,
      });
      if (res?.room) onRoomUpdate(res.room);
      const savedTitle = res?.material?.title || title;
      if (res?.duplicate) {
        notify('warn', `该来源链接已存在：已关联到已有资料「${truncate(savedTitle, 30)}」，未重复创建。`);
      } else {
        notify('success', `已添加资料「${truncate(savedTitle, 30)}」，队友会实时看到。`);
      }
      setForm(EMPTY_FORM);
      setFormError('');
      setFormOpen(false);
      setKeyword('');
      setVerifyFilter('all');
      setArgumentFilter('all');
      if (res?.material?.id) {
        const id = res.material.id;
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }
    } catch (err) {
      setFormError(err?.message || '添加资料失败，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const focusForm = () => {
    setFormOpen(true);
    setTimeout(() => {
      titleInputRef.current?.focus();
      document.querySelector('[data-prep-anchor="material-form"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  /* ---------- 核实 / 点赞 / 删除 / 评论 / 复制 ---------- */
  const handleVerify = (m) =>
    runBusy(`verify:${m.id}`, async () => {
      try {
        const res = await prepApi.updateMaterial(room.id, m.id, memberId, { verified: !m.verified });
        if (res?.room) onRoomUpdate(res.room);
        notify('success', m.verified ? `已取消「${truncate(m.title, 20)}」的核实标记。` : `已标记「${truncate(m.title, 20)}」为已核实。`);
      } catch (err) {
        notify('error', `更新核实状态失败：${err?.message || '请稍后重试。'}`);
      }
    });

  const handleLike = (m) =>
    runBusy(`like:${m.id}`, async () => {
      try {
        const res = await prepApi.toggleMaterialLike(room.id, m.id, memberId);
        if (res?.room) onRoomUpdate(res.room);
      } catch (err) {
        notify('error', `点赞失败：${err?.message || '请稍后重试。'}`);
      }
    });

  const handleDelete = (m) =>
    runBusy(`delete:${m.id}`, async () => {
      try {
        const res = await prepApi.deleteMaterial(room.id, m.id, memberId);
        if (res?.room) onRoomUpdate(res.room);
        setConfirmDeleteId('');
        notify('success', `已删除资料「${truncate(m.title, 20)}」。`);
      } catch (err) {
        setConfirmDeleteId('');
        notify('error', `删除失败：${err?.message || '只有资料作者或房主可以删除。'}`);
      }
    });

  const handleComment = (m) =>
    runBusy(`comment:${m.id}`, async () => {
      const text = (commentDrafts[m.id] || '').trim();
      if (!text) {
        notify('warn', '评论内容不能为空。');
        return;
      }
      if (Array.from(text).length > 300) {
        notify('warn', '评论最多 300 字，请精简。');
        return;
      }
      try {
        const res = await prepApi.addMaterialComment(room.id, m.id, memberId, text);
        if (res?.room) onRoomUpdate(res.room);
        setCommentDrafts((prev) => ({ ...prev, [m.id]: '' }));
      } catch (err) {
        notify('error', `发表评论失败：${err?.message || '请稍后重试。'}`);
      }
    });

  const handleCopy = async (m) => {
    const ok = await copyText(materialToPlainText(m));
    if (ok) {
      setCopiedId(m.id);
      notify('success', '资料内容已复制（含标题、正文与来源）。');
      setTimeout(() => setCopiedId(''), 1600);
    } else {
      notify('error', '复制失败，请手动选择文本复制。');
    }
  };

  return (
    <div className="prep-materials">
      <div className="prep-tab-head">
        <div className="prep-tab-head-main">
          <h2 className="prep-tab-title">
            <PrepIcon name="folder" size={20} /> 共享资料
          </h2>
          <p className="prep-tab-desc">
            同一房间成员实时共享：把数据、案例、政策与报道摘录集中在这里，关联论点与证据需求，作为提纲生成、检索与开赛资料库的共同来源。
          </p>
        </div>
        <div className="prep-tab-actions">
          <button type="button" className="prep-btn prep-btn-ghost" onClick={onRefresh} disabled={syncing}>
            <PrepIcon name="refresh" size={14} className={syncing ? 'prep-spin' : ''} /> {syncing ? '同步中…' : '刷新'}
          </button>
          {showForm && materials.length > 0 && (
            <button type="button" className="prep-btn prep-btn-secondary" onClick={focusForm}>
              <PrepIcon name="plus" size={14} /> 新增资料
            </button>
          )}
        </div>
      </div>

      {/* 新增资料表单 */}
      <section className="prep-card prep-material-form-card" data-prep-anchor="material-form">
        <div className="prep-form-card-head">
          <div className="prep-card-head-main">
            <div className="prep-card-head-icon prep-tone-teal">
              <PrepIcon name="plus" size={18} />
            </div>
            <div>
              <h3 className="prep-card-title">新增共享资料</h3>
              <p className="prep-card-sub">可直接粘贴原文摘录；建议保留口径、时间与样本说明，方便队友核实和引用。</p>
            </div>
          </div>
          {materials.length > 0 && (
            <button
              type="button"
              className={`prep-btn prep-btn-sm ${showForm ? 'prep-btn-ghost' : 'prep-btn-secondary'}`}
              onClick={() => setFormOpen((v) => !v)}
              aria-expanded={showForm}
            >
              <PrepIcon name={showForm ? 'chevron-down' : 'plus'} size={14} /> {showForm ? '收起表单' : '新增资料'}
            </button>
          )}
        </div>

        {showForm && (
          <form className="prep-material-form" onSubmit={handleSubmit} noValidate>
            <div className="prep-form-grid">
              <div className="prep-field prep-field-full">
                <label className="prep-label" htmlFor="prep-mat-title">
                  资料标题 <span className="prep-required">*</span>
                  <span className="prep-label-hint">{Array.from(form.title).length}/200</span>
                </label>
                <input
                  id="prep-mat-title"
                  ref={titleInputRef}
                  className="prep-input"
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="例如：2025 年中国老龄化人口占比与增速（国家统计局）"
                  maxLength={200}
                  disabled={submitting}
                />
              </div>

              <div className="prep-field prep-field-full">
                <label className="prep-label" htmlFor="prep-mat-content">
                  内容 / 摘录 <span className="prep-required">*</span>
                  <span className="prep-label-hint">{Array.from(form.content).length}/8000</span>
                </label>
                <textarea
                  id="prep-mat-content"
                  className="prep-textarea"
                  rows={5}
                  value={form.content}
                  onChange={(e) => setForm((prev) => ({ ...prev, content: e.target.value }))}
                  placeholder="粘贴数据、原文摘录或案例要点，并注明统计口径、时间范围与样本来源，避免断章取义。"
                  maxLength={8000}
                  disabled={submitting}
                />
              </div>

              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-mat-url">
                  来源链接
                  <span className="prep-label-hint">选填，http(s) 开头</span>
                </label>
                <input
                  id="prep-mat-url"
                  className="prep-input"
                  value={form.url}
                  onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
                  placeholder="https://…"
                  maxLength={500}
                  disabled={submitting}
                />
              </div>

              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-mat-type">
                  资料类型
                </label>
                <select
                  id="prep-mat-type"
                  className="prep-select"
                  value={form.type}
                  onChange={(e) => setForm((prev) => ({ ...prev, type: e.target.value }))}
                  disabled={submitting}
                >
                  {MATERIAL_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="prep-field prep-field-full">
                <label className="prep-label" htmlFor="prep-mat-tags">
                  标签
                  <span className="prep-label-hint">多个标签用逗号分隔，最多 8 个、每个 ≤20 字</span>
                </label>
                <input
                  id="prep-mat-tags"
                  className="prep-input"
                  value={form.tags}
                  onChange={(e) => setForm((prev) => ({ ...prev, tags: e.target.value }))}
                  placeholder="例如：老龄化, 医保, 2025"
                  disabled={submitting}
                />
              </div>

              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-mat-arg">
                  关联论点
                  <span className="prep-label-hint">选填</span>
                </label>
                <select
                  id="prep-mat-arg"
                  className="prep-select"
                  value={form.argumentId}
                  onChange={(e) => setForm((prev) => ({ ...prev, argumentId: e.target.value, needId: '' }))}
                  disabled={submitting || args.length === 0}
                >
                  <option value="">{args.length === 0 ? '生成论点提纲后可关联' : '不关联论点'}</option>
                  {args.map((arg, i) => (
                    <option key={arg.id || `arg-${i}`} value={arg.id}>
                      论点 {i + 1} · {truncate(arg.title || '未命名论点', 24)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-mat-need">
                  关联证据需求
                  <span className="prep-label-hint">选填，用于统计覆盖率</span>
                </label>
                <select
                  id="prep-mat-need"
                  className="prep-select"
                  value={form.needId}
                  onChange={(e) => {
                    const value = e.target.value;
                    const need = allNeeds.find((n) => n.id === value);
                    setForm((prev) => ({
                      ...prev,
                      needId: value,
                      argumentId: prev.argumentId || need?.argumentId || '',
                    }));
                  }}
                  disabled={submitting || needOptions.length === 0}
                >
                  <option value="">{needOptions.length === 0 ? '暂无可关联的证据需求' : '不关联证据需求'}</option>
                  {needOptions.map((need, i) => (
                    <option key={need.id || `need-${i}`} value={need.id}>
                      {form.argumentId ? truncate(need.description || '未命名需求', 36) : `${truncate(need.argumentTitle, 10)} · ${truncate(need.description || '未命名需求', 28)}`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="prep-field prep-field-full">
                <label className="prep-check">
                  <input
                    type="checkbox"
                    checked={form.verified}
                    onChange={(e) => setForm((prev) => ({ ...prev, verified: e.target.checked }))}
                    disabled={submitting}
                  />
                  <span>已核实：我找到了原始来源并核对过口径（未勾选则显示“待核实”）</span>
                </label>
                {args.length === 0 && (
                  <p className="prep-form-note">
                    提示：生成论点提纲后，可把资料关联到论点与证据需求；关联后的资料会用于验证中的“证据需求覆盖”与“备赛资料引用占比”。
                  </p>
                )}
              </div>
            </div>

            <PrepInlineError text={formError} onClose={() => setFormError('')} />

            <div className="prep-form-actions prep-form-actions-row">
              <button type="submit" className="prep-btn prep-btn-primary" disabled={submitting}>
                {submitting ? (
                  <>
                    <PrepSpinner size={14} /> 添加中…
                  </>
                ) : (
                  <>
                    <PrepIcon name="plus" size={15} /> 添加资料
                  </>
                )}
              </button>
              <button
                type="button"
                className="prep-btn prep-btn-ghost"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setFormError('');
                }}
                disabled={submitting}
              >
                清空表单
              </button>
              <span className="prep-form-note prep-form-note-inline">
                同一来源链接不会重复创建：若已存在，会自动关联到已有资料。
              </span>
            </div>
          </form>
        )}
      </section>

      {/* 同步状态 + 筛选 */}
      <div className="prep-mat-toolbar">
        <div className="prep-mat-sync">
          <span className="prep-sync-dot" aria-hidden="true" />
          <span>同一房间成员实时共享 · 每 8 秒自动同步</span>
          <span className="prep-mat-sync-time">
            <PrepIcon name="clock" size={12} /> {lastSyncedAt ? `最近同步 ${formatClock(lastSyncedAt)}` : '等待同步'}
          </span>
        </div>
        <span className="prep-mat-count">
          共 {materials.length} 条{filtered.length !== materials.length ? ` · 当前显示 ${filtered.length} 条` : ''}
        </span>
      </div>

      <div className="prep-mat-filters">
        <div className="prep-filter-search">
          <PrepIcon name="search" size={15} />
          <input
            className="prep-input prep-filter-input"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索标题、内容、作者、标签或链接…"
            aria-label="搜索共享资料"
          />
          {keyword && (
            <button type="button" className="prep-filter-clear" onClick={() => setKeyword('')} aria-label="清空搜索" title="清空搜索">
              <PrepIcon name="close" size={12} />
            </button>
          )}
        </div>
        <select
          className="prep-select prep-filter-select"
          value={verifyFilter}
          onChange={(e) => setVerifyFilter(e.target.value)}
          aria-label="按核实状态筛选"
        >
          <option value="all">全部状态</option>
          <option value="verified">已核实</option>
          <option value="unverified">待核实</option>
        </select>
        <select
          className="prep-select prep-filter-select prep-filter-select-wide"
          value={argumentFilter}
          onChange={(e) => setArgumentFilter(e.target.value)}
          aria-label="按关联论点筛选"
        >
          <option value="all">全部论点</option>
          {args.map((arg, i) => (
            <option key={arg.id || `arg-${i}`} value={arg.id}>
              {truncate(arg.title || '未命名论点', 16)}
            </option>
          ))}
          <option value="none">未关联论点</option>
        </select>
        {filtersActive && (
          <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={resetFilters}>
            <PrepIcon name="close" size={12} /> 清除筛选
          </button>
        )}
      </div>

      {/* 列表 */}
      {materials.length === 0 ? (
        <div className="prep-card">
          <PrepEmpty
            icon="folder"
            title="还没有共享资料"
            desc="先在上方表单添加第一条资料；也可以去「证据检索」一键检索，结果会自动进入这里。资料越扎实，提纲生成与实战验证越有依据。"
          >
            <button type="button" className="prep-btn prep-btn-secondary" onClick={() => onNavigate('evidence')}>
              <PrepIcon name="search" size={14} /> 去证据检索
            </button>
          </PrepEmpty>
        </div>
      ) : filtered.length === 0 ? (
        <div className="prep-card">
          <PrepEmpty icon="search" title="没有符合条件的资料" desc="换一个关键词，或清除筛选条件查看全部共享资料。">
            <button type="button" className="prep-btn prep-btn-secondary" onClick={resetFilters}>
              <PrepIcon name="close" size={14} /> 清除筛选
            </button>
          </PrepEmpty>
        </div>
      ) : (
        <div className="prep-mat-list">
          {filtered.map((m) => {
            const tags = Array.isArray(m.tags) ? m.tags : [];
            const likes = Array.isArray(m.likes) ? m.likes : [];
            const comments = Array.isArray(m.comments) ? m.comments : [];
            const liked = likes.includes(memberId);
            const contentStr = String(m.content || '');
            const isLong = contentStr.length > CONTENT_PREVIEW;
            const expanded = expandedIds.has(m.id);
            const commentsOpen = openComments.has(m.id);
            const canDelete = m.authorId === memberId || isOwner;
            const safeUrl = safeHttpUrl(m.url);
            const assocArg = m.argumentId ? argMap.get(m.argumentId) : null;
            const assocNeed = m.needId ? needInfoMap.get(m.needId) : null;
            const verifyBusy = Boolean(busy[`verify:${m.id}`]);
            const likeBusy = Boolean(busy[`like:${m.id}`]);
            const commentBusy = Boolean(busy[`comment:${m.id}`]);
            const deleteBusy = Boolean(busy[`delete:${m.id}`]);
            return (
              <article key={m.id} className={`prep-mat-card ${m.verified ? 'is-verified' : ''}`}>
                <div className="prep-mat-head">
                  <div className="prep-mat-chips">
                    <span className="prep-chip prep-chip-sm prep-chip-type">{m.type || '其他'}</span>
                    {m.verified ? (
                      <span className="prep-chip prep-chip-sm prep-chip-green">
                        <PrepIcon name="shield" size={11} /> 已核实
                      </span>
                    ) : (
                      <span className="prep-chip prep-chip-sm prep-chip-amber">待核实</span>
                    )}
                    {m.pinned && <span className="prep-chip prep-chip-sm prep-chip-violet">置顶</span>}
                    {m.source === 'search' && <span className="prep-chip prep-chip-sm">检索入库</span>}
                  </div>
                  <h3 className="prep-mat-title">{m.title || '未命名资料'}</h3>
                </div>

                <div className="prep-mat-content">
                  <p>
                    {isLong && !expanded ? `${contentStr.slice(0, CONTENT_PREVIEW)}…` : contentStr}
                  </p>
                  {isLong && (
                    <button type="button" className="prep-link-btn" onClick={() => toggleExpanded(m.id)} aria-expanded={expanded}>
                      {expanded ? '收起全文' : `展开全文（共 ${contentStr.length} 字）`}
                    </button>
                  )}
                </div>

                {tags.length > 0 && (
                  <div className="prep-chip-row prep-mat-tags">
                    {tags.map((tag, i) => (
                      <span key={`${tag}-${i}`} className="prep-tag">
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                <div className="prep-mat-assoc">
                  {assocArg && (
                    <span className="prep-assoc-item">
                      <PrepIcon name="layers" size={12} /> 论点：{assocArg.title || '未命名论点'}
                    </span>
                  )}
                  {assocNeed && (
                    <span className="prep-assoc-item">
                      <PrepIcon name="search" size={12} /> 需求：{truncate(assocNeed.need.description || '未命名需求', 42)}
                    </span>
                  )}
                  {!assocArg && !assocNeed && <span className="prep-assoc-item prep-assoc-none">未关联论点 / 证据需求</span>}
                </div>

                <div className="prep-mat-meta">
                  <span className="prep-mat-author">
                    <span className={`prep-avatar prep-avatar-xs ${avatarClass(m.authorId || m.authorName)}`}>
                      {initialOf(m.authorName)}
                    </span>
                    {m.authorName || '未知成员'}
                    {m.authorId === memberId ? '（我）' : ''}
                  </span>
                  <span className="prep-mat-time">
                    <PrepIcon name="clock" size={12} /> {formatTime(m.createdAt) || '时间未知'}
                  </span>
                  {safeUrl ? (
                    <a className="prep-mat-source" href={safeUrl} target="_blank" rel="noreferrer" title={m.url}>
                      <PrepIcon name="link" size={12} /> {hostOf(m.url) || '查看来源'}
                      <PrepIcon name="external" size={11} />
                    </a>
                  ) : (
                    <span className="prep-mat-source prep-mat-source-none">无来源链接</span>
                  )}
                </div>

                <div className="prep-mat-actions">
                  <button
                    type="button"
                    className={`prep-action-btn ${m.verified ? 'is-on' : ''}`}
                    onClick={() => handleVerify(m)}
                    disabled={verifyBusy}
                    title={m.verified ? '取消核实标记' : '标记为已核实'}
                  >
                    {verifyBusy ? <PrepSpinner size={13} /> : <PrepIcon name={m.verified ? 'check-circle' : 'shield'} size={14} />}
                    {m.verified ? '取消核实' : '标记已核实'}
                  </button>
                  <button
                    type="button"
                    className={`prep-action-btn ${liked ? 'is-liked' : ''}`}
                    onClick={() => handleLike(m)}
                    disabled={likeBusy}
                    aria-pressed={liked}
                    title={liked ? '取消点赞' : '点赞'}
                  >
                    {likeBusy ? <PrepSpinner size={13} /> : <PrepIcon name="heart" size={14} />}
                    {liked ? '已赞' : '点赞'} <span className="prep-action-count">{likes.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`prep-action-btn ${commentsOpen ? 'is-on' : ''}`}
                    onClick={() => toggleComments(m.id)}
                    aria-expanded={commentsOpen}
                    title="展开 / 收起评论"
                  >
                    <PrepIcon name="message" size={14} /> 评论 <span className="prep-action-count">{comments.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`prep-action-btn ${copiedId === m.id ? 'is-on' : ''}`}
                    onClick={() => handleCopy(m)}
                    title="复制资料纯文本（含来源）"
                  >
                    <PrepIcon name={copiedId === m.id ? 'check' : 'copy'} size={14} /> {copiedId === m.id ? '已复制' : '复制'}
                  </button>
                  {canDelete && confirmDeleteId !== m.id && (
                    <button type="button" className="prep-action-btn prep-action-danger" onClick={() => setConfirmDeleteId(m.id)} title="删除这条资料">
                      <PrepIcon name="trash" size={14} /> 删除
                    </button>
                  )}
                  {canDelete && confirmDeleteId === m.id && (
                    <span className="prep-delete-confirm">
                      <span>确认删除该资料？</span>
                      <button type="button" className="prep-btn prep-btn-danger prep-btn-xs" onClick={() => handleDelete(m)} disabled={deleteBusy}>
                        {deleteBusy ? (
                          <>
                            <PrepSpinner size={12} /> 删除中…
                          </>
                        ) : (
                          '确认删除'
                        )}
                      </button>
                      <button type="button" className="prep-btn prep-btn-ghost prep-btn-xs" onClick={() => setConfirmDeleteId('')} disabled={deleteBusy}>
                        取消
                      </button>
                    </span>
                  )}
                </div>

                {commentsOpen && (
                  <div className="prep-comments">
                    {comments.length === 0 ? (
                      <p className="prep-comments-empty">还没有评论。来说说这条资料怎么用、可信度如何，或补充核实情况。</p>
                    ) : (
                      <ul className="prep-comment-list">
                        {comments.map((c) => (
                          <li key={c.id} className="prep-comment">
                            <span className={`prep-avatar prep-avatar-xs ${avatarClass(c.authorId || c.authorName)}`}>
                              {initialOf(c.authorName)}
                            </span>
                            <div className="prep-comment-main">
                              <div className="prep-comment-head">
                                <span className="prep-comment-author">
                                  {c.authorName || '成员'}
                                  {c.authorId === memberId ? '（我）' : ''}
                                </span>
                                <span className="prep-comment-time">{formatTime(c.at)}</span>
                              </div>
                              <p className="prep-comment-text">{c.text}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      className="prep-comment-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleComment(m);
                      }}
                    >
                      <input
                        className="prep-input prep-comment-input"
                        value={commentDrafts[m.id] || ''}
                        onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))}
                        placeholder="补充说明、使用建议或核实情况…（最多 300 字）"
                        maxLength={300}
                        disabled={commentBusy}
                        aria-label={`评论 ${m.title || '资料'}`}
                      />
                      <button
                        type="submit"
                        className="prep-btn prep-btn-secondary prep-btn-sm"
                        disabled={commentBusy || !(commentDrafts[m.id] || '').trim()}
                      >
                        {commentBusy ? (
                          <>
                            <PrepSpinner size={13} /> 发送中…
                          </>
                        ) : (
                          <>
                            <PrepIcon name="send" size={13} /> 发送
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
