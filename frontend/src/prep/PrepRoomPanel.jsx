import { useCallback, useEffect, useState } from 'react';
import * as prepApi from './prepApi';
import {
  avatarClass,
  copyText,
  formatTime,
  initialOf,
  sideLabel,
  sideShort,
} from './prepUtils';
import { PrepIcon, PrepInlineError, PrepModal, PrepSpinner } from './PrepUi';

/**
 * 房间与成员面板（Modal）：邀请码复制、成员列表、改昵称、切换房间、加入其他房间、创建新房间、离开当前房间。
 * 由 Workbench 在 open 时条件挂载（每次打开都是新状态），因此无需额外的重置 effect。
 */
export default function PrepRoomPanel({
  room,
  memberId,
  memberName,
  onClose,
  onEnterRoom,
  onRenameMember,
  onLeave,
  onCreateNew,
  notify,
}) {
  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState('');
  const [switchingId, setSwitchingId] = useState('');
  const [actionError, setActionError] = useState('');

  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(memberName);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState('');

  const [copied, setCopied] = useState(false);

  const members = Array.isArray(room?.members) ? room.members : [];
  const myMember = members.find((m) => m.id === memberId);
  const isOwner = myMember?.role === 'owner';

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

  // 首次挂载拉取列表；状态更新放在 Promise 回调中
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

  const handleCopyCode = async () => {
    const ok = await copyText(room.code || '');
    if (ok) {
      setCopied(true);
      notify('success', `邀请码 ${room.code} 已复制，发给队友即可加入。`);
      setTimeout(() => setCopied(false), 1800);
    } else {
      notify('error', '复制失败，请手动选择邀请码复制。');
    }
  };

  const handleCopyInvite = async () => {
    const text = `来「${room.name || '备赛房间'}」一起备赛吧！辩题：${room.topic}。备赛房间邀请码：${room.code}（打开备赛工作台 → 用邀请码加入）。`;
    const ok = await copyText(text);
    if (ok) notify('success', '邀请文案已复制，可直接发给队友。');
    else notify('error', '复制失败，请稍后重试。');
  };

  const handleSwitch = async (summary) => {
    if (switchingId || !summary) return;
    if (summary.id === room.id) {
      onClose();
      return;
    }
    setActionError('');
    setSwitchingId(summary.id);
    try {
      const res = await prepApi.getPrepRoom(summary.id);
      if (!res?.room) throw new Error('未获取到房间信息，请重试。');
      onEnterRoom(res.room, { source: 'switch' });
    } catch (err) {
      if (err.status === 404) {
        setRooms((prev) => prev.filter((r) => r.id !== summary.id));
        setActionError('该房间已不存在，已从列表移除。');
      } else {
        setActionError(err.message || '切换房间失败，请稍后重试。');
      }
    } finally {
      setSwitchingId('');
    }
  };

  const handleJoinOther = async (event) => {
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
      if (!res?.room) throw new Error('未获取到房间信息，请重试。');
      onEnterRoom(res.room, { source: 'join' });
    } catch (err) {
      setJoinError(err.message || '加入房间失败，请检查邀请码是否正确。');
    } finally {
      setJoining(false);
    }
  };

  const handleSaveName = async () => {
    const name = nameDraft.trim();
    if (!name) {
      setNameError('昵称不能为空。');
      return;
    }
    if (Array.from(name).length > 20) {
      setNameError('昵称最多 20 个字。');
      return;
    }
    if (name === memberName) {
      setEditingName(false);
      setNameError('');
      return;
    }
    setSavingName(true);
    setNameError('');
    try {
      await onRenameMember(name);
      setEditingName(false);
    } catch (err) {
      setNameError(err.message || '修改昵称失败，请稍后重试。');
    } finally {
      setSavingName(false);
    }
  };

  return (
    <PrepModal
      open
      onClose={onClose}
      title="房间与成员"
      subtitle="邀请队友、修改昵称、切换或离开当前备赛房间。"
      wide
    >
      {actionError && <PrepInlineError text={actionError} onClose={() => setActionError('')} />}

      {/* 邀请 */}
      <section className="prep-panel-section">
        <h3 className="prep-panel-h">邀请队友</h3>
        <div className="prep-invite-box">
          <div className="prep-invite-code">
            <span className="prep-invite-label">房间邀请码</span>
            <span className="prep-invite-value">{room.code || '—'}</span>
          </div>
          <div className="prep-invite-actions">
            <button type="button" className="prep-btn prep-btn-primary prep-btn-sm" onClick={handleCopyCode}>
              <PrepIcon name={copied ? 'check' : 'copy'} size={14} />
              {copied ? '已复制' : '复制邀请码'}
            </button>
            <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={handleCopyInvite}>
              <PrepIcon name="send" size={14} />
              复制邀请文案
            </button>
          </div>
        </div>
        <p className="prep-panel-hint">
          队友打开「备赛工作台」，在「用邀请码加入」中输入该邀请码即可进入同一房间；共享资料、提纲与报告会实时同步。
        </p>
      </section>

      {/* 我的身份 */}
      <section className="prep-panel-section">
        <h3 className="prep-panel-h">我的身份</h3>
        <div className="prep-panel-identity">
          <div className={`prep-avatar prep-avatar-md ${avatarClass(memberId)}`}>{initialOf(memberName)}</div>
          <div className="prep-panel-identity-main">
            {editingName ? (
              <div className="prep-identity-edit">
                <input
                  className="prep-input prep-identity-input"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveName();
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingName(false);
                      setNameError('');
                    }
                  }}
                  placeholder="输入昵称（最多 20 字）"
                  maxLength={20}
                  autoFocus
                  aria-label="我的昵称"
                  disabled={savingName}
                />
                <button type="button" className="prep-btn prep-btn-primary prep-btn-sm" onClick={handleSaveName} disabled={savingName}>
                  {savingName ? (
                    <>
                      <PrepSpinner size={13} /> 保存中…
                    </>
                  ) : (
                    '保存'
                  )}
                </button>
                <button
                  type="button"
                  className="prep-btn prep-btn-ghost prep-btn-sm"
                  onClick={() => {
                    setEditingName(false);
                    setNameError('');
                  }}
                  disabled={savingName}
                >
                  取消
                </button>
              </div>
            ) : (
              <div className="prep-identity-name-row">
                <span className="prep-identity-name">{memberName}</span>
                <span className="prep-chip prep-chip-sm">{isOwner ? '房主' : '成员'}</span>
                <button
                  type="button"
                  className="prep-btn prep-btn-ghost prep-btn-xs"
                  onClick={() => {
                    setNameDraft(memberName);
                    setNameError('');
                    setEditingName(true);
                  }}
                >
                  <PrepIcon name="edit" size={12} />
                  修改昵称
                </button>
              </div>
            )}
            <PrepInlineError text={nameError} onClose={() => setNameError('')} />
            <p className="prep-panel-hint">修改后，成员列表、之后的资料作者与评论会显示新昵称；已有内容保留原署名。</p>
          </div>
        </div>
      </section>

      {/* 成员 */}
      <section className="prep-panel-section">
        <h3 className="prep-panel-h">房间成员（{members.length}）</h3>
        {members.length === 0 ? (
          <p className="prep-panel-hint">成员信息暂未加载，请稍后刷新房间。</p>
        ) : (
          <ul className="prep-member-list">
            {members.map((m) => (
              <li key={m.id} className="prep-member-row">
                <div className={`prep-avatar prep-avatar-sm ${avatarClass(m.id)}`}>{initialOf(m.name)}</div>
                <div className="prep-member-main">
                  <span className="prep-member-name">
                    {m.name || '未命名成员'}
                    {m.id === memberId && <span className="prep-member-me">（我）</span>}
                  </span>
                  <span className="prep-member-meta">
                    {m.role === 'owner' ? '房主 · 创建了房间' : '成员'}
                    {m.joinedAt ? ` · ${formatTime(m.joinedAt)} 加入` : ''}
                  </span>
                </div>
                <span className={`prep-chip prep-chip-sm ${m.role === 'owner' ? 'prep-chip-amber' : ''}`}>
                  {m.role === 'owner' ? '房主' : '成员'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 切换房间 */}
      <section className="prep-panel-section">
        <div className="prep-panel-h-row">
          <h3 className="prep-panel-h">切换房间</h3>
          <button
            type="button"
            className="prep-icon-btn"
            onClick={loadRooms}
            disabled={roomsLoading}
            title="刷新我的房间列表"
            aria-label="刷新我的房间列表"
          >
            <PrepIcon name="refresh" size={15} className={roomsLoading ? 'prep-spin' : ''} />
          </button>
        </div>
        {roomsLoading && rooms.length === 0 && (
          <div className="prep-inline-loading">
            <PrepSpinner size={14} /> 正在加载我的房间…
          </div>
        )}
        {roomsError && <PrepInlineError text={roomsError} onClose={() => setRoomsError('')} />}
        {!roomsLoading && !roomsError && rooms.length === 0 && (
          <p className="prep-panel-hint">还没有加入过其他备赛房间。</p>
        )}
        {rooms.length > 0 && (
          <ul className="prep-room-list">
            {rooms.map((r) => {
              const current = r.id === room.id;
              const busy = switchingId === r.id;
              return (
                <li key={r.id} className={`prep-panel-room ${current ? 'is-current' : ''}`}>
                  <div className="prep-panel-room-main">
                    <div className="prep-room-item-top">
                      <span className="prep-room-item-name">{r.name || '备赛房间'}</span>
                      <span className={`prep-chip prep-chip-sm prep-chip-side-${r.side || 'both'}`}>
                        {sideShort(r.side)} · {sideLabel(r.side)}
                      </span>
                      {current && <span className="prep-chip prep-chip-sm prep-chip-teal">当前房间</span>}
                    </div>
                    <div className="prep-room-item-topic">{r.topic}</div>
                    <div className="prep-room-item-meta">
                      <span>邀请码 {r.code || '—'}</span>
                      <span>{r.memberCount ?? 0} 名成员</span>
                      <span>{r.materialCount ?? 0} 条资料</span>
                      {r.updatedAt && <span>更新于 {formatTime(r.updatedAt)}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`prep-btn prep-btn-sm ${current ? 'prep-btn-ghost' : 'prep-btn-secondary'}`}
                    onClick={() => (current ? onClose() : handleSwitch(r))}
                    disabled={Boolean(switchingId)}
                  >
                    {busy ? (
                      <>
                        <PrepSpinner size={13} /> 切换中…
                      </>
                    ) : current ? (
                      '返回当前'
                    ) : (
                      <>
                        切换 <PrepIcon name="arrow-right" size={13} />
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 加入其他 / 创建 / 离开 */}
      <section className="prep-panel-section">
        <h3 className="prep-panel-h">加入其他房间</h3>
        <form className="prep-join-inline" onSubmit={handleJoinOther} noValidate>
          <input
            className="prep-input prep-input-code prep-input-code-sm"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            placeholder="输入 6 位邀请码"
            maxLength={6}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-label="其他房间的邀请码"
            disabled={joining}
          />
          <button type="submit" className="prep-btn prep-btn-secondary prep-btn-sm" disabled={joining || joinCode.length !== 6}>
            {joining ? (
              <>
                <PrepSpinner size={13} /> 加入中…
              </>
            ) : (
              <>
                <PrepIcon name="arrow-right" size={14} /> 加入并切换
              </>
            )}
          </button>
        </form>
        <PrepInlineError text={joinError} onClose={() => setJoinError('')} />

        <div className="prep-panel-cta-row">
          <button type="button" className="prep-btn prep-btn-ghost prep-btn-sm" onClick={onCreateNew}>
            <PrepIcon name="plus" size={14} /> 创建新房间
          </button>
          <button type="button" className="prep-btn prep-btn-danger prep-btn-sm" onClick={onLeave}>
            <PrepIcon name="logout" size={14} /> 离开当前房间
          </button>
        </div>
        <p className="prep-panel-hint">
          离开只会清除本机的“当前房间”记录，房间内的资料、提纲与验证报告都会保留；之后可从「我的备赛房间」或邀请码重新进入。
        </p>
      </section>
    </PrepModal>
  );
}
