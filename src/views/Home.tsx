//! Home — bento overview (default mode).
//! Sections: Bookmarked → Folders (per-root tracker/agent config) → Agents → Board → Stats.
import { EmptyState } from "@/shell/EmptyState";
import { rescanAndRefresh } from "@/lib/rootsRefresh";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ThemedMark } from "@/shell/ThemedMark";
import { ChevronDown, ChevronRight, Plus, Search, X, Zap } from "@/shell/icons";
import { api, type ProjectInfo, type RootConfig } from "@/lib/tauri";
import { useTerp } from "@/store";
import { BentoCard, Spinner } from "@/shell/BentoCard";
import { AddRootButton } from "@/shell/AddRootButton";
import { HomeOverview } from "@/views/HomeOverview";
import { HomeQuickActions } from "@/views/HomeQuickActions";
import { HomeLoading } from "@/views/HomeLoading";
import { openProject } from "@/lib/openProject";
import { AgentTile } from "@/shell/AgentTile";
import { HomeWorktrees } from "@/views/HomeWorktrees";
import { HomePrs } from "@/views/HomePrs";
import { AgentLogo } from "@/shell/AgentLogo";
import { describeCounts } from "@/lib/projectCounts";
import {
  arrangeProjects,
  DEFAULT_PROJECT_VIEW,
  isFiltering,
  matchesView,
  type ProjectView,
  sortBookmarked,
} from "@/lib/projectView";
import { ProjectFilterBar } from "@/views/HomeProjectFilter";
import { BookmarkToggle, ProjectRow } from "@/views/HomeProjectRow";
import { SessionCounts } from "@/views/HomeSessionCounts";
import { HomeSessionLanes } from "@/views/HomeSessionLanes";
import { buildSessionLanes } from "@/lib/sessionLanes";
import { StopAllButton } from "@/views/HomeStopAll";
import { goIntoSession } from "@/lib/goIntoSession";
import { killSessionWithConfirmation } from "@/lib/sessionActions";
import { shortcutLabelFor } from "@/lib/shortcut";
import { agentDisplayName } from "@/lib/agentCatalog";
import { availableAgents, openWithAgents, useAgentDetection } from "@/lib/agentDetection";
import { agentForProject, agentForRoot } from "@/lib/agents";

const TRACKERS = ["linear", "azure-devops", "github"];

/** Most columns the Sessions card ever shows. */
const MAX_AGENT_COLS = 4;

/** At most this many configured folders get their own one-click button in the
 *  Sessions card header; more than that falls back to a single picker. */
const MAX_ROOT_BUTTONS = 6;

/** Sessions-card header: one-click "new session in this folder" button. */
const newSessionBtn =
  "inline-flex items-center gap-1 px-2 h-6 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors disabled:opacity-50";

