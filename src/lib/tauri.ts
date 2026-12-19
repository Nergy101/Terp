//! Typed wrappers around Tauri commands.
import { trackBusy } from "@/lib/busy";
import { Channel, invoke } from "@tauri-apps/api/core";

export const SESSION_SPAWNED_EVENT = "terp:session-spawned";

const pendingSpawnedSessions: number[] = [];

/** Consume spawn notifications even when Sessions was unmounted at spawn time. */
export function drainSpawnedSessions(): number[] {
  return pendingSpawnedSessions.splice(0, pendingSpawnedSessions.length);
}

export interface ProjectInfo {
  path: string;
  name: string;
  root: string;
  remote: string | null;
  branch: string | null;
  dirty: boolean;
  ahead: number;
  behind: number;
  last_commit: string | null;
  last_commit_ts: number | null;
  /** Newest commit or uncommitted file (unix seconds); absent on rows cached by older versions. */
  last_change_ts?: number | null;
  /** Primary (headline) stack. */
  stack: string | null;
  /** Every technology found, primary first. Empty for projects cached before multi-stack support. */
  stacks?: string[];
  /** A linked git worktree rather than a main checkout. */
  is_worktree?: boolean;
}

export interface ScanResult {
  projects: ProjectInfo[];
  scanned_roots: string[];
  missing_roots?: string[];
}

export interface WorktreeInfo {
  path: string;
  branch: string;
  head: string;
  dirty: boolean;
}

export interface CommitInfo {
  hash: string;
  short: string;
  subject: string;
  ts: number;
}

export interface SessionOutputChunk {
  seq: number;
  b64: string;
}
export interface SessionOutput {
  last_seq: number;
  chunks: SessionOutputChunk[];
}
export interface SessionScreen {
  last_seq: number;
  alternate: boolean;
  /** Base64-encoded formatted ANSI screen state. */
  contents: string;
}

export interface AgentSession {
  id: number;
  cli: string;
  /** False for shells; optional for compatibility with older cached sessions. */
  is_agent?: boolean | null;
  cwd: string;
  pid: number | null;
  started_at: number;
  status: "running" | "exited" | "killed";
  goal: string | null;
  /** Unix ms of the last PTY output (spawn time until the first chunk). */
  last_output_at: number;
  /** Claude conversation this session is pinned to; restarts resume exactly it. */
  conversation_id?: string | null;
  /** Explicit model flag supplied at spawn; absent means the agent default. */
  model?: string | null;
}

export interface PathCompletion {
  name: string;
  /** Full replacement for the typed path (directories end in "/"). */
  completion: string;
  is_dir: boolean;
}

export interface DiffFile {
  path: string;
  old_path: string | null;
  status:
    | "added"
    | "modified"
    | "deleted"
    | "renamed"
    | "copied"
    | "untracked"
    | "conflicted"
    | "typechange"
    | string;
  additions: number;
  deletions: number;
  untracked: boolean;
}

export interface DiffHunk {
  header: string;
  lines: string[];
}

export interface FileDiff {
  path: string;
  hunks: DiffHunk[];
}

export interface RepoDiff {
  base: string;
  base_sha: string | null;
  files: DiffFile[];
  error: string | null;
}

export interface BranchInfo {
  name: string;
  current: boolean;
  gone: boolean;
}

export interface HistoryEntry {
  cli: string;
  is_agent?: boolean | null;
  cwd: string;
  goal: string | null;
  started_at: number;
  /** Explicit model flag from the original spawn; null means the CLI default. */
  model: string | null;
  /** Stable external session ID retained for import deduplication. */
  external_id?: string | null;
  /** Agent CLI store this entry was imported from; absent for Terp-created history. */
  imported_from?: string | null;
}

export interface ImportAgentSessionsResult {
  found: number;
  imported: number;
  duplicates: number;
}

export interface WorktreeOverview {
  project: string;
  project_name: string;
  path: string;
  branch: string;
  dirty: boolean;
  /** Unix seconds of most recent activity (used to filter by age). */
  last_active: number;
}

