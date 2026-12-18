//! Dependency-free list virtualization (windowing).
//!
//! `computeWindow` is a pure function (unit-tested); `useVirtualList` wires
//! it to a scroll container + ResizeObserver. Rows may have variable heights —
//! pass either a fixed `rowHeight` or a per-row height.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

export interface Window {
  /** Index of the first visible row (inclusive). */
  start: number;
  /** Index one past the last visible row (exclusive). */
  end: number;
  /** Pixel offset of `start` from the top of the full list. */
  offsetTop: number;
  /** Total pixel height of the full list. */
  total: number;
}

/** Compute the visible row window for a scroll position. Pure. */
export function computeWindow(
  scrollTop: number,
  viewportHeight: number,
  heights: readonly number[],
  overscan = 6,
): Window {
  const count = heights.length;
  if (count === 0 || viewportHeight <= 0) {
    return { start: 0, end: 0, offsetTop: 0, total: 0 };
  }
  // Prefix sums: prefix[i] = top of row i.
  const prefix = new Array<number>(count + 1);
  prefix[0] = 0;
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + (heights[i] > 0 ? heights[i] : 0);
  const total = prefix[count];

  const viewEnd = scrollTop + viewportHeight;
  // Binary search: first row whose bottom edge is past scrollTop.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (prefix[mid + 1] <= scrollTop) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.max(0, lo - overscan);
  // First row whose top is past the viewport bottom.
  lo = start;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (prefix[mid] < viewEnd) lo = mid + 1;
    else hi = mid;
  }
  const end = Math.min(count, lo + overscan);
  return { start, end, offsetTop: prefix[start], total };
}

export interface VirtualRow<T> {
  item: T;
  index: number;
  top: number;
  height: number;
}

export interface VirtualList<T> {
  /** Attach to the scrollable container. */
  ref: RefObject<HTMLDivElement>;
  /** Rows to render (already windowed), with absolute positions. */
  rows: Array<VirtualRow<T>>;
  /** Total height — set as the inner spacer's height. */
  total: number;
  start: number;
  end: number;
}

/**
 * Virtualize `items` inside a scroll container. Render:
 * ```tsx
 * <div ref={ref} className="overflow-y-auto ...">
 *   <div style={{ height: total, position: "relative" }}>
 *     {rows.map(r => <div key={...} style={{ position: "absolute", top: r.top, height: r.height }}>…</div>)}
 *   </div>
 * </div>
 * ```
 */
export function useVirtualList<T>(
  items: readonly T[],
  rowHeight: number | ((item: T, index: number) => number),
  overscan = 6,
): VirtualList<T> {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => setScrollTop(el.scrollTop);
    const ro = new ResizeObserver(() => {
      setViewportH(el.clientHeight);
      setScrollTop(el.scrollTop);
    });
    ro.observe(el);
    onScroll();
    return () => ro.disconnect();
  }, []);

  const heights = useMemo(
    () => items.map((item, i) => (typeof rowHeight === "function" ? rowHeight(item, i) : rowHeight)),
    [items, rowHeight],
  );

  const win = computeWindow(scrollTop, viewportH, heights, overscan);
  const prefix = useMemo(() => {
    const p = new Array<number>(heights.length + 1);
    p[0] = 0;
    for (let i = 0; i < heights.length; i++) p[i + 1] = p[i] + heights[i];
    return p;
  }, [heights]);

  const rows: Array<VirtualRow<T>> = [];
  for (let i = win.start; i < win.end; i++) {
    rows.push({ item: items[i], index: i, top: prefix[i], height: heights[i] });
  }
  return { ref, rows, total: win.total, start: win.start, end: win.end };
}
