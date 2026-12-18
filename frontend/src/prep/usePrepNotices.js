import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 工作台全局提示条状态：error 常驻直到手动关闭；warn/success/info 自动消失。
 * 独立成文件，避免与组件混导出影响 Fast Refresh。
 */
export function useNotices() {
  const [notices, setNotices] = useState([]);
  const seqRef = useRef(0);
  const timersRef = useRef(new Map());

  const dismiss = useCallback((id) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const notify = useCallback(
    (type, text, options = {}) => {
      const id = (seqRef.current += 1);
      const item = { id, type, text: String(text || ''), title: options.title || '' };
      // 最多同时展示 3 条，避免连续操作时提示条堆叠遮挡内容
      setNotices((prev) => [...prev.slice(-2), item]);
      // error 默认常驻直到用户关闭；warn/success/info 自动消失，避免打断操作
      const ms = options.duration ?? (type === 'error' ? 0 : type === 'warn' ? 7000 : 4500);
      if (ms > 0) {
        const timer = setTimeout(() => dismiss(id), ms);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return { notices, notify, dismiss };
}