export interface CommandPreset {
  id: string;
  /** The project directory, or the folder (workspace root) when `scope` is "folder". */
  project: string;
  label: string;
  /** Shell command, or the prompt text when `kind` is "prompt". */
  command: string;
  /** "command" (default) or "prompt" (start an agent CLI with the text). */
  kind?: "command" | "prompt" | null;
  /** Agent CLI for prompts; absent = the folder's configured agent. */
  agent?: string | null;
  /** "project" (default) or "folder" (every project in the workspace root). */
  scope?: "project" | "folder" | null;
}

export interface AgentTaskResult {
  session_id: number;
  agent: string;
  cwd: string;
  prompt: string;
}

export interface TicketResult {
  tracker: string;
  id: string;
  title: string;
  state: string;
  url: string | null;
  body: string | null;
  comments: string[];
}

export interface TrackersConfig {
  linear: { api_key: string | null };
}

export interface SavedSession {
  id: number;
  cli: string;
  is_agent?: boolean | null;
  cwd: string;
  goal: string | null;
  started_at: number;
  conversation_id?: string | null;
  model?: string | null;
}

export interface BoardCard {
  id: string;
  column: string;
  title: string;
  actor: string | null;
  labels: string[];
  parent: string | null;
  links: string[];
}

export interface SwrmBoard {
  path: string;
  name: string;
  cards: BoardCard[];
}

export interface RootConfig {
  tracker: string | null;
  agent: string | null;
  team: string | null;
  args: string | null;
}

export interface Integrations {
  swrm: boolean;
}

/** A project's own settings; `null` means "follow the root". */
export interface ProjectOverride {
  tracker: string | null;
  agent: string | null;
  args: string | null;
  /** Which `.ico` from the project to show as its logo: `null`/absent = auto-pick
   * the best candidate, `""` = none (use the agent icon), else an absolute path. */
  logo?: string | null;
}

/** One `.ico` file found in a project, best candidate first, with a PNG data-URL preview. */
export interface IconCandidate {
  /** Absolute path — the value stored in the project's `logo` override. */
  path: string;
  /** Path relative to the project root, for display. */
  rel: string;
  bytes: number;
  score: number;
  /** `data:image/png;base64,…` preview of the largest embedded frame. */
  data_url: string;
}

export interface TerpConfig {
  roots: Record<string, RootConfig>;
  /** False only for a fresh config that still needs first-run folder setup. */
  onboarding_completed?: boolean | null;
  /** False while the post-setup Home card tour is still pending. */
  tutorial_completed?: boolean | null;
  /** Per-project deviations from the root, keyed by the project's absolute path. */
  projects?: Record<string, ProjectOverride>;
  integrations: Integrations;
  trackers: TrackersConfig;
  /** Default CLI mode / permission policy per coding agent (e.g. vibe → smart-approve). */
  agent_modes?: Record<string, string>;
  /** Agents added from the extended CLI catalog (awesome-cli-coding-agents). */
  extra_agents?: string[];
  /** Explicit “Open with…” allowlist; null/undefined uses automatic detection. */
  open_with_agents?: string[] | null;
  /** Optional executable overrides, keyed by agent ID. */
  agent_executables?: Record<string, string>;
  /** Named multi-agent workflows (sequences and races). */
  workflows?: WorkflowDef[];
  /** Extra environment variables per agent CLI (`[agent_env.<agent>]`). */
  agent_env?: Record<string, Record<string, string>>;
}

export type WorkflowKind = "sequence" | "race";
export type Advance = "gate" | "auto";

export interface WorkflowStepDef {
  role: string;
  agent?: string | null;
  fan_out_agents?: string[];
  prompt?: string | null;
  advance?: Advance | null;
  mode?: string | null;
  args?: string | null;
  verify?: string | null;
  on_fail?: string | null;
  retry_prompt?: string | null;
  timeout_mins?: number | null;
  idle_secs?: number | null;
  session?: string | null;
}

export interface WorkflowDef {
  name: string;
  description?: string | null;
  kind?: WorkflowKind | null;
  advance?: Advance | null;
  roots?: string[];
  steps?: WorkflowStepDef[];
  agents?: string[];
  prompt?: string | null;
}

