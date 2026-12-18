import { describe, expect, it } from "vitest";
import { buildSessionLanes } from "@/lib/sessionLanes";
import type { AgentSession, ProjectInfo, WorktreeOverview } from "@/lib/tauri";

const NOW = 1_800_000_000_000;
const HOME = "/Users/user";

const project = (root: string, name: string, over: Partial<ProjectInfo> = {}): ProjectInfo => ({
  path: `${HOME}/${root}/${name}`,
  name,
  root: `${HOME}/${root}`,
  remote: null,
  branch: "main",
  dirty: false,
  ahead: 0,
  behind: 0,
  last_commit: null,
  last_commit_ts: null,
  stack: "TypeScript",
  ...over,
});

const session = (id: number, cli: string, cwd: string, quietSec: number): AgentSession => ({
  id,
  cli,
  cwd: `${HOME}/${cwd}`,
  pid: id,
  started_at: NOW / 1000 - 600,
  status: "running",
  goal: `goal ${id}`,
  last_output_at: NOW - quietSec * 1000,
});

const PROJECTS = [
  project("code", "api"),
  project("code", "web"),
  project("code", "api.feat-rate-limit", { is_worktree: true, branch: "feat/rate-limit" }),
  project("repos", "infra"),
];
const WORKTREES: WorktreeOverview[] = [
  {
    project: `${HOME}/code/api`,
    project_name: "api",
    path: `${HOME}/code/api.feat-rate-limit`,
    branch: "feat/rate-limit",
    dirty: false,
    last_active: 0,
  },
];

describe("buildSessionLanes", () => {
  it("groups sessions by project and puts the lane that needs you first", () => {
    const lanes = buildSessionLanes(
      [
        session(1, "claude", "code/api", 1),
        session(2, "vibe", "code/web", 300),
        session(3, "codex", "repos/infra", 1),
      ],
      PROJECTS,
      WORKTREES,
      NOW,
      { 2: true },
    );
    expect(lanes.map((l) => l.project?.name)).toEqual(["web", "api", "infra"]);
    expect(lanes[0].needsYou).toBe(true);
    expect(lanes[0].longestWaitMs).toBe(300_000);
  });

  it("puts a worktree session in its main project's lane, tagged with the branch", () => {
    const lanes = buildSessionLanes(
      [session(1, "claude", "code/api", 1), session(5, "claude", "code/api.feat-rate-limit", 1)],
      PROJECTS,
      WORKTREES,
      NOW,
      {},
    );
    expect(lanes).toHaveLength(1);
    expect(lanes[0].project?.name).toBe("api");
    expect(lanes[0].sessions.map((s) => s.worktreeBranch)).toEqual([null, "feat/rate-limit"]);
  });

  it("gives a session outside every project a folder lane", () => {
    const lanes = buildSessionLanes([session(9, "zsh", "code", 1)], PROJECTS, WORKTREES, NOW, {});
    expect(lanes[0].project).toBeNull();
    expect(lanes[0].root).toBe(`${HOME}/code`);
    expect(lanes[0].key).toBe(`root:${HOME}/code`);
  });

  it("ignores sessions that are not running and keeps a stable name order on ties", () => {
    const exited = { ...session(7, "claude", "code/web", 1), status: "exited" as const };
    const lanes = buildSessionLanes(
      [session(3, "codex", "repos/infra", 1), session(1, "claude", "code/api", 1), exited],
      PROJECTS,
      WORKTREES,
      NOW,
      {},
    );
    expect(lanes.map((l) => l.project?.name)).toEqual(["api", "infra"]);
  });
});
