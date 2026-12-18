//! "Is Terp working on something?" — drives the windmill scene.
//! Two sources: slow git/scan commands that wrap themselves in `trackBusy`, and data queries
//! whose key says they do git work. Timer-driven polls (sessions, boards) never count.
import { useSyncExternalStore } from "react";

/** Query keys (first element) that run git or scan the disk. */
const BUSY_QUERY_KEYS: ReadonlySet<string> = new Set([
  "scan",
  "worktrees",
  "allWorktrees",
  "allPrs",
  "branches",
  "diff",
  "fileDiff",
]);

export function isBusyQueryKey(key: readonly unknown[]): boolean {
  return BUSY_QUERY_KEYS.has(String(key[0]));
}

let inFlight = 0;
const listeners = new Set<() => void>();

function change(delta: number) {
  inFlight += delta;
  listeners.forEach((l) => l());
}

/** Count `work` as busy until it settles; returns it unchanged. */
export function trackBusy<T>(work: Promise<T>): Promise<T> {
  change(1);
  return work.finally(() => change(-1));
}

export function useCommandsBusy(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => inFlight > 0,
  );
}
