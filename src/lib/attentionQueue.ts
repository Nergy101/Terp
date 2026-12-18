//! Ordering and navigation rules for the “needs you” queue.

import type { AppNotification } from "@/store";

export type AttentionDirection = "next" | "previous";

/** Most recently raised requests first; sessions without a notification use their ID. */
export function orderAttention(
  ids: Iterable<number>,
  notifications: ReadonlyArray<Pick<AppNotification, "sessionId" | "at">>,
  raisedAt: Readonly<Record<number, number>> = {},
): number[] {
  const latest = new Map<number, number>();
  for (const notification of notifications) {
    latest.set(notification.sessionId, Math.max(latest.get(notification.sessionId) ?? 0, notification.at));
  }
  for (const [id, at] of Object.entries(raisedAt)) {
    const sessionId = Number(id);
    latest.set(sessionId, Math.max(latest.get(sessionId) ?? 0, at));
  }
  return [...new Set(ids)].sort((a, b) => {
    const timeDifference = (latest.get(b) ?? 0) - (latest.get(a) ?? 0);
    return timeDifference || b - a;
  });
}

/** Wrap around the queue. The current session may already have left the queue. */
export function adjacentAttention(
  orderedIds: readonly number[],
  currentId: number | null,
  direction: AttentionDirection,
): number | null {
  if (orderedIds.length === 0) return null;
  const currentIndex = currentId == null ? -1 : orderedIds.indexOf(currentId);
  if (currentIndex === -1) return direction === "next" ? orderedIds[0] : orderedIds[orderedIds.length - 1];
  const offset = direction === "next" ? 1 : -1;
  return orderedIds[(currentIndex + offset + orderedIds.length) % orderedIds.length];
}
