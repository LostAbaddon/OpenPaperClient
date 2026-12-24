import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

/** 论文流一次加载的条数（docs/08 §6：一次 20 条，滑到末尾自动加载后续 20 条）。 */
export const FEED_PAGE_SIZE = 20;

/** 下一批可见条数：每次加一页，不超过总数（也不倒退）。 */
export function nextVisible(current: number, total: number, pageSize = FEED_PAGE_SIZE): number {
  return Math.min(current + pageSize, Math.max(total, current));
}

export interface PagedList<T> {
  /** 当前可见的条目（前 count 条） */
  shown: T[];
  /** 还有没加载的条目 */
  hasMore: boolean;
  /** 挂在列表末尾的哨兵：它滚入视口就加载下一批 */
  sentinelRef: RefObject<HTMLDivElement | null>;
}

/**
 * 论文流分页：一次给 pageSize 条，滚动到列表末尾（哨兵进入视口）时自动加载后续 pageSize 条。
 * resetKey 变化（搜索词、排序方式改变）时回到第一批。
 */
export function usePagedList<T>(items: T[], resetKey: string, pageSize = FEED_PAGE_SIZE): PagedList<T> {
  const [count, setCount] = useState(pageSize);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCount(pageSize);
  }, [resetKey, pageSize]);

  const hasMore = items.length > count;

  // count 变化后重建观察器：哨兵若仍在视口里（列表还不满一屏 / 用户停在底部），会继续加载直到填满或加载完
  useEffect(() => {
    if (!hasMore) return;
    const el = sentinelRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setCount(items.length);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setCount((c) => nextVisible(c, items.length, pageSize));
      },
      { root: null, rootMargin: '0px', threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, count, items.length, pageSize]);

  const shown = useMemo(() => items.slice(0, count), [items, count]);
  return { shown, hasMore, sentinelRef };
}
