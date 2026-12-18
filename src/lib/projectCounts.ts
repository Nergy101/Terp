//! Wording for "how many things are in this folder": projects and worktrees are counted apart.
import type { ProjectInfo } from "@/lib/tauri";

export function countProjects(list: Pick<ProjectInfo, "is_worktree">[]): {
  projects: number;
  worktrees: number;
} {
  const worktrees = list.filter((p) => p.is_worktree).length;
  return { projects: list.length - worktrees, worktrees };
}

/** "20 projects · 5 worktrees"; the worktree part only appears when there are any. */
export function describeCounts(list: Pick<ProjectInfo, "is_worktree">[], separator = " · "): string {
  const { projects, worktrees } = countProjects(list);
  const parts = [`${projects} ${projects === 1 ? "project" : "projects"}`];
  if (worktrees > 0) parts.push(`${worktrees} ${worktrees === 1 ? "worktree" : "worktrees"}`);
  return parts.join(separator);
}
