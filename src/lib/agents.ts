//! Helpers for resolving the per-folder agent/tracker configuration from an
//! absolute root directory (the `root` field on `ProjectInfo`, e.g.
//! `/Users/chris/repos` ↔ config key `~/repos`).
import type { AgentSession, TerpConfig, RootConfig } from "@/lib/tauri";

/** AI agent CLIs — sessions running one of these count as "agents";
 * everything else (zsh, bash, …) is a plain terminal session. */
export const AGENT_CLIS = [
  "claude",
  "vibe",
  "codex",
  "gemini",
  "opencode",
  "hermes",
  "copilot",
  "pi",
  // extended catalog (awesome-cli-coding-agents)
  "qwen",
  "kilocode",
  "grok",
  "jcode",
  "cursor-agent",
  "kimi",
  "amazon-q",
  "devin",
  "cline",
  "aider",
  "cn",
  "goose",
  "roo",
  "gptme",
  "letta",
  "auggie",
] as const;

/** Is this session running an AI agent CLI (as opposed to a plain shell)? */
export function isAgentCli(cli: string | null | undefined): boolean {
  if (!cli) return false;
  const base = cli.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  // Strip version suffixes (e.g. "claude-2") when matching.
  return AGENT_CLIS.some((a) => base === a || base.startsWith(`${a}-`));
}

/** Session metadata wins when present; older cached sessions use the CLI name. */
export function isAgentSession(s: { cli: string | null | undefined; is_agent?: boolean | null }): boolean {
  return s.is_agent ?? isAgentCli(s.cli);
}

/** True when the session is running an agent AND still alive. */
export function isRunningAgent(s: Pick<AgentSession, "cli" | "status" | "is_agent">): boolean {
  return s.status === "running" && isAgentSession(s);
}

/** Split sessions into running agents and plain shell sessions. */
export function partitionSessions<T extends Pick<AgentSession, "cli" | "status" | "is_agent">>(
  sessions: T[] | undefined,
): { agents: T[]; sessions: T[] } {
  const list = sessions ?? [];
  return {
    agents: list.filter(isRunningAgent),
    sessions: list,
  };
}

/** Expand a config root key (`~/repos` → `/Users/chris/repos`). */
export function expandRootKey(key: string): string | null {
  if (key.startsWith("~/")) return null; // home dir is only known to the backend
  return key.startsWith("/") ? key : null;
}

