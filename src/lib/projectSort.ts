//! Ordering of project lists.
import type { ProjectInfo } from "@/lib/tauri";

/** When the project last changed: its newest commit or uncommitted file (older cached rows: last commit). 0 if unknown. */
export function lastChangeOf(p: Pick<ProjectInfo, "last_change_ts" | "last_commit_ts">): number {
  return p.last_change_ts ?? p.last_commit_ts ?? 0;
}

/** Most recently changed first; ties and unknowns fall back to name so the order stays stable. */
export function sortByLastChange<T extends Pick<ProjectInfo, "name" | "last_change_ts" | "last_commit_ts">>(
  projects: T[],
): T[] {
  return [...projects].sort((a, b) => lastChangeOf(b) - lastChangeOf(a) || a.name.localeCompare(b.name));
}
