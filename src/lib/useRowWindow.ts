import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A long list drawn a page at a time: only what is rendered changes — every count and total is still
 * computed from the whole list. The next page is drawn when `sentinelRef` scrolls into view (or its
 * button is pressed). A new `resetKey` (search, period) starts from the first page again.
 */
export function useRowWindow(total: number, resetKey: string, pageSize = 30) {
  const [state, setState] = useState({ key: resetKey, limit: pageSize });
  const limit = state.key === resetKey ? state.limit : pageSize;
  const more = useCallback(
    () => setState((s) => ({ key: resetKey, limit: (s.key === resetKey ? s.limit : pageSize) + pageSize })),
    [resetKey, pageSize],
  );
  const observer = useRef<IntersectionObserver | null>(null);
  // A callback ref: the sentinel appears and leaves with the list, and each new page re-arms it
  // (an observer that already fired does not fire again while its target stays on screen).
  const sentinelRef = useCallback((node: Element | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { observer.current?.disconnect(); more(); }
    }, { rootMargin: '600px' });
    observer.current.observe(node);
  }, [more, limit]);
  useEffect(() => () => observer.current?.disconnect(), []);
  return { limit, hidden: Math.max(0, total - limit), more, sentinelRef };
}
