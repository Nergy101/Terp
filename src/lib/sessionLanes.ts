//! Home "Sessions" card, Project lanes: groups running sessions by the project they belong to.
//! A session in a linked worktree joins its main project's lane (tagged with the worktree's branch);
//! a session outside every project gets a lane for its configured folder root.
import { rankRunningSessions, sessionBelongsTo, type RankedSession } from "@/lib/agents";
import { waitingFor } from "@/lib/sessionStats";
import type { AgentSession, ProjectInfo, WorktreeOverview } from "@/lib/tauri";

export interface LaneSession extends RankedSession {
  /** Branch of the linked worktree this session runs in; null when it runs in the main checkout. */
  worktreeBranch: string | null;
}

export interface SessionLane {
  /** Stable React key: the project path, or `root:<abs root>` for a folder lane. */
  key: string;
  /** The (main) project; null for a folder lane. */
  project: ProjectInfo | null;
  /** Absolute folder root, set only for a folder lane. */
  root: string | null;
  sessions: LaneSession[];
  /** True when any session in the lane needs you. */
  needsYou: boolean;
  /** Longest wait in the lane (ms), or null when nothing waits. */
  longestWaitMs: number | null;
}

/** Owning project for a cwd, resolving a linked worktree to its main project. */
function ownerOf(
  cwd: string,
  projects: ProjectInfo[],
  allPaths: string[],
  worktrees: WorktreeOverview[],
): { project: ProjectInfo | null; worktreeBranch: string | null } {
  const direct = projects.find((p) => sessionBelongsTo(cwd, p.path, allPaths)) ?? null;
  // The worktree list knows which main project each worktree path belongs to.
  const wt = worktrees.find((w) => cwd === w.path || cwd.startsWith(`${w.path}/`));
  if (direct && !direct.is_worktree) return { project: direct, worktreeBranch: null };
  if (wt) {
    const main = projects.find((p) => p.path === wt.project) ?? null;
    if (main) return { project: main, worktreeBranch: wt.branch };
  }
  // A scanned worktree with no entry in the worktree list: keep it as its own lane.
  return { project: direct, worktreeBranch: direct?.is_worktree ? direct.branch : null };
}

/** Folder root that contains `cwd`, from the roots the scanned projects live in. */
function rootOf(cwd: string, projects: ProjectInfo[]): string {
  const roots = [...new Set(projects.map((p) => p.root))].sort((a, b) => b.length - a.length);
  return roots.find((r) => cwd === r || cwd.startsWith(`${r}/`)) ?? cwd;
}

/**
 * Running sessions grouped into lanes. Lanes are ordered by their most urgent session
 * (needs you, then working, watching, idle, shell — the same order as `rankRunningSessions`),
 * ties broken by the longest wait and then the project name, so the order is stable between polls.
 */
export function buildSessionLanes(
  sessions: AgentSession[],
  projects: ProjectInfo[],
  worktrees: WorktreeOverview[],
  now: number,
  attention: Record<number, true>,
  watching: Record<number, true> = {},
): SessionLane[] {
  const ranked = rankRunningSessions(sessions, now, attention, watching);
  const allPaths = projects.map((p) => p.path);
  const lanes = new Map<string, SessionLane & { firstRank: number }>();

  ranked.forEach((r, index) => {
    const { project, worktreeBranch } = ownerOf(r.session.cwd, projects, allPaths, worktrees);
    const root = project ? null : rootOf(r.session.cwd, projects);
    const key = project ? project.path : `root:${root}`;
    let lane = lanes.get(key);
    if (!lane) {
      lane = { key, project, root, sessions: [], needsYou: false, longestWaitMs: null, firstRank: index };
      lanes.set(key, lane);
    }
    lane.sessions.push({ ...r, worktreeBranch });
    const waited = waitingFor(r.session, r.state, now);
    if (waited !== null) {
      lane.needsYou = true;
      lane.longestWaitMs = Math.max(lane.longestWaitMs ?? 0, waited);
    }
  });

  const stateRank = (l: SessionLane) => ranked.findIndex((r) => r.state === l.sessions[0].state);
  const name = (l: SessionLane) => l.project?.name ?? l.root ?? "";
  return [...lanes.values()]
    .sort(
      (a, b) =>
        stateRank(a) - stateRank(b) ||
        (b.longestWaitMs ?? -1) - (a.longestWaitMs ?? -1) ||
        name(a).localeCompare(name(b)),
    )
    .map(({ firstRank: _firstRank, ...lane }) => lane);
}