/** The config entry (`~/repos`, `~/code`, ...) matching an absolute root dir. */
export function rootEntryForRoot(
  cfg: TerpConfig | undefined,
  rootAbs: string,
): [string, RootConfig] | undefined {
  if (!cfg) return undefined;
  const norm = rootAbs.replace(/\/+$/, "");
  const matches = Object.entries(cfg.roots).filter(([k]) => {
    const rel = k.replace(/^~\//, "");
    return norm === rel || norm.endsWith(`/${rel}`);
  });
  // Most specific (longest) key wins over a shallower parent root.
  return matches.sort(([a], [b]) => b.length - a.length)[0];
}

/** Configured tracker for an absolute root directory, or null. */
export function trackerForRoot(cfg: TerpConfig | undefined, rootAbs: string): string | null {
  return rootEntryForRoot(cfg, rootAbs)?.[1].tracker ?? null;
}

/** Configured agent CLI for an absolute root directory (defaults to `claude`). */
export function agentForRoot(cfg: TerpConfig | undefined, rootAbs: string): string {
  return rootEntryForRoot(cfg, rootAbs)?.[1].agent ?? "claude";
}

/** Configured agent CLI for a project: its own override, else its root's (defaults to `claude`). */
export function agentForProject(
  cfg: TerpConfig | undefined,
  project: { root: string; path?: string },
): string {
  const own = project.path ? cfg?.projects?.[project.path]?.agent : null;
  return own ?? agentForRoot(cfg, project.root);
}

/** Position of an absolute root dir in the Settings list of folders (unknown roots sort last). */
export function rootIndexForRoot(cfg: TerpConfig | undefined, rootAbs: string): number {
  const entry = rootEntryForRoot(cfg, rootAbs);
  const index = entry ? Object.keys(cfg!.roots).indexOf(entry[0]) : -1;
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * Does a session (by its cwd) belong to the project at `projectPath`?
 *
 * Exact path matches always belong. A session in a subdirectory (a worktree,
 * or a nested folder) belongs only to the project with the *longest* matching
 * path prefix, so a session opened in `A` never shows up under a nested
 * project `A/sub`, and vice versa.
 */
export function sessionBelongsTo(
  sessionCwd: string,
  projectPath: string,
  allProjectPaths: string[],
): boolean {
  if (sessionCwd === projectPath) return true;
  if (!sessionCwd.startsWith(`${projectPath}/`)) return false;
  // A more specific project path owns this session.
  const owner = allProjectPaths
    .filter((p) => sessionCwd === p || sessionCwd.startsWith(`${p}/`))
    .sort((a, b) => b.length - a.length)[0];
  return owner === projectPath;
}

/** Filter sessions to the ones owned by the given project. */
export function sessionsForProject<T extends { cwd: string }>(
  sessions: T[] | undefined,
  projectPath: string | null | undefined,
  allProjectPaths: string[],
): T[] {
  if (!projectPath) return [];
  return (sessions ?? []).filter((s) => sessionBelongsTo(s.cwd, projectPath, allProjectPaths));
}

/**
 * Sessions that live directly in a workspace root folder (e.g. the worktree
 * cleanup agent running in `~/code`): their cwd is the root itself, or under
 * it but not owned by any project.
 */
export function sessionsForRoot<T extends { cwd: string }>(
  sessions: T[] | undefined,
  rootPath: string | null | undefined,
  allProjectPaths: string[],
): T[] {
  if (!rootPath) return [];
  const norm = rootPath.replace(/\/+$/, "");
  return (sessions ?? []).filter(
    (s) =>
      s.cwd === norm ||
      (s.cwd.startsWith(`${norm}/`) &&
        !allProjectPaths.some((p) => sessionBelongsTo(s.cwd, p, allProjectPaths))),
  );
}

/** What a running agent is doing right now, derived from its output cadence and screen. */
export type AgentState = "working" | "idle" | "needs-attention" | "watching";

/** Output within this window means the agent is busy. */
export const WORKING_WINDOW_MS = 5_000;
/** Silence this long after output means the agent stopped and waits for you. Keep equal to `QUIET_BEFORE_ATTENTION_MS` in terp-core's attention.rs, which decides the actual "needs you". */
export const QUIET_BEFORE_ATTENTION_MS = 12_000;

/** Needs-attention is a flag the watcher raises (and clears once seen); the rest follows output recency. */
export function agentState(
  session: Pick<AgentSession, "last_output_at">,
  now: number,
  flaggedForAttention: boolean,
): AgentState {
  if (flaggedForAttention) return "needs-attention";
  return now - session.last_output_at < WORKING_WINDOW_MS ? "working" : "idle";
}

/** Lower sorts first: needs-attention, then working, then watching, idle, then plain shells. */
const STATE_RANK: Record<AgentState | "shell", number> = {
  "needs-attention": 0,
  working: 1,
  watching: 2,
  idle: 3,
  shell: 4,
};

export function sessionRank(state: AgentState | "shell"): number {
  return STATE_RANK[state];
}

/** The state shown on a session's dot: agents get a state, plain shells don't — unless the
 *  shell is running a watcher or polling script, which shows as `watching` too.
 *  `watching` outranks the output-cadence states but not a needs-you flag. */
export function sessionDotState(
  session: Pick<AgentSession, "id" | "cli" | "last_output_at" | "is_agent">,
  now: number,
  flaggedForAttention: boolean,
  watching: Record<number, true> = {},
): AgentState | "shell" {
  if (!isAgentSession(session)) return watching[session.id] ? "watching" : "shell";
  if (flaggedForAttention) return "needs-attention";
  if (watching[session.id]) return "watching";
  return agentState(session, now, false);
}

export interface RankedSession {
  session: AgentSession;
  state: AgentState | "shell";
}

/** Running sessions, needs-attention first, then working, watching, idle and plain shells (stable within a state). */
export function rankRunningSessions(
  sessions: AgentSession[],
  now: number,
  attention: Record<number, true>,
  watching: Record<number, true> = {},
): RankedSession[] {
  return sessions
    .filter((s) => s.status === "running")
    .map((session) => ({
      session,
      state: sessionDotState(session, now, Boolean(attention[session.id]), watching),
    }))
    .sort((a, b) => sessionRank(a.state) - sessionRank(b.state));
}
