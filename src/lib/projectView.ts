//! Filtering and ordering of project lists (the filter box in Folders and Bookmarked).
import { sortByLastChange } from "@/lib/projectSort";
import { agentForProject, rootIndexForRoot } from "@/lib/agents";
import type { ProjectInfo, TerpConfig } from "@/lib/tauri";

export type ProjectSortMode = "recent" | "name";

export interface ProjectView {
  /** Every word must match the project's name, branch or a stack. */
  query: string;
  dirtyOnly: boolean;
  behindOnly: boolean;
  /** Linked worktrees are separate checkouts of a repo; they stay out of the lists unless asked for. */
  showWorktrees: boolean;
  sort: ProjectSortMode;
}

export const DEFAULT_PROJECT_VIEW: ProjectView = {
  query: "",
  dirtyOnly: false,
  behindOnly: false,
  showWorktrees: false,
  sort: "recent",
};

type Viewable = Pick<
  ProjectInfo,
  | "is_worktree"
  | "name"
  | "branch"
  | "stack"
  | "stacks"
  | "dirty"
  | "behind"
  | "last_change_ts"
  | "last_commit_ts"
>;

export function isFiltering(view: ProjectView): boolean {
  return view.query.trim() !== "" || view.dirtyOnly || view.behindOnly;
}

function searchableText(p: Viewable): string {
  return [p.name, p.branch, p.stack, ...(p.stacks ?? [])].filter(Boolean).join(" ").toLowerCase();
}

export function matchesView(p: Viewable, view: ProjectView): boolean {
  if (p.is_worktree && !view.showWorktrees) return false;
  if (view.dirtyOnly && !p.dirty) return false;
  if (view.behindOnly && p.behind <= 0) return false;
  const words = view.query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = searchableText(p);
  return words.every((word) => text.includes(word));
}

/** The projects that pass the filter, in the chosen order. */
export function arrangeProjects<T extends Viewable>(list: T[], view: ProjectView): T[] {
  const kept = list.filter((p) => matchesView(p, view));
  return view.sort === "name"
    ? [...kept].sort((a, b) => a.name.localeCompare(b.name))
    : sortByLastChange(kept);
}

/** Bookmarks in a stable order: folder (as listed in Settings), then agent name, then project name. */
export function sortBookmarked<T extends { name: string; path: string; root: string }>(
  list: T[],
  cfg: TerpConfig | undefined,
): T[] {
  return [...list].sort(
    (a, b) =>
      rootIndexForRoot(cfg, a.root) - rootIndexForRoot(cfg, b.root) ||
      agentForProject(cfg, a).localeCompare(agentForProject(cfg, b)) ||
      a.name.localeCompare(b.name),
  );
}
