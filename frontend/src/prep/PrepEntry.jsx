import { useCallback, useEffect, useRef, useState } from 'react';
import * as prepApi from './prepApi';
import {
  DEBATE_TYPE_OPTIONS,
  FORMAT_OPTIONS,
  SIDE_OPTIONS,
  avatarClass,
  formatTime,
  initialOf,
  sideLabel,
  sideShort,
} from './prepUtils';
import { PrepIcon, PrepInlineError, PrepSpinner } from './PrepUi';

/**
 * 房间入口：无当前房间（或从房间面板点“创建新房间”）时展示。
 * 负责创建房间、邀请码加入、我的房间列表；成功后通过 onEnterRoom(room) 交给 Workbench。
 */
export default function PrepEntry({
  memberId,
  memberName,
  onMemberNameChange,
  onEnterRoom,
  notify,
  initialMode = 'create',
  initialCode = '',
  onBack = null,
  currentRoomId = '',
}) {
  /* ---------- 身份昵称 ---------- */
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(memberName);
  const [nameError, setNameError] = useState('');

  const beginEditName = () => {
    setNameDraft(memberName);
    setNameError('');
    setEditingName(true);
  };
  const saveName = () => {
    const name = nameDraft.trim();
    if (!name) {
      setNameError('昵称不能为空。');
      return;
    }
    if (Array.from(name).length > 20) {
      setNameError('昵称最多 20 个字。');
      return;
    }
    onMemberNameChange(name);
    setEditingName(false);
    setNameError('');
    notify('success', `昵称已更新为「${name}」。`);
  };

  /* ---------- 创建房间 ---------- */
  const [teamName, setTeamName] = useState('');
  const [topic, setTopic] = useState('');
  const [side, setSide] = useState('affirmative');
  const [format, setFormat] = useState('华辩');
  const [debateType, setDebateType] = useState('auto');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const handleCreate = async (event) => {
    event.preventDefault();
    if (creating) return;
    setCreateError('');
    const topicTrim = topic.trim();
    if (!topicTrim) {
      setCreateError('请先填写辩题（1–200 字）。');
      return;
    }
    if (Array.from(topicTrim).length > 200) {
      setCreateError('辩题最多 200 字，请精简一下。');
      return;
    }
    if (Array.from(teamName.trim()).length > 40) {
      setCreateError('队伍/房间名最多 40 字。');
      return;
    }
    setCreating(true);
    try {
      const res = await prepApi.createPrepRoom({
        name: teamName.trim() || undefined,
        topic: topicTrim,
        side,
        format,
        debateType,
        memberId,
        memberName,
      });
      if (!res || !res.room) throw new Error('后端未返回房间信息，请重试。');
      onEnterRoom(res.room, { source: 'create' });
    } catch (err) {
      setCreateError(err.message || '创建房间失败，请稍后重试。');
    } finally {
      setCreating(false);
    }
  };

  /* ---------- 邀请码加入 ---------- */
  const [joinCode, setJoinCode] = useState(String(initialCode || '').toUpperCase().slice(0, 6));
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const joinInputRef = useRef(null);

  useEffect(() => {
    if (initialMode === 'join' || initialCode) joinInputRef.current?.focus();
  }, [initialMode, initialCode]);

  const handleJoin = async (event) => {
    event.preventDefault();
    if (joining) return;
    setJoinError('');
    const code = joinCode.trim().toUpperCase();
    if (code.length !== 6) {
      setJoinError('请输入 6 位邀请码（大写字母与数字）。');
      return;
    }
    setJoining(true);
    try {
      const res = await prepApi.joinPrepRoom({ code, memberId, memberName });
      if (!res || !res.room) throw new Error('后端未返回房间信息，请重试。');
      onEnterRoom(res.room, { source: 'join' });
    } catch (err) {
      setJoinError(err.message || '加入房间失败，请检查邀请码是否正确。');
    } finally {
      setJoining(false);
    }
  };

  /* ---------- 我的房间 ---------- */
  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState('');
  const [openingId, setOpeningId] = useState('');

  const loadRooms = useCallback(async () => {
    setRoomsLoading(true);
    setRoomsError('');
    try {
      const res = await prepApi.listMyPrepRooms(memberId);
      setRooms(Array.isArray(res?.rooms) ? res.rooms : []);
    } catch (err) {
      setRoomsError(err.message || '加载我的房间失败。');
    } finally {
      setRoomsLoading(false);
    }
  }, [memberId]);

  // 首次挂载拉取“我的房间”：状态更新放在 Promise 回调中，避免 effect 内同步 setState
  useEffect(() => {
    let cancelled = false;
    prepApi
      .listMyPrepRooms(memberId)
      .then((res) => {
        if (!cancelled) setRooms(Array.isArray(res?.rooms) ? res.rooms : []);
      })
      .catch((err) => {
        if (!cancelled) setRoomsError(err.message || '加载我的房间失败。');
      })
      .finally(() => {
        if (!cancelled) setRoomsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [memberId]);

  const handleOpenRoom = async (summary) => {
    if (openingId) return;
    setRoomsError('');
    setOpeningId(summary.id);
    try {
      const res = await prepApi.getPrepRoom(summary.id);
      if (!res || !res.room) throw new Error('未获取到房间信息，请重试。');
      onEnterRoom(res.room, { source: 'switch' });
    } catch (err) {
      if (err.status === 404) {
        setRooms((prev) => prev.filter((r) => r.id !== summary.id));
        setRoomsError('该房间已不存在，已从列表移除。');
      } else {
        setRoomsError(err.message || '进入房间失败，请稍后重试。');
      }
    } finally {
      setOpeningId('');
    }
  };

  return (
    <div className="prep-entry">
      <div className="prep-entry-hero">
        {onBack && (
          <button type="button" className="prep-back-btn" onClick={onBack}>
            <PrepIcon name="arrow-right" size={14} className="prep-flip-x" />
            返回当前房间
          </button>
        )}
        <div className="prep-hero-kicker">
          <span className="prep-brand-mark">
            <PrepIcon name="compass" size={18} />
          </span>
          PREP WORKBENCH · 备赛工作台
        </div>
        <h1 className="prep-hero-title">
          把准备做扎实，<span>再上场。</span>
        </h1>
        <p className="prep-hero-desc">
          从辩题拆解、论点提纲、证据检索到共享资料与实战验证，和队友在同一个房间里完成一场辩论的全部备赛。
        </p>
        <div className="prep-hero-flow" aria-label="备赛流程">
          <span>01 立框架</span>
          <PrepIcon name="arrow-right" size={13} />
          <span>02 找证据</span>
          <PrepIcon name="arrow-right" size={13} />
          <span>03 共享资料</span>
          <PrepIcon name="arrow-right" size={13} />
          <span>04 上场验证</span>
        </div>
      </div>

      {/* 我的身份（创建 / 加入共用） */}
      <div className="prep-card prep-identity">
        <div className={`prep-avatar prep-avatar-lg ${avatarClass(memberId)}`}>{initialOf(memberName)}</div>
        <div className="prep-identity-main">
          <div className="prep-identity-label">我的身份（显示在成员列表、资料作者与评论中）</div>
          {editingName ? (
            <div className="prep-identity-edit">
              <input
                className="prep-input prep-identity-input"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    saveName();
                  }
                  if (e.key === 'Escape') {
                    setEditingName(false);
                    setNameError('');
                  }
                }}
                placeholder="输入昵称（最多 20 字）"
                maxLength={20}
                autoFocus
                aria-label="我的昵称"
              />
              <button type="button" className="prep-btn prep-btn-primary prep-btn-sm" onClick={saveName}>
                保存
              </button>
              <button
                type="button"
                className="prep-btn prep-btn-ghost prep-btn-sm"
                onClick={() => {
                  setEditingName(false);
                  setNameError('');
                }}
              >
                取消
              </button>
            </div>
          ) : (
            <div className="prep-identity-name-row">
              <span className="prep-identity-name">{memberName}</span>
              <button type="button" className="prep-btn prep-btn-ghost prep-btn-xs" onClick={beginEditName}>
                <PrepIcon name="edit" size={12} />
                修改昵称
              </button>
            </div>
          )}
          <PrepInlineError text={nameError} onClose={() => setNameError('')} />
          {!editingName && <div className="prep-identity-note">同一浏览器会自动记住你的身份；无需注册登录，分享邀请码即可协作。</div>}
        </div>
      </div>

      <div className="prep-entry-grid">
        {/* 创建房间 */}
        <section className="prep-card prep-entry-card">
          <div className="prep-card-head">
            <div className="prep-card-head-icon prep-tone-teal">
              <PrepIcon name="plus" size={18} />
            </div>
            <div>
              <h2 className="prep-card-title">创建备赛房间</h2>
              <p className="prep-card-sub">建一个房间，把队友拉进来一起拆题、找资料、做验证。</p>
            </div>
          </div>

          <form className="prep-form" onSubmit={handleCreate} noValidate>
            <div className="prep-field">
              <label className="prep-label" htmlFor="prep-create-topic">
                辩题 <span className="prep-required">*</span>
                <span className="prep-label-hint">{Array.from(topic).length}/200</span>
              </label>
              <input
                id="prep-create-topic"
                className="prep-input"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="例如：人工智能的发展对人类利大于弊"
                maxLength={200}
                disabled={creating}
              />
            </div>

            <div className="prep-field">
              <label className="prep-label" htmlFor="prep-create-name">
                队伍 / 房间名
                <span className="prep-label-hint">选填，留空自动命名</span>
              </label>
              <input
                id="prep-create-name"
                className="prep-input"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="例如：新国辩 · 正方才思队"
                maxLength={40}
                disabled={creating}
              />
            </div>

            <div className="prep-field">
              <span className="prep-label">持方</span>
              <div className="prep-seg" role="group" aria-label="持方">
                {SIDE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`prep-seg-btn ${side === opt.value ? 'is-active' : ''} prep-seg-${opt.value}`}
                    aria-pressed={side === opt.value}
                    onClick={() => setSide(opt.value)}
                    disabled={creating}
                  >
                    {opt.value === 'both' ? '双持方' : `${opt.label}（${opt.short}）`}
                  </button>
                ))}
              </div>
            </div>

            <div className="prep-form-row">
              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-create-format">
                  赛制
                </label>
                <select id="prep-create-format" className="prep-select" value={format} onChange={(e) => setFormat(e.target.value)} disabled={creating}>
                  {FORMAT_OPTIONS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-create-type">
                  辩题类型
                </label>
                <select
                  id="prep-create-type"
                  className="prep-select"
                  value={debateType}
                  onChange={(e) => setDebateType(e.target.value)}
                  disabled={creating}
                >
                  {DEBATE_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <PrepInlineError text={createError} onClose={() => setCreateError('')} />

            <div className="prep-form-actions">
              <button type="submit" className="prep-btn prep-btn-primary prep-btn-block" disabled={creating}>
                {creating ? (
                  <>
                    <PrepSpinner size={14} /> 正在创建房间…
                  </>
                ) : (
                  <>
                    <PrepIcon name="sparkles" size={15} /> 创建备赛房间
                  </>
                )}
              </button>
              <p className="prep-form-note">创建后你将成为房主；持方、赛制、辩题类型之后可在房间内与队友一起调整策略。</p>
            </div>
          </form>
        </section>

        <div className="prep-entry-side">
          {/* 加入房间 */}
          <section className="prep-card prep-entry-card">
            <div className="prep-card-head">
              <div className="prep-card-head-icon prep-tone-blue">
                <PrepIcon name="users" size={18} />
              </div>
              <div>
                <h2 className="prep-card-title">用邀请码加入</h2>
                <p className="prep-card-sub">队友创建房间后，会把 6 位邀请码发给你。</p>
              </div>
            </div>
            <form className="prep-form" onSubmit={handleJoin} noValidate>
              <div className="prep-field">
                <label className="prep-label" htmlFor="prep-join-code">
                  邀请码
                </label>
                <input
                  id="prep-join-code"
                  ref={joinInputRef}
                  className="prep-input prep-input-code"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                  placeholder="例如 ABC123"
                  maxLength={6}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  disabled={joining}
                />
              </div>
              <PrepInlineError text={joinError} onClose={() => setJoinError('')} />
              <div className="prep-form-actions">
                <button type="submit" className="prep-btn prep-btn-secondary prep-btn-block" disabled={joining || joinCode.length !== 6}>
                  {joining ? (
                    <>
                      <PrepSpinner size={14} /> 正在加入…
                    </>
                  ) : (
                    <>
                      <PrepIcon name="arrow-right" size={15} /> 加入房间
                    </>
                  )}
                </button>
                <p className="prep-form-note">
                  将以「{memberName}」的身份加入；同一成员重复加入同一房间会更新昵称。
                </p>
              </div>
            </form>
          </section>

          {/* 我的房间 */}
          <section className="prep-card prep-entry-card">
            <div className="prep-card-head prep-card-head-between">
              <div className="prep-card-head-main">
                <div className="prep-card-head-icon prep-tone-violet">
                  <PrepIcon name="history" size={18} />
                </div>
                <div>
                  <h2 className="prep-card-title">我的备赛房间</h2>
                  <p className="prep-card-sub">这个浏览器里加入过的房间，可随时回来继续。</p>
                </div>
              </div>
              <button
                type="button"
                className="prep-icon-btn"
                onClick={loadRooms}
                disabled={roomsLoading}
                aria-label="刷新我的房间列表"
                title="刷新列表"
              >
                <PrepIcon name="refresh" size={16} className={roomsLoading ? 'prep-spin' : ''} />
              </button>
            </div>

            {roomsLoading && rooms.length === 0 && (
              <div className="prep-inline-loading">
                <PrepSpinner size={15} /> 正在加载我的房间…
              </div>
            )}
            {roomsError && <PrepInlineError text={roomsError} onClose={() => setRoomsError('')} />}
            {!roomsLoading && !roomsError && rooms.length === 0 && (
              <div className="prep-room-empty">
                <PrepIcon name="folder" size={20} />
                <div>
                  <div className="prep-room-empty-title">还没有备赛房间</div>
                  <div className="prep-room-empty-desc">在左侧创建第一个房间，或用队友的邀请码加入。</div>
                </div>
              </div>
            )}
            {rooms.length > 0 && (
              <ul className="prep-room-list">
                {rooms.map((r) => {
                  const isCurrent = currentRoomId && r.id === currentRoomId;
                  const opening = openingId === r.id;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        className={`prep-room-item ${isCurrent ? 'is-current' : ''}`}
                        onClick={() => handleOpenRoom(r)}
                        disabled={Boolean(openingId)}
                      >
                        <span className="prep-room-item-main">
                          <span className="prep-room-item-top">
                            <span className="prep-room-item-name">{r.name || '备赛房间'}</span>
                            <span className={`prep-chip prep-chip-sm prep-chip-side-${r.side || 'both'}`}>
                              {sideShort(r.side)} · {sideLabel(r.side)}
                            </span>
                            {isCurrent && <span className="prep-chip prep-chip-sm prep-chip-teal">当前</span>}
                          </span>
                          <span className="prep-room-item-topic">{r.topic}</span>
                          <span className="prep-room-item-meta">
                            <span>邀请码 {r.code || '—'}</span>
                            <span>{r.memberCount ?? 0} 名成员</span>
                            <span>{r.materialCount ?? 0} 条资料</span>
                            {r.updatedAt && <span>更新于 {formatTime(r.updatedAt)}</span>}
                          </span>
                        </span>
                        <span className="prep-room-item-action">
                          {opening ? (
                            <>
                              <PrepSpinner size={13} /> 进入中…
                            </>
                          ) : (
                            <>
                              进入 <PrepIcon name="chevron-right" size={15} />
                            </>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {rooms.length > 0 && (
              <p className="prep-form-note prep-room-list-note">
                同一浏览器可加入多个房间；进入房间后，可在右上角「切换房间」里随时切换。
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