/** Number of columns used by the Sessions card at the current width. */
function useAgentCols(): number {
  const calc = () =>
    typeof window === "undefined"
      ? MAX_AGENT_COLS
      : window.innerWidth < 700
        ? 1
        : window.innerWidth < 1050
          ? 2
          : window.innerWidth < 1250
            ? 3
            : MAX_AGENT_COLS;
  const [cols, setCols] = useState(calc);
  useEffect(() => {
    const onResize = () => setCols(calc());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return cols;
}

/** Rows of project lanes shown before "Show all projects". */
const LANE_ROWS = 2;
/** Never fewer lanes than this before "Show all projects", even in one column. */
const MIN_LANES = 4;
/** Lanes are wider than the old rows: half as many columns, at least one. */
const laneCols = (agentCols: number) => Math.max(1, Math.ceil(agentCols / 2));

const selectCls =
  "bg-panel2 border border-border rounded-sm text-[13px] text-muted px-2 py-1 hover:border-border-strong outline-none";

/** Extra CLI args for the folder's planning agent (commits on Enter/blur). */
function ArgsInput({
  value,
  agent,
  onCommit,
}: {
  value: string;
  agent: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className="bg-panel2 border border-border rounded-sm text-[13px] text-muted px-2 py-1 hover:border-border-strong focus:border-accent/50 outline-none w-[130px] mono"
      value={draft}
      placeholder={agent ? "agent args…" : "args"}
      title="Extra CLI args passed to this folder's agent (e.g. --model opus)"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() !== value.trim()) onCommit(draft.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function Home() {
  const {
    setProjects,
    selectProject,
    selectRoot,
    bookmarks,
    setBookmarks,
    setFocusTab,
    setFocusSessionId,
    setMode,
    attentionSessionIds,
    watchingSessionIds,
    shortcutBindings,
  } = useTerp();
  const qc = useQueryClient();
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [expandedList, setExpandedList] = useState<Record<string, boolean>>({});
  const [projectView, setProjectView] = useState<ProjectView>(DEFAULT_PROJECT_VIEW);
  const [agentsExpanded, setAgentsExpanded] = useState(false);
  const agentCols = useAgentCols();
  // Worktree → main project, so a worktree session joins its project's lane (shared with the Worktrees card).
  const { data: worktrees } = useQuery({
    queryKey: ["allWorktrees"],
    queryFn: api.allWorktrees,
    staleTime: 30_000,
  });

  const { data: scan, isLoading: scanLoading } = useQuery({
    queryKey: ["scan"],
    queryFn: api.scanProjects,
    refetchInterval: 8000,
  });
  const { data: cfg, isLoading: cfgLoading } = useQuery({
    queryKey: ["config"],
    queryFn: api.getConfig,
  });
  const { data: detectedAgents } = useAgentDetection();
  const agentChoices = availableAgents(cfg, detectedAgents);
  const openWithAgentChoices = openWithAgents(cfg, detectedAgents);
  const { data: sessions, isLoading: sessionsLoading } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 3000,
  });
  const runningSessionIds = (sessions ?? []).filter((s) => s.status === "running").map((s) => s.id);
  const stopAllSessions = () => {
    const running = (sessions ?? []).filter((session) => session.status === "running");
    void Promise.all(
      running.map((session) =>
        killSessionWithConfirmation(session, {
          // StopAllButton already asked for a second click.
          confirm: () => true,
          onKilled: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
        }),
      ),
    );
  };
  const {
    data: boards,
    isLoading: boardsLoading,
    isFetching: boardsFetching,
  } = useQuery({
    queryKey: ["boards"],
    queryFn: api.listBoards,
    refetchInterval: 5000,
  });
  const { data: savedBookmarks, isLoading: bookmarksLoading } = useQuery({
    queryKey: ["bookmarks"],
    queryFn: api.getBookmarks,
  });

  // Hydrate bookmarks from the backend once.
  useEffect(() => {
    if (savedBookmarks) setBookmarks(savedBookmarks);
  }, [savedBookmarks, setBookmarks]);

  const projects: ProjectInfo[] = scan?.projects ?? [];
  // Render-phase store writes thrash React; sync in an effect instead.
  useEffect(() => {
    if (scan) setProjects(projects);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan]);

  const persistBookmarks = (next: string[]) => {
    setBookmarks(next);
    api.setBookmarks(next).catch(() => {});
    qc.setQueryData(["bookmarks"], next);
  };
  const onToggleBookmark = (path: string) => {
    const cur = bookmarks;
    const next = cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path];
    persistBookmarks(next);
  };

  const bookmarked = sortBookmarked(
    bookmarks
      .map((path) => projects.find((p) => p.path === path))
      // A pinned worktree stays visible: pinning it was an explicit choice.
      .filter((p): p is ProjectInfo => !!p && matchesView(p, { ...projectView, showWorktrees: true })),
    cfg,
  );
  // Bookmarked folder roots.
  const bookmarkedRoots = bookmarks.filter(
    (path) => projects.some((p) => p.root === path) && !projects.some((p) => p.path === path),
  );

  // Group projects by absolute root path, then match each root to its config key.
  const byRoot = new Map<string, ProjectInfo[]>();
  for (const p of projects) {
    const list = byRoot.get(p.root) ?? [];
    list.push(p);
    byRoot.set(p.root, list);
  }
  const rootKeys = Object.keys(cfg?.roots ?? {});
  // Display order: config order, then any roots found on disk but not configured.
  const rootEntries: { key: string; abs: string; config: RootConfig | null; projects: ProjectInfo[] }[] = [];
  const seenRoots = new Set<string>();
  for (const key of rootKeys) {
    const suffix = key.replace(/^~\//, "");
    const match = [...byRoot.keys()].find((abs) => abs.endsWith(suffix));
    if (match) seenRoots.add(match);
    rootEntries.push({
      key,
      abs: match ?? key,
      config: cfg!.roots[key],
      projects: match ? arrangeProjects(byRoot.get(match)!, projectView) : [],
    });
  }
  for (const abs of byRoot.keys()) {
    if (!seenRoots.has(abs)) {
      rootEntries.push({
        key: abs,
        abs,
        config: null,
        projects: arrangeProjects(byRoot.get(abs)!, projectView),
      });
    }
  }

  const filtering = isFiltering(projectView);
  const visibleEntries = filtering ? rootEntries.filter((entry) => entry.projects.length > 0) : rootEntries;

  // "Open a session in this folder root" — spawns a shell in the root dir and
  // jumps straight into Sessions of that root (root scoped).
  const openRootSession = (abs: string) => {
    selectRoot(abs);
    api
      .spawnAgent("zsh", abs, ["-l"])
      .then((id) => {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      })
      .catch((e) => pushToast(`Could not open session in ${abs}: ${String(e)}`, "error"));
  };

  const { pushToast } = useTerp();

  // Quick "New session" in the Sessions card header: the folder picked there
  // (defaults to the first configured root) starts its configured agent.
  const [newSessionRoot, setNewSessionRoot] = useState("");
  useEffect(() => {
    if (!newSessionRoot && rootKeys.length > 0) setNewSessionRoot(rootKeys[0]);
  }, [newSessionRoot, rootKeys]);

  /** Start a new session with the given folder's configured default agent, then jump to it. */
  const startNewSession = async (pick?: string) => {
    const key = pick || newSessionRoot || rootKeys[0];
    if (!key) return;
    const entry = cfg?.roots[key];
    const agent = entry?.agent ?? "claude";
    const args = entry?.args?.trim().split(/\s+/).filter(Boolean) ?? [];
    try {
      const abs = await api.expandRootPath(key);
      if (!abs) throw new Error(`cannot expand folder ${key}`);
      const id = await api.spawnAgent(agent, abs, args);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      selectRoot(abs);
      setFocusSessionId(id);
      setFocusTab("sessions");
      setMode("focus");
      pushToast(`Started ${agentDisplayName(agent)} in ${key}`, "ok");
    } catch (e) {
      pushToast(`Could not start ${agent}: ${String(e)}`, "error");
    }
  };

  /** Start a new agent session (the project's/folder's configured agent) in
   *  `dir` and jump straight into its Sessions tab. */
  const startAgentSession = (dir: string, agent: string, project?: ProjectInfo | null) => {
    api
      .spawnAgent(agent, dir, [])
      .then((id) => {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        if (project) selectProject(project);
        else selectRoot(dir);
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      })
      .catch((e) => pushToast(`Could not start ${agent}: ${String(e)}`, "error"));
  };
  const updateRoot = async (
    key: string,
    tracker: string | null,
    agent: string | null,
    args: string | null,
  ) => {
    try {
      await api.setRoot(key, tracker, agent, args);
      await rescanAndRefresh(qc);
      pushToast(`Updated ${key}`, "ok");
    } catch (e) {
      pushToast(`Could not save ${key}: ${String(e)}`, "error");
    }
  };

  // First load: one spinner for the whole page instead of one per card.
  if (scanLoading || cfgLoading) return <HomeLoading />;

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden p-3 sm:p-4 lg:p-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full max-w-[1600px] mx-auto">
        <div className="md:col-span-2 flex items-center gap-3 flex-wrap">
          <ThemedMark scene="village" size={48} title="Terp" />
          <div className="min-w-0">
            <h1 className="text-[20px] font-bold leading-none text-text">Home</h1>
            <div className="text-[13.5px] text-faint">Your calm spot above the swarm.</div>
          </div>
          {/* Search — drives the shared projectView.query, so Bookmarked, Folders and
              their filter bars all stay in sync. */}
          <div className="relative ml-auto flex-1 min-w-[180px] max-w-[360px]">
            <Search
              size={13}
              className="absolute left-2 top-1/2 -translate-y-1/2 text-faint pointer-events-none"
            />
            <input
              className="w-full h-8 pl-7 pr-7 rounded-sm border border-border bg-panel2 text-[13px] text-text outline-none focus:border-accent/60"
              placeholder="Search projects by name, stack or branch…"
              value={projectView.query}
              onChange={(e) => setProjectView({ ...projectView, query: e.target.value })}
            />
            {projectView.query && (
              <button
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-faint hover:text-text"
                title="Clear the search"
                onClick={() => setProjectView({ ...projectView, query: "" })}
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
        {/* Sessions — first thing you see: what is running and what needs you */}
        <BentoCard
          title="Sessions"
          tutorialId="sessions"
          className="md:col-span-2 min-w-0"
          loading={sessionsLoading}
          action={
            <span className="flex items-center gap-3">
              {rootKeys.length > 0 && rootKeys.length <= MAX_ROOT_BUTTONS ? (
                // One button per folder: instantly starts that folder's configured agent.
                rootKeys.map((k) => {
                  const agent = cfg?.roots[k]?.agent ?? "claude";
                  return (
                    <button
                      key={k}
                      className={newSessionBtn}
                      title={`Start a new session in ${k} with ${agentDisplayName(agent)}`}
                      onClick={() => void startNewSession(k)}
                    >
                      <AgentLogo agent={agent} size={12} />
                      {k}
                    </button>
                  );
                })
              ) : (
                <>
                  <select
                    className="bg-panel2 border border-border rounded-sm text-[12px] text-muted px-1 py-0.5 max-w-[150px] outline-none hover:border-border-strong"
                    value={newSessionRoot}
                    title="Folder for the new session — its configured agent starts there"
                    onChange={(e) => setNewSessionRoot(e.target.value)}
                  >
                    {rootKeys.length === 0 && <option value="">no folders configured</option>}
                    {rootKeys.map((k) => (
                      <option key={k} value={k}>
                        {k} · {cfg?.roots[k]?.agent ?? "claude"}
                      </option>
                    ))}
                  </select>
                  <button
                    className={newSessionBtn}
                    disabled={!newSessionRoot}
                    title={`Start a new session with the folder's configured agent (${cfg?.roots[newSessionRoot]?.agent ?? "claude"})`}
                    onClick={() => void startNewSession()}
                  >
                    <Plus size={12} /> New session
                  </button>
                </>
              )}
              <SessionCounts
                sessions={sessions ?? []}
                attention={attentionSessionIds}
                watching={watchingSessionIds}
              />
              <StopAllButton count={runningSessionIds.length} onStopAll={stopAllSessions} />
            </span>
          }
        >
          {sessionsLoading ? (
            <ul className="space-y-1.5">
              {Array.from({ length: 2 }).map((_, i) => (
                <li key={i} className="flex items-center gap-2 px-0.5">
                  <Spinner size={11} />
                  <div className="h-2.5 w-40 rounded bg-panel2 animate-pulse" />
                </li>
              ))}
            </ul>
          ) : (
            (() => {
              // Running sessions grouped into project lanes (see lib/sessionLanes.ts).
              const now = Date.now();
              if (!(sessions ?? []).some((s) => s.status === "running")) {
                return (
                  <EmptyState state="empty" className="py-1">
                    No sessions running — start one from a folder or project below.
                  </EmptyState>
                );
              }
              const lanes = buildSessionLanes(
                sessions ?? [],
                projects,
                worktrees ?? [],
                now,
                attentionSessionIds,
                watchingSessionIds,
              );
              // At most LANE_ROWS rows of lanes, but never hide a lane that needs you
              // (they sort first, so the hidden ones are always calm).
              const capacity = Math.max(
                MIN_LANES,
                laneCols(agentCols) * LANE_ROWS,
                lanes.filter((l) => l.needsYou).length,
              );
              const shown = agentsExpanded ? lanes : lanes.slice(0, capacity);
              return (
                <>
                  <HomeSessionLanes
                    lanes={shown}
                    cols={laneCols(agentCols)}
                    agentFor={(lane) =>
                      lane.project ? agentForProject(cfg, lane.project) : agentForRoot(cfg, lane.root ?? "")
                    }
                    onGoInto={goIntoSession}
                    onStop={(s) => {
                      void killSessionWithConfirmation(s, {
                        onKilled: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
                      });
                    }}
                    onOpenLane={(lane) =>
                      lane.project ? selectProject(lane.project) : selectRoot(lane.root ?? "")
                    }
                    onNewSession={(lane) =>
                      lane.project
                        ? startAgentSession(
                            lane.project.path,
                            agentForProject(cfg, lane.project),
                            lane.project,
                          )
                        : startAgentSession(lane.root ?? "", agentForRoot(cfg, lane.root ?? ""))
                    }
                  />
                  {lanes.length > capacity && (
                    <button
                      className="mt-2.5 inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline"
                      onClick={() => setAgentsExpanded((v) => !v)}
                    >
                      {agentsExpanded ? (
                        <>Show less</>
                      ) : (
                        <>
                          Show all projects{" "}
                          <span className="text-faint">({lanes.length - capacity} more)</span>
                        </>
                      )}
                    </button>
                  )}
                </>
              );
            })()
          )}
        </BentoCard>

        {/* Overview · Needs attention · Quick actions · Folders · Board mini, then Recent activity · Worktrees · Stacks */}
        <HomeOverview
          projects={projects}
          scanLoading={scanLoading}
          worktrees={<HomeWorktrees projects={projects} />}
          afterAttention={
            <>
              {/* Quick actions — next to Needs attention */}
              <BentoCard title="Quick actions" tutorialId="quick-actions" className="min-w-0">
                <HomeQuickActions projects={projects} />
              </BentoCard>

              {/* Pull requests — open PRs across projects, with bot-PR fix buttons */}
              <HomePrs projects={projects} />

              {/* Bookmarked projects */}
              <BentoCard
                title="Bookmarked"
                className="md:col-span-2 min-w-0"
                loading={scanLoading || bookmarksLoading}
                action={
                  <span className="text-[12.5px] text-dim">
                    {bookmarked.length + bookmarkedRoots.length} of {describeCounts(projects)}
                    {bookmarkedRoots.length > 0
                      ? ` · ${bookmarkedRoots.length} folder${bookmarkedRoots.length === 1 ? "" : "s"}`
                      : ""}
                  </span>
                }
              >
                {!scanLoading && !bookmarksLoading && bookmarks.length > 0 && (
                  <ProjectFilterBar view={projectView} onChange={setProjectView} />
                )}
                {scanLoading || bookmarksLoading ? (
                  <div className="grid grid-cols-1 min-[560px]:grid-cols-2 min-[1050px]:grid-cols-3 min-[1500px]:grid-cols-4 gap-x-3 gap-y-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="flex items-center gap-2 px-1.5 py-1">
                        <Spinner size={11} />
                        <div className="h-2.5 flex-1 rounded bg-panel2 animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : bookmarked.length === 0 && bookmarkedRoots.length === 0 ? (
                  <p className="text-dim text-[14px] py-1">
                    {bookmarks.length > 0
                      ? "No bookmarked project matches these filters."
                      : "Hover a project or folder in Folders and click its bookmark to pin it here for quick access."}
                  </p>
                ) : (
                  <>
                    {bookmarkedRoots.length > 0 && (
                      <div>
                        <div className="text-[12px] uppercase tracking-wide text-faint mb-1.5">Folders</div>
                        <div className="grid grid-cols-1 min-[560px]:grid-cols-2 min-[1050px]:grid-cols-3 min-[1500px]:grid-cols-4 gap-x-3 gap-y-2">
                          {bookmarkedRoots.map((abs) => {
                            const label = abs.replace(/^\/Users\/[^/]+/, "~");
                            const countsLabel = describeCounts(projects.filter((p) => p.root === abs));
                            return (
                              <button
                                key={abs}
                                className="group/name flex items-stretch min-w-0 min-h-[64px] text-left overflow-hidden rounded-md bg-panel2/30 border border-border/70 hover:bg-panel2 hover:border-border-strong hover:shadow-sm transition-colors"
                                title={`Open a shell session in ${abs}`}
                                onClick={() => openRootSession(abs)}
                              >
                                <AgentTile
                                  agent={cfg ? agentForRoot(cfg, abs) : null}
                                  agents={openWithAgentChoices}
                                  title={`New ${agentForRoot(cfg, abs)} session in ${label} — click to start it now`}
                                  onStart={(nextAgent) =>
                                    startAgentSession(abs, nextAgent ?? agentForRoot(cfg, abs))
                                  }
                                />
                                <span className="flex flex-col justify-center gap-1.5 flex-1 min-w-0 px-3 py-2">
                                  <span className="flex items-center gap-2.5 min-w-0">
                                    <span className="mono text-[16px] font-semibold text-text truncate group-hover/name:underline underline-offset-4 decoration-accent/70">
                                      {label}
                                    </span>
                                    <BookmarkToggle
                                      what="folder"
                                      bookmarked
                                      onToggle={() => onToggleBookmark(abs)}
                                    />
                                  </span>
                                  <span className="text-[12px] text-faint">Folder · {countsLabel}</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {bookmarkedRoots.length > 0 && bookmarked.length > 0 && (
                      <div className="border-t border-border-strong my-4" />
                    )}
                    {bookmarked.length > 0 && (
                      <div>
                        {bookmarkedRoots.length > 0 && (
                          <div className="text-[12px] uppercase tracking-wide text-faint mb-1.5">
                            Projects
                          </div>
                        )}
                        <div className="grid grid-cols-1 min-[560px]:grid-cols-2 min-[1050px]:grid-cols-3 min-[1500px]:grid-cols-4 gap-x-3 gap-y-2">
                          {bookmarked.map((p) => (
                            <ProjectRow
                              key={p.path}
                              p={p}
                              agent={cfg ? agentForProject(cfg, p) : null}
                              agents={openWithAgentChoices}
                              bookmarked
                              onToggleBookmark={() => onToggleBookmark(p.path)}
                              onOpen={() => openProject(p, "settings")}
                              onOpenSessions={() => openProject(p, "sessions")}
                              onStartAgent={(nextAgent) =>
                                startAgentSession(p.path, nextAgent ?? agentForProject(cfg, p), p)
                              }
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </BentoCard>

              {/* Folders — roots with per-folder tracker/agent config */}
              <BentoCard
                title="Folders"
                tutorialId="folders"
                className="md:col-span-2 min-w-0"
                action={<AddRootButton compact />}
              >
                {rootEntries.length === 0 ? (
                  <div className="py-2 flex flex-col items-start gap-2">
                    <EmptyState state="empty" size={48}>
                      No folders yet — add a directory that contains git projects.
                    </EmptyState>
                    <AddRootButton />
                  </div>
                ) : (
                  <>
                    {/* Folder-root chips: click → open a shell session in that folder root. Bookmarked
                folders get an amber outline; the bookmark itself is toggled in the folder header below. */}
                    <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
                      {rootEntries.map(({ key, abs }) => {
                        const bookmarkedFolder = bookmarks.includes(abs);
                        const label =
                          key.replace(/^~\//, "") === key ? key.replace(/^\/Users\/[^/]+/, "~") : key;
                        return (
                          <span
                            key={`chip-${abs}`}
                            className={`inline-flex items-center rounded-full border transition-colors ${
                              bookmarkedFolder
                                ? "border-warn/50 bg-warn/10"
                                : "border-border bg-panel2/50 hover:border-accent/40"
                            }`}
                          >
                            <button
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[13px] text-text2 hover:text-accent"
                              title={`Open a shell session in ${abs}`}
                              onClick={() => openRootSession(abs)}
                            >
                              <AgentLogo
                                agent={cfg ? agentForRoot(cfg, abs) : null}
                                size={14}
                                className="shrink-0"
                              />
                              <span className="mono truncate">{label}</span>
                            </button>
                          </span>
                        );
                      })}
                    </div>
                    <ProjectFilterBar view={projectView} onChange={setProjectView} />
                    {filtering && visibleEntries.length === 0 && (
                      <p className="text-dim text-[13.5px] py-1">No project matches these filters.</p>
                    )}
                    <ul className="space-y-3">
                      {visibleEntries.map(({ key, abs, config, projects: list }) => {
                        const open = expandedFolders[key] ?? true;
                        const showAll = expandedList[key] ?? false;
                        const shown = showAll ? list : list.slice(0, 8);
                        return (
                          <li key={key} className="rounded-sm border border-border bg-panel2/40">
                            <div className="flex items-center gap-2 px-2.5 py-2 flex-wrap">
                              <button
                                className="group/name flex items-center gap-1.5 text-left min-w-0"
                                onClick={() =>
                                  setExpandedFolders((e) => ({ ...e, [key]: !(e[key] ?? true) }))
                                }
                              >
                                <ChevronRight
                                  size={14}
                                  className={`text-faint transition-transform ${open ? "rotate-90" : ""}`}
                                />
                                <AgentLogo
                                  agent={cfg ? agentForRoot(cfg, abs) : null}
                                  size={16}
                                  className="shrink-0"
                                />
                                <span className="mono text-[16px] font-semibold text-text truncate">
                                  {key}
                                </span>
                                <BookmarkToggle
                                  what="folder"
                                  bookmarked={bookmarks.includes(abs)}
                                  onToggle={() => onToggleBookmark(abs)}
                                />
                                <span className="text-faint text-[13px]">{describeCounts(list)}</span>
                              </button>
                              <span className="ml-auto flex items-center gap-1.5 flex-wrap">
                                <span className="text-[12px] uppercase tracking-wide text-faint hidden min-[700px]:inline">
                                  tracker
                                </span>
                                <select
                                  className={selectCls}
                                  value={config?.tracker ?? ""}
                                  title="Tracker for tickets in this folder"
                                  onChange={(e) =>
                                    updateRoot(
                                      key,
                                      e.target.value || null,
                                      config?.agent ?? null,
                                      config?.args ?? null,
                                    )
                                  }
                                >
                                  <option value="">no tracker</option>
                                  {TRACKERS.map((t) => (
                                    <option key={t} value={t}>
                                      {t}
                                    </option>
                                  ))}
                                </select>
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    role="button"
                                    tabIndex={-1}
                                    className="shrink-0 inline-flex items-center justify-center p-1 rounded-md bg-accent-soft border border-accent/40 text-accent hover:bg-accent hover:text-bg hover:border-accent active:translate-y-px transition-colors cursor-pointer"
                                    title={`New ${config?.agent ?? "agent"} session in ${key} — click to start it now`}
                                    onClick={() =>
                                      startAgentSession(
                                        abs,
                                        agentForRoot(cfg, abs) || config?.agent || "claude",
                                      )
                                    }
                                  >
                                    <AgentLogo agent={config?.agent} size={14} />
                                  </span>
                                  <select
                                    className={selectCls}
                                    value={config?.agent ?? ""}
                                    title="Planning agent for this folder"
                                    onChange={(e) =>
                                      updateRoot(
                                        key,
                                        config?.tracker ?? null,
                                        e.target.value || null,
                                        config?.args ?? null,
                                      )
                                    }
                                  >
                                    <option value="">no agent</option>
                                    {config?.agent && !agentChoices.includes(config.agent) && (
                                      <option value={config.agent} disabled>
                                        {config.agent} (not detected)
                                      </option>
                                    )}
                                    {agentChoices.map((a) => (
                                      <option key={a} value={a}>
                                        {a}
                                      </option>
                                    ))}
                                  </select>
                                </span>
                                <ArgsInput
                                  value={config?.args ?? ""}
                                  agent={config?.agent ?? ""}
                                  onCommit={(v) =>
                                    updateRoot(key, config?.tracker ?? null, config?.agent ?? null, v || null)
                                  }
                                />
                              </span>
                            </div>
                            {open && (
                              <div className="px-2 pb-2 pt-0.5">
                                {list.length === 0 ? (
                                  <EmptyState className="px-1">No git projects in this folder.</EmptyState>
                                ) : (
                                  <div className="grid grid-cols-1 min-[560px]:grid-cols-2 min-[1050px]:grid-cols-3 min-[1500px]:grid-cols-4 gap-x-3 gap-y-2">
                                    {shown.map((p) => (
                                      <ProjectRow
                                        key={p.path}
                                        p={p}
                                        agent={cfg ? agentForProject(cfg, p) : null}
                                        agents={openWithAgentChoices}
                                        bookmarked={bookmarks.includes(p.path)}
                                        onToggleBookmark={() => onToggleBookmark(p.path)}
                                        onOpen={() => openProject(p, "settings")}
                                        onOpenSessions={() => openProject(p, "sessions")}
                                        onStartAgent={(nextAgent) =>
                                          startAgentSession(p.path, nextAgent ?? agentForProject(cfg, p), p)
                                        }
                                      />
                                    ))}
                                  </div>
                                )}
                                {list.length > 8 && (
                                  <button
                                    className="mt-2 inline-flex items-center gap-1.5 text-[13.5px] text-accent hover:underline"
                                    onClick={() => setExpandedList((e) => ({ ...e, [key]: !showAll }))}
                                  >
                                    <ChevronDown
                                      size={13}
                                      className={`transition-transform ${showAll ? "rotate-180" : ""}`}
                                    />
                                    {showAll ? "Show fewer" : `Show all ${list.length}`}
                                  </button>
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
                <p className="text-[13px] text-dim mt-3">
                  Per-folder tracker + planning agent — also editable in Settings (
                  {shortcutLabelFor("settings", shortcutBindings)}). Changes apply immediately.
                </p>
              </BentoCard>

              {/* Board mini — only shown when the optional swrm integration is on */}
              {(cfgLoading || cfg?.integrations?.swrm) && (
                <BentoCard title="Board mini" loading={boardsLoading || boardsFetching}>
                  {boardsLoading || cfgLoading ? (
                    <div className="flex items-center gap-2 py-1">
                      <Spinner size={11} />
                      <div className="h-2.5 w-32 rounded bg-panel2 animate-pulse" />
                    </div>
                  ) : (boards ?? []).length === 0 ? (
                    <p className="text-dim text-[14px]">No swrm boards registered.</p>
                  ) : (
                    <ul className="space-y-1">
                      {(boards ?? []).slice(0, 5).map((b) => (
                        <li key={b.path} className="flex items-center gap-2 text-[14px] text-muted py-1">
                          <Zap size={14} className="text-accent" />
                          <span className="truncate">{b.name}</span>
                          <span className="text-faint ml-auto">{b.cards.length} cards</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </BentoCard>
              )}
            </>
          }
        />
      </div>
    </div>
  );
}
