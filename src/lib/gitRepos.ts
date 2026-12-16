//! The "git repos" KPI: how many repositories have uncommitted changes or are out of sync with their upstream.
import type { ProjectInfo } from "@/lib/tauri";

type Repo = Pick<ProjectInfo, "dirty" | "ahead" | "behind">;

export function describeGitRepos(repos: Repo[]): { needAttention: number; detail: string } {
  const dirty = repos.filter((p) => p.dirty).length;
  const outOfSync = repos.filter((p) => p.ahead > 0 || p.behind > 0).length;
  const needAttention = repos.filter((p) => p.dirty || p.ahead > 0 || p.behind > 0).length;
  return { needAttention, detail: `${dirty} dirty · ${outOfSync} ahead/behind` };
}