export interface WorkflowStepRun {
  run_id: string;
  idx: number;
  group_idx: number;
  def_idx: number;
  role: string | null;
  agent: string;
  lane: string | null;
  session_id: number | null;
  conversation_id?: string | null;
  branch: string | null;
  worktree_path: string;
  baseline_head?: string | null;
  state: string;
  detail: string | null;
  verify_output?: string | null;
  verify_ok?: boolean | null;
  retried?: boolean;
  summary?: string | null;
  started_at: number | null;
  ended_at: number | null;
}

export interface WorkflowRun {
  id: string;
  workflow: string;
  kind: string;
  state: string;
  project_path: string;
  root_key?: string | null;
  branch: string;
  worktree_path: string;
  base_branch?: string | null;
  base_head?: string | null;
  winner_lane?: string | null;
  goal: string;
  ticket?: string | null;
  created_at: number;
  updated_at: number;
  steps: WorkflowStepRun[];
}

export interface WorkflowStepSummary {
  role: string;
  agent: string;
}

export interface WorkflowSummary {
  name: string;
  description: string | null;
  kind: string;
  advance: string;
  roots: string[];
  agents: string[];
  steps: WorkflowStepSummary[];
  error: string | null;
}

export interface StartWorkflowRequest {
  workflow: string;
  project_path: string;
  goal?: string | null;
  ticket?: string | null;
  root_key?: string | null;
}

export interface AgentModeOption {
  value: string;
  label: string;
}
export interface AgentModeDef {
  name: string;
  args: string;
}
export interface PrInfo {
  /** Project path (absolute). */
  repo: string;
  repo_name: string;
  number: number;
  title: string;
  author: string;
  /** "dependabot" | "renovate" when authored by a dependency bot. */
  bot: string | null;
  url: string;
  head_ref: string;
  base_ref: string;
  draft: boolean;
  /** MERGEABLE | CONFLICTING | UNKNOWN */
  mergeable: string;
  /** passing | failing | pending | none */
  checks: string;
  created_at: string;
  updated_at: string;
}

export interface AgentModesInfo {
  agent: string;
  choices: AgentModeOption[];
  /** User-defined modes for this agent (name + raw CLI args). */
  custom: AgentModeDef[];
}

export interface DetectedAgent {
  id: string;
  executable: string;
}

export interface PlanWorkResult {
  session_id: number;
  agent: string;
  cwd: string;
  prompt: string;
}

export interface BeginWorkResult {
  repo: string;
  number: string;
  branch: string;
  worktree_path: string;
  ticket_title: string | null;
  context_bundle: {
    ticket: string | null;
    comments: string[];
    linked_prs: string[];
    board_card: string | null;
    docs: string[];
    git_log: string[];
    status: string;
  };
  reused: boolean;
}

export interface CliStatus {
  bundled: string | null;
  install_dir: string;
  installed: boolean;
  up_to_date: boolean;
  on_path: boolean;
}

export interface DependencyStatus {
  binary: string;
  label: string;
  required: boolean;
  purpose: string;
  install_url: string;
  docs_url: string;
  installed: boolean;
  found: string[];
}

export interface KindCount {
  kind: string;
  count: number;
}

/** Log a usage event for the yearly Wrapped. Fire and forget: tracking must never break the UI. */
export function trackEvent(kind: string, meta?: Record<string, string>): void {
  invoke("track_event", { kind, meta }).catch(() => {});
}

