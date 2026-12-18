import { useEffect } from 'react';

/* ============================ 图标 ============================ */
/* 轻量内联 SVG 图标（stroke-only），避免引入图标库依赖。 */

const ICON_PATHS = {
  compass: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'm16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12Z'],
  layers: ['M12 2 2 7l10 5 10-5-10-5Z', 'm2 17 10 5 10-5', 'm2 12 10 5 10-5'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', 'm21 21-4.35-4.35'],
  folder: ['M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2Z'],
  chart: ['M3 3v18h18', 'M7 16v-5', 'M12 16V8', 'M17 16v-8'],
  sparkles: ['m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z', 'M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z'],
  copy: ['M8 8h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z', 'M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1'],
  check: ['m20 6-11 11-5-5'],
  'check-circle': ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'm22 4-10 10.01-3-3'],
  refresh: ['M23 4v6h-6', 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10'],
  plus: ['M12 5v14', 'M5 12h14'],
  trash: ['M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', 'M10 11v6', 'M14 11v6'],
  heart: ['M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z'],
  message: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
  external: ['M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', 'M15 3h6v6', 'M10 14 21 3'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  close: ['M18 6 6 18', 'm6 6 12 12'],
  warning: ['m10.29 3.86-8.18 14.14A2 2 0 0 0 3.82 21h16.36a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z', 'M12 9v4', 'M12 17h.01'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 16v-4', 'M12 8h.01'],
  'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-down': ['m6 9 6 6 6-6'],
  users: ['M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M23 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 6v6l4 2'],
  edit: ['M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z'],
  target: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z', 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'],
  send: ['m22 2-7 20-4-9-9-4Z', 'M22 2 11 13'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  swap: ['m17 2 4 4-4 4', 'M3 11V9a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v2a4 4 0 0 1-4 4H3'],
  shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z', 'm9 12 2 2 4-4'],
  flag: ['M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z', 'M4 22v-7'],
  book: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z'],
  bulb: ['M9 18h6', 'M10 22h4', 'M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V18h6v-1.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2Z'],
  play: ['m6 3 14 9-14 9V3Z'],
  history: ['M3 3v5h5', 'M3.05 13A9 9 0 1 0 6 5.3L3 8', 'M12 7v5l4 2'],
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'],
  filter: ['M22 3H2l8 9.46V19l4 2v-8.54L22 3Z'],
  dot: ['M12 12h.01'],
  'arrow-up-right': ['M7 17 17 7', 'M7 7h10v10'],
  scale: ['m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z', 'm2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z', 'M7 21h10', 'M12 3v18', 'M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2'],
};

export function PrepIcon({ name, size = 16, className = '', strokeWidth = 1.8 }) {
  const paths = ICON_PATHS[name] || ICON_PATHS.dot;
  return (
    <svg
      className={`prep-icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/* ============================ 提示条（可关闭；不使用 alert） ============================ */
/* 状态管理见 usePrepNotices.js；本文件只负责渲染。 */

const NOTICE_ICON = { error: 'warning', warn: 'warning', success: 'check-circle', info: 'info' };

export function PrepNotices({ notices, onDismiss }) {
  if (!notices || notices.length === 0) return null;
  return (
    <div className="prep-notices" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className={`prep-notice prep-notice-${n.type}`} role={n.type === 'error' ? 'alert' : 'status'}>
          <span className="prep-notice-icon">
            <PrepIcon name={NOTICE_ICON[n.type] || 'info'} size={16} />
          </span>
          <div className="prep-notice-body">
            {n.title && <div className="prep-notice-title">{n.title}</div>}
            <div className="prep-notice-text">{n.text}</div>
          </div>
          <button type="button" className="prep-notice-close" onClick={() => onDismiss(n.id)} aria-label="关闭提示" title="关闭提示">
            <PrepIcon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ============================ 加载 / 空态 / 行内错误 ============================ */

export function PrepSpinner({ size = 16, className = '' }) {
  return <span className={`prep-spinner ${className}`.trim()} style={{ width: size, height: size }} aria-hidden="true" />;
}

export function PrepLoading({ label = '加载中…', hint = '', compact = false }) {
  return (
    <div className={`prep-loading ${compact ? 'prep-loading-compact' : ''}`} role="status" aria-live="polite">
      <PrepSpinner size={20} />
      <div className="prep-loading-text">
        <span>{label}</span>
        {hint && <span className="prep-loading-hint">{hint}</span>}
      </div>
    </div>
  );
}

export function PrepInlineError({ text, onClose, className = '' }) {
  if (!text) return null;
  return (
    <div className={`prep-inline-error ${className}`.trim()} role="alert">
      <PrepIcon name="warning" size={15} />
      <span className="prep-inline-error-text">{text}</span>
      {onClose && (
        <button type="button" className="prep-inline-close" onClick={onClose} aria-label="关闭错误提示" title="关闭">
          <PrepIcon name="close" size={13} />
        </button>
      )}
    </div>
  );
}

export function PrepEmpty({ icon = 'layers', title, desc, children }) {
  return (
    <div className="prep-empty">
      <div className="prep-empty-icon">
        <PrepIcon name={icon} size={26} />
      </div>
      <h3 className="prep-empty-title">{title}</h3>
      {desc && <p className="prep-empty-desc">{desc}</p>}
      {children && <div className="prep-empty-actions">{children}</div>}
    </div>
  );
}

/* ============================ 环形得分 ============================ */

export function PrepScoreRing({ value, size = 112, stroke = 9, gradId = 'prep-ring-grad', label, children }) {
  const pct = Math.min(100, Math.max(0, Number(value) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - pct / 100);
  return (
    <div className="prep-ring" style={{ width: size, height: size }} role="img" aria-label={label || `得分 ${Math.round(pct)} 分（满分 100）`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2dd4bf" />
            <stop offset="55%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#a78bfa" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className="prep-ring-progress"
        />
      </svg>
      <div className="prep-ring-center">
        {children || (
          <>
            <span className="prep-ring-num">{Math.round(pct)}</span>
            <span className="prep-ring-unit">/100</span>
          </>
        )}
      </div>
    </div>
  );
}

/* ============================ 弹窗 ============================ */

export function PrepModal({ open, onClose, title, subtitle, wide = false, children, footer }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="prep-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className={`prep-modal ${wide ? 'prep-modal-wide' : ''}`.trim()} role="dialog" aria-modal="true" aria-label={title || '对话框'}>
        <div className="prep-modal-head">
          <div className="prep-modal-heading">
            <h2 className="prep-modal-title">{title}</h2>
            {subtitle && <p className="prep-modal-sub">{subtitle}</p>}
          </div>
          <button type="button" className="prep-icon-btn" onClick={onClose} aria-label="关闭对话框" title="关闭">
            <PrepIcon name="close" size={18} />
          </button>
        </div>
        <div className="prep-modal-body">{children}</div>
        {footer && <div className="prep-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