export const api = {
  scanProjects: () => trackBusy(invoke<ScanResult>("scan_projects")),
  rescan: () => trackBusy(invoke<ScanResult>("rescan")),
  listCachedProjects: () => invoke<ProjectInfo[]>("list_cached_projects"),
  refreshProject: (path: string) => invoke<ProjectInfo | null>("refresh_project", { path }),
  /** Every `.ico` in a project, best candidate first, each with a PNG data-URL preview. */
  listProjectIcons: (path: string) => invoke<IconCandidate[]>("list_project_icons", { path }),
  projectLog: (path: string, n: number) => invoke<CommitInfo[]>("project_log", { path, n }),
  repoDiff: (path: string, base?: string) => invoke<RepoDiff>("repo_diff", { path, base: base ?? null }),
  fileDiff: (path: string, file: string, rev?: string) =>
    invoke<FileDiff>("file_diff", { path, file, rev: rev ?? null }),
  listWorktrees: (path: string) => invoke<WorktreeInfo[]>("list_worktrees", { path }),
  createWorktree: (path: string, branch: string) =>
    trackBusy(invoke<string>("create_worktree", { path, branch })),
  removeWorktree: (path: string, branch: string) =>
    trackBusy(invoke<void>("remove_worktree", { path, branch })),
  /** Which terminal the user is looking at (null = none); the backend never raises for it. */
  setWatchedSession: (id: number | null, windowFocused: boolean) =>
    invoke<void>("set_watched_session", { id, windowFocused }),
  /** Ids of the sessions that need the user right now (decided in the backend). */
  listAttention: () => invoke<number[]>("list_attention"),
  dismissAttention: (id: number) => invoke<void>("dismiss_attention", { id }),
  /** Do-not-disturb and AI-summary settings live in the backend so they hold with the window hidden. */
  setAlertPolicy: (doNotDisturb: boolean, aiSummaries: boolean) =>
    invoke<void>("set_alert_policy", { doNotDisturb, aiSummaries }),
  snoozeSession: (id: number, untilMs: number) => invoke<void>("snooze_session", { id, untilMs }),
  /** The bundled `terp` command-line tool: where it would go, and whether it is installed and on PATH. */
  /** Show these PNG bytes as the macOS Dock icon (null = the bundled mark). */
  setAppIcon: (png: number[] | null) => invoke<void>("set_app_icon", { png }),
  cliStatus: () => invoke<CliStatus>("cli_status"),
  installCli: () => invoke<CliStatus>("install_cli"),
  dependencyStatus: () => invoke<DependencyStatus[]>("dependency_status"),
  listSessions: () => invoke<AgentSession[]>("list_sessions"),
  spawnAgent: async (cli: string, cwd: string, args: string[], goal?: string): Promise<number> => {
    const id = await invoke<number>("spawn_agent", { cli, cwd, args, goal: goal ?? null });
    if (typeof window !== "undefined") {
      pendingSpawnedSessions.push(id);
      if (pendingSpawnedSessions.length > 20)
        pendingSpawnedSessions.splice(0, pendingSpawnedSessions.length - 20);
      window.dispatchEvent(new Event(SESSION_SPAWNED_EVENT));
    }
    return id;
  },
  renameSession: (id: number, title: string | null) => invoke<void>("rename_session", { id, title }),
  sessionWrite: (id: number, data: string) => invoke<void>("session_write", { id, data }),
  sessionOutput: (id: number) => invoke<SessionOutput | null>("session_output", { id }),
  sessionScreen: (id: number) => invoke<SessionScreen | null>("session_screen", { id }),
  /** Subscribe to raw binary PTY frames (`[0][u64 LE seq][bytes]` or `[1]` for exit). */
  sessionSubscribe: (id: number, onFrame: (frame: Uint8Array) => void): Promise<SessionOutput | null> => {
    const channel = new Channel<ArrayBuffer | Uint8Array | number[]>();
    channel.onmessage = (payload) => {
      if (payload instanceof Uint8Array) onFrame(payload);
      else if (payload instanceof ArrayBuffer) onFrame(new Uint8Array(payload));
      else if (Array.isArray(payload)) onFrame(new Uint8Array(payload));
    };
    return invoke<SessionOutput | null>("session_subscribe", { id, channel });
  },
  sessionResize: (id: number, rows: number, cols: number) =>
    invoke<void>("session_resize", { id, rows, cols }),
  killSession: (id: number) => invoke<void>("kill_session", { id }),
  openInTerminal: (path: string) => invoke<void>("open_in_terminal", { path }),
  revealInFileManager: (path: string) => invoke<void>("reveal_in_file_manager", { path }),
  openInEditor: (path: string, editor?: string) => invoke<void>("open_in_editor", { path, editor }),
  getConfigText: () => invoke<string>("get_config_text"),
  saveConfigText: (text: string) => invoke<void>("save_config_text", { text }),
  getConfig: () => invoke<TerpConfig>("get_config"),
  completeOnboarding: (folders: string[]) => invoke<void>("complete_onboarding", { folders }),
  completeTutorial: () => invoke<void>("complete_tutorial"),
  detectAgents: (agents: string[]) => invoke<DetectedAgent[]>("detect_agents", { agents }),
  setOpenWithAgents: (agents: string[] | null) => invoke<void>("set_open_with_agents", { agents }),
  expandRootPath: (key: string) => invoke<string | null>("expand_root_path", { key }),
  agentModeChoices: () => invoke<AgentModesInfo[]>("agent_mode_choices"),
  setAgentMode: (agent: string, mode: string | null) => invoke<void>("set_agent_mode", { agent, mode }),
  setAgentEnv: (agent: string, env: Record<string, string>) => invoke<void>("set_agent_env", { agent, env }),
  addExtraAgent: (agent: string, executable?: string | null) =>
    invoke<void>("add_extra_agent", { agent, executable: executable ?? null }),
  removeExtraAgent: (agent: string) => invoke<void>("remove_extra_agent", { agent }),
  setAgentExecutable: (agent: string, executable: string | null) =>
    invoke<void>("set_agent_executable", { agent, executable }),
  addAgentMode: (agent: string, name: string, args: string) =>
    invoke<void>("add_agent_mode", { agent, name, args }),
  removeAgentMode: (agent: string, name: string) => invoke<void>("remove_agent_mode", { agent, name }),
  setRoot: (path: string, tracker: string | null, agent: string | null, args?: string | null) =>
    invoke<void>("set_root", { path, tracker, agent, args: args ?? null }),
  setProjectOverride: (path: string, over: ProjectOverride) =>
    invoke<void>("set_project_override", { path, ...over }),
  removeRoot: (path: string) => invoke<void>("remove_root", { path }),
  listBoards: () => invoke<SwrmBoard[]>("list_boards"),
  fetchTicket: (repoPath: string, number: string, rootKey?: string) =>
    invoke<TicketResult>("fetch_ticket", { repoPath, number, rootKey: rootKey ?? null }),
  gitOp: (path: string, op: "fetch" | "pull" | "push" | "pull_rebase") =>
    trackBusy(invoke<string>("git_op", { path, op })),
  gitCommitAll: (path: string, message: string) =>
    trackBusy(invoke<string>("git_commit_all", { path, message })),
  gitBranches: (path: string) => invoke<BranchInfo[]>("git_branches", { path }),
  gitCheckout: (path: string, branch: string, create: boolean) =>
    trackBusy(invoke<string>("git_checkout", { path, branch, create })),
  gitCreatePr: (path: string) => invoke<string>("git_create_pr", { path }),
  sessionHistory: (cwd: string) => invoke<HistoryEntry[]>("session_history", { cwd }),
  allWorktrees: () => invoke<WorktreeOverview[]>("all_worktrees"),
  allHistory: () => invoke<HistoryEntry[]>("all_history"),
  importAgentSessions: () => invoke<ImportAgentSessionsResult>("import_agent_sessions"),
  clearHistory: () => invoke<void>("clear_history"),
  listPresets: () => invoke<CommandPreset[]>("list_presets"),
  setPresets: (presets: CommandPreset[]) => invoke<void>("set_presets", { presets }),
  statsEnabled: () => invoke<boolean>("stats_enabled"),
  setStatsEnabled: (enabled: boolean) => invoke<void>("set_stats_enabled", { enabled }),
  statsSummary: (year: number) => invoke<KindCount[]>("stats_summary", { year }),
  exportStats: (year: number, path: string) => invoke<number>("export_stats", { year, path }),
  wipeStats: () => invoke<void>("wipe_stats"),
  summarizeTerminal: (cli: string, kind: "question" | "title", screen: string) =>
    invoke<string>("summarize_terminal", { cli, kind, screen }),
  resumeConversation: (cli: string, cwd: string, conversationId: string, model?: string | null) =>
    invoke<number>("resume_conversation", { cli, cwd, conversationId, model: model ?? null }),
  resumeSession: (cli: string, cwd: string, fork: boolean, model?: string | null) =>
    invoke<number>("resume_session", { cli, cwd, fork, model: model ?? null }),
  setIntegration: (name: string, enabled: boolean) => invoke<void>("set_integration", { name, enabled }),
  beginWorkPlan: (repoPath: string, number: string) =>
    invoke<BeginWorkResult>("begin_work_plan", { repoPath, number }),
  listAllPrs: () => invoke<PrInfo[]>("list_all_prs"),
  mergePr: (path: string, number: number) => invoke<string>("merge_pr", { path, number }),
  runAgentPrompt: (cwd: string, prompt: string, agent?: string, goal?: string) =>
    trackBusy(
      invoke<AgentTaskResult>("run_agent_prompt", { cwd, prompt, agent: agent ?? null, goal: goal ?? null }),
    ),
  agentTask: (
    cwd: string,
    kind: "ask" | "decide" | "worktrees" | "prs",
    rootKey?: string,
    context?: string,
    agent?: string,
  ) =>
    invoke<AgentTaskResult>("agent_task", {
      cwd,
      kind,
      rootKey: rootKey ?? null,
      context: context ?? null,
      agent: agent ?? null,
    }),
  planWork: (repoPath: string, prompt: string, ticket?: string, rootKey?: string) =>
    invoke<PlanWorkResult>("plan_work", {
      repoPath,
      prompt,
      ticket: ticket ?? null,
      rootKey: rootKey ?? null,
    }),
  listWorkflows: (rootKey?: string) =>
    invoke<WorkflowSummary[]>("list_workflows", { rootKey: rootKey ?? null }),
  startWorkflow: (req: StartWorkflowRequest) =>
    invoke<WorkflowRun>("start_workflow", {
      workflow: req.workflow,
      projectPath: req.project_path,
      goal: req.goal ?? null,
      ticket: req.ticket ?? null,
      rootKey: req.root_key ?? null,
    }),
  listWorkflowRuns: (projectPath?: string) =>
    invoke<WorkflowRun[]>("list_workflow_runs", { projectPath: projectPath ?? null }),
  getWorkflowRun: (runId: string) => invoke<WorkflowRun>("get_workflow_run", { runId }),
  advanceWorkflow: (runId: string) => invoke<WorkflowRun>("advance_workflow", { runId }),
  skipWorkflowStep: (runId: string) => invoke<WorkflowRun>("skip_workflow_step", { runId }),
  resumeWorkflowStep: (runId: string) => invoke<WorkflowRun>("resume_workflow_step", { runId }),
  cancelWorkflow: (runId: string, kill = false) => invoke<WorkflowRun>("cancel_workflow", { runId, kill }),
  keepWorkflowLane: (runId: string, lane: string) =>
    invoke<WorkflowRun>("keep_workflow_lane", { runId, lane }),
  discardWorkflowLane: (runId: string, lane: string) =>
    invoke<WorkflowRun>("discard_workflow_lane", { runId, lane }),
  cherryPickWorkflow: (runId: string, lane: string) =>
    invoke<WorkflowRun>("cherry_pick_workflow", { runId, lane }),
  setWorkflows: (workflows: WorkflowDef[]) => invoke<void>("set_workflows", { workflows }),
  getBookmarks: () => invoke<string[]>("get_bookmarks"),
  setBookmarks: (paths: string[]) => invoke<void>("set_bookmarks", { paths }),
  completePath: (typed: string, base: string | null, dirsOnly: boolean) =>
    invoke<PathCompletion[]>("complete_path", { typed, base, dirsOnly }),
  getSavedSessions: () => invoke<SavedSession[]>("get_saved_sessions"),
  setSavedSessions: (sessions: SavedSession[]) => invoke<void>("set_saved_sessions", { sessions }),
};
