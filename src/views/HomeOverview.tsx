//! Home → Overview cards (no sub-tabs — each section is its own card):
//!   Overview (stat tiles) · Needs attention · Recent activity · Worktrees · Stacks
import { describeGitRepos } from "@/lib/gitRepos";
import { countProjects } from "@/lib/projectCounts";
import { openProject } from "@/lib/openProject";
import { timeAgo } from "@/lib/time";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Download,
  GitCompare,
  RotateCcw,
  Split,
  Trash2,
  TerminalSquare,
} from "@/shell/icons";
import { api, type ProjectInfo } from "@/lib/tauri";
import { useTerp } from "@/store";
import { AgentLogo } from "@/shell/AgentLogo";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { agentForProject, agentForRoot, isAgentSession } from "@/lib/agents";
import { agentDisplayName, agentsLabel } from "@/lib/agentCatalog";
import { BentoCard, Spinner } from "@/shell/BentoCard";
import { EmptyState } from "@/shell/EmptyState";
import { PendingDots, PendingIcon, usePending } from "@/shell/Pending";
import { StackLogo } from "@/shell/StackLogo";

const STACK_COLORS = [
  "#22d3ee", // cyan
  "#a78bfa", // violet
  "#34d399", // green
  "#fbbf24", // amber
  "#fb7185", // rose
  "#38bdf8", // sky
  "#f472b6", // pink
  "#4ade80", // lime
  "#f97316", // orange
  "#2dd4bf", // teal
  "#818cf8", // indigo
  "#e879f9", // fuchsia
];

interface StackSlice {
  name: string;
  n: number;
  pct: number;
  color: string;
}

/** Donut chart of stack counts (SVG, no deps). Shows percentage + count per slice. */
function StackDonut({ slices }: { slices: StackSlice[] }) {
  const r = 54;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg
      viewBox="0 0 160 160"
      className="w-[190px] h-[190px] shrink-0 -rotate-90"
      role="img"
      aria-label="Stack distribution"
    >
      <circle cx="80" cy="80" r={r} fill="none" stroke="var(--panel2)" strokeWidth="26" />
      {slices.map((sl) => {
        const len = (sl.pct / 100) * c;
        const dash = `${len} ${c - len}`;
        const el = (
          <circle
            key={sl.name}
            cx="80"
            cy="80"
            r={r}
            fill="none"
            stroke={sl.color}
            strokeWidth="26"
            strokeDasharray={dash}
            strokeDashoffset={-offset}
            className="transition-all duration-500"
          >
            <title>{`${sl.name}: ${sl.n} (${sl.pct.toFixed(0)}%)`}</title>
          </circle>
        );
        offset += len;
        return el;
      })}
    </svg>
  );
}

const btn =
  "inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors disabled:opacity-50";
/** Icon-only button: same height as `btn` (h-7), square. */
const iconBtn = `${btn} w-7 justify-center px-0`;

export function HomeOverview({
  projects,
  scanLoading = false,
  afterAttention,
  worktrees,
}: {
  projects: ProjectInfo[];
  scanLoading?: boolean;
  /** Cards rendered between "Needs attention" and "Recent activity" (the Home page slots Quick actions and Folders here). */
  afterAttention?: ReactNode;
  /** Card rendered beside Recent activity (the Home page supplies Worktrees here). */
  worktrees?: ReactNode;
}) {
  const { selectProject, selectRoot, setFocusTab, setFocusSessionId, setMode, pushToast } = useTerp();
  const qc = useQueryClient();
  const [agentBusy, setAgentBusy] = useState<string | null>(null);
  // Recent activity shows a taller reading list beside the Worktrees card.
  const [histPage, setHistPage] = useState(1);
  const [importing, setImporting] = useState(false);

  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 3000,
  });
  const { data: history, isLoading: histLoading } = useQuery({
    queryKey: ["allHistory"],
    queryFn: api.allHistory,
    refetchInterval: 8000,
  });

  const projectOf = (cwd: string) =>
    projects
      .filter((p) => cwd === p.path || cwd.startsWith(`${p.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null;

  // ---- Needs attention: dirty / ahead / behind ---------------------------------
  const attention = useMemo(() => {
    const score = (p: ProjectInfo) => (p.dirty ? 2 : 0) + (p.behind > 0 ? 1 : 0) + (p.ahead > 0 ? 1 : 0);
    return projects.filter((p) => score(p) > 0).sort((a, b) => score(b) - score(a));
  }, [projects]);

  // ---- Needs attention grouped by configured folder (root) ----------------------
  const attentionGroups = useMemo(() => {
    const byRoot = new Map<string, { root: string; label: string; items: ProjectInfo[] }>();
    for (const p of attention) {
      let g = byRoot.get(p.root);
      if (!g) {
        const cfgKey = Object.keys(cfg?.roots ?? {}).find((k) => p.root.endsWith(k.replace(/^~\//, "")));
        const short = p.root.replace(/^\/Users\/[^/]+/, "~");
        g = { root: p.root, label: cfgKey ?? short, items: [] };
        byRoot.set(p.root, g);
      }
      g.items.push(p);
    }
    return [...byRoot.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [attention, cfg]);

  /** Context lines for one folder's attention projects (all of them, no cap). */
  const cleanupContext = (items: ProjectInfo[]) =>
    items
      .map(
        (p) =>
          `- ${p.name} (${p.path}): branch ${p.branch ?? "(detached)"}${
            p.dirty ? ", DIRTY (uncommitted changes)" : ", clean"
          }${p.ahead > 0 ? `, ahead ${p.ahead}` : ""}${p.behind > 0 ? `, behind ${p.behind}` : ""}`,
      )
      .join("\n");

  /** Start ONE cleanup agent session in the folder root (e.g. ~/code) with the
   *  context for every attention project in that folder. Returns the session id
   *  (or null on failure). The session's cwd is the root, so it belongs to the
   *  root's session scope. */
  const startRootCleanup = async (root: string, items: ProjectInfo[]): Promise<number | null> => {
    try {
      const res = await api.agentTask(root, "decide", undefined, cleanupContext(items));
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["allHistory"] });
      return res.session_id;
    } catch (e) {
      pushToast(`Could not start agent in ${root}: ${String(e)}`, "error");
      return null;
    }
  };

  /** "Let agent clean up" for a single folder group: one session in its root. */
  const decideAndCleanupGroup = async (g: { root: string; label: string; items: ProjectInfo[] }) => {
    if (agentBusy || g.items.length === 0) return;
    setAgentBusy(g.root);
    try {
      const id = await startRootCleanup(g.root, g.items);
      if (id != null) {
        selectRoot(g.root);
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
        const where = g.label.split("/").pop() || g.label;
        pushToast(
          `Cleaning up ${g.items.length} project${g.items.length === 1 ? "" : "s"} in ${where} (one session in the folder root)…`,
          "working",
        );
      }
    } finally {
      setAgentBusy(null);
    }
  };

  /** "Let agent decide and clean up" for the whole card: ONE session per
   *  folder root (not one per repo) — each in its main folder with the context
   *  for every attention project in that folder. */
  const decideAndCleanupAll = async () => {
    if (agentBusy || attentionGroups.length === 0) return;
    setAgentBusy("all");
    try {
      let started = 0;
      let lastRoot: string | null = null;
      let lastId: number | null = null;
      for (const g of attentionGroups) {
        const id = await startRootCleanup(g.root, g.items);
        if (id != null) {
          started++;
          lastRoot = g.root;
          lastId = id;
        }
      }
      if (started > 0) {
        if (lastRoot) selectRoot(lastRoot);
        if (lastId != null) setFocusSessionId(lastId);
        setFocusTab("sessions");
        setMode("focus");
        pushToast(
          `Started ${started} cleanup session${started === 1 ? "" : "s"} — one per folder root`,
          "ok",
        );
      }
    } finally {
      setAgentBusy(null);
    }
  };

  // ---- Stacks breakdown (donut) -------------------------------------------------
  const stacks = useMemo(() => {
    const counts = new Map<string, number>();
    let unknown = 0;
    for (const p of projects) {
      if (p.stack) counts.set(p.stack, (counts.get(p.stack) ?? 0) + 1);
      else unknown++;
    }
    const total = projects.length || 1;
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    // Top 10 slices, everything else grouped as "Other".
    const top = sorted.slice(0, 10);
    const rest = sorted.slice(10);
    const slices: StackSlice[] = top.map(([name, n], i) => ({
      name,
      n,
      pct: (n / total) * 100,
      color: STACK_COLORS[i % STACK_COLORS.length],
    }));
    if (rest.length > 0) {
      const n = rest.reduce((a, [, v]) => a + v, 0);
      slices.push({
        name: "Other",
        n,
        pct: (n / total) * 100,
        color: "#71717a",
      });
    }
    if (unknown > 0) {
      slices.push({ name: "Unknown", n: unknown, pct: (unknown / total) * 100, color: "#3f3f46" });
    }
    return { slices, total: projects.length, kinds: sorted.length };
  }, [projects]);

  const openSession = (cwd: string, cli = "zsh", args: string[] = ["-l"]) => {
    api
      .spawnAgent(cli, cwd, args)
      .then((id) => {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      })
      .catch((e) => pushToast(`Could not open session: ${String(e)}`, "error"));
  };

  const { pending, run } = usePending();
  const gitOp = (path: string, op: "push" | "pull", label: string) =>
    run(`${path}:${op}`, async () => {
      try {
        await api.gitOp(path, op);
        qc.invalidateQueries({ queryKey: ["scan"] });
        pushToast(`${label} ok`, "ok");
      } catch (e) {
        pushToast(`${label} failed: ${String(e)}`, "error");
      }
    });

  const resume = async (cli: string, cwd: string, fork = false, model?: string | null) => {
    try {
      const id = await api.resumeSession(cli, cwd, fork, model);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      const owner = projectOf(cwd);
      if (owner) selectProject(owner);
      else {
        // Worktree or folder root: pick the matching root folder if known.
        const root = projects.find((p) => cwd.startsWith(p.root))?.root ?? cwd;
        selectRoot(root);
      }
      setFocusSessionId(id);
      setFocusTab("sessions");
      setMode("focus");
    } catch (e) {
      pushToast(`Could not resume ${cli}: ${String(e)}`, "error");
    }
  };

  const importOldSessions = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const result = await api.importAgentSessions();
      await qc.invalidateQueries({ queryKey: ["allHistory"] });
      await qc.invalidateQueries({ queryKey: ["sessionHistory"] });
      if (result.found === 0) {
        pushToast("No old sessions found in Claude Code, Vibe, Codex, or OpenCode.", "ok");
      } else if (result.imported === 0) {
        pushToast(`No new sessions — ${result.duplicates} already in Recent activity.`, "ok");
      } else {
        pushToast(
          `Imported ${result.imported} old session${result.imported === 1 ? "" : "s"}${
            result.duplicates ? ` · ${result.duplicates} already present` : ""
          }.`,
          "ok",
        );
      }
    } catch (e) {
      pushToast(`Could not import old sessions: ${String(e)}`, "error");
    } finally {
      setImporting(false);
    }
  };

  /** Spawn the project's agent with a task prompt: `ask` questions or `decide` + clean up. */
  const runAgentTask = async (
    cwd: string,
    kind: "ask" | "decide" | "worktrees",
    context?: string,
    /** Project to select after navigation (null → keep current selection). */
    project?: ProjectInfo | null,
  ) => {
    if (agentBusy) return;
    setAgentBusy(`${cwd}:${kind}`);
    try {
      const res = await api.agentTask(cwd, kind, undefined, context);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["allHistory"] });
      if (project) {
        selectProject(project);
      } else {
        // No owning project (e.g. a folder root): select the root in the sidebar.
        selectRoot(cwd);
      }
      setFocusSessionId(res.session_id);
      setFocusTab("sessions");
      setMode("focus");
      const where = cwd.split("/").pop() || cwd;
      if (kind === "decide") {
        pushToast(`${res.agent} is cleaning up ${where}…`, "working");
      } else if (kind === "worktrees") {
        pushToast(`${res.agent} is reviewing worktrees in ${where}…`, "working");
      }
    } catch (e) {
      pushToast(`Could not start agent: ${String(e)}`, "error");
    } finally {
      setAgentBusy(null);
    }
  };

  const { projects: projectCount, worktrees: worktreeCount } = countProjects(projects);
  const gitRepos = describeGitRepos(projects);
  const counts: [string, number | string, string, string?][] = [
    ["projects · worktrees", `${projectCount} · ${worktreeCount}`, "text-text"],
    ["sessions", (sessions ?? []).length, "text-text"],
    ["agents running", (sessions ?? []).filter(isAgentSession).length, "text-accent"],
    [
      "git repos",
      gitRepos.needAttention,
      gitRepos.needAttention > 0 ? "text-warn" : "text-ok",
      gitRepos.detail,
    ],
  ];

  return (
    <>
      {/* Overview — stat tiles */}
      <BentoCard
        title="Overview"
        tutorialId="overview"
        className="md:col-span-2 min-w-0"
        loading={scanLoading}
      >
        <div className="grid grid-cols-2 min-[700px]:grid-cols-4 gap-2">
          {counts.map(([label, n, color, detail]) => (
            <div key={label} className="rounded-sm border border-border/70 bg-panel2/40 px-3 py-2">
              <div className={`mono text-2xl leading-none ${color}`}>{n}</div>
              <div className="text-faint text-[11px] uppercase tracking-wide mt-1.5">{label}</div>
              {detail && <div className="text-dim text-[12px] mt-0.5">{detail}</div>}
            </div>
          ))}
        </div>
      </BentoCard>

      {/* Needs attention */}
      <BentoCard
        title="Needs attention"
        tutorialId="attention"
        className="min-w-0"
        loading={scanLoading}
        action={
          attention.length > 0 ? (
            <span className="flex items-center gap-2">
              <span className="chip !py-0 !px-2 text-[11px] text-warn whitespace-nowrap">
                {attention.length}
              </span>
              <button
                className="inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-accent/40 bg-accent-soft text-[12.5px] text-accent hover:border-accent transition-colors disabled:opacity-50"
                title="Starts one agent per folder root (e.g. ~/code), with the context for every project in that folder that needs attention: it decides what to clean up and does it (commits, syncs, pushes)"
                disabled={!!agentBusy}
                onClick={() => void decideAndCleanupAll()}
              >
                {[...new Set(attentionGroups.map((g) => agentForRoot(cfg, g.root)))].map((a) => (
                  <AgentLogo key={a} agent={a} size={13} />
                ))}
                {agentBusy === "all"
                  ? "Cleaning up…"
                  : `Let ${agentsLabel(attentionGroups.map((g) => agentForRoot(cfg, g.root)))} clean up`}
              </button>
            </span>
          ) : undefined
        }
      >
        {scanLoading ? (
          <div className="flex items-center gap-2 py-1">
            <Spinner size={12} />
            <div className="h-2.5 w-40 rounded bg-panel2 animate-pulse" />
          </div>
        ) : attention.length === 0 ? (
          <EmptyState state="clean" size={48} className="py-1">
            All projects are clean and in sync.
          </EmptyState>
        ) : (
          <>
            <div className="space-y-2">
              {attentionGroups.map((g) => (
                <div key={g.root} className="rounded-sm border border-border/70 bg-panel2/40">
                  <div className="flex items-center gap-2 px-2.5 py-1.5 flex-wrap">
                    <span className="mono text-[13px] text-text2 truncate" title={g.root}>
                      {g.label}
                    </span>
                    <span className="text-[12px] text-faint">
                      {g.items.length} project{g.items.length === 1 ? "" : "s"}
                    </span>
                    <button
                      className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-accent/40 bg-accent-soft text-[12.5px] text-accent hover:border-accent transition-colors disabled:opacity-50"
                      title={`Starts one agent session in ${g.label} (the folder root) with the context for its ${g.items.length} project${g.items.length === 1 ? "" : "s"} that need attention: it decides what to clean up and does it (commits, syncs, pushes)`}
                      disabled={!!agentBusy}
                      onClick={() => void decideAndCleanupGroup(g)}
                    >
                      <AgentLogo agent={agentForRoot(cfg, g.root)} size={12} />
                      {agentBusy === g.root
                        ? "Cleaning up…"
                        : `Let ${agentDisplayName(agentForRoot(cfg, g.root))} clean up`}
                    </button>
                  </div>
                  <ul className="px-2 pb-1.5 pt-0.5 space-y-0.5">
                    {g.items.map((p) => (
                      <li key={p.path} className="flex items-center gap-2 py-1 min-w-0 flex-wrap">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            p.dirty ? "bg-warn" : p.behind > 0 ? "bg-danger" : "bg-ok"
                          }`}
                          title={p.dirty ? "Uncommitted changes" : p.behind > 0 ? "Behind upstream" : "Clean"}
                        />
                        <ProjectLogo cwd={p.path} size={24} className="shrink-0" fallbackAgent={false} />
                        <button
                          className="text-[16px] font-semibold text-text truncate hover:text-accent text-left"
                          onClick={() => openProject(p, "sessions")}
                          title={p.path}
                        >
                          {p.name}
                        </button>
                        <span className="mono text-[12px] text-faint shrink-0">{p.branch ?? "—"}</span>
                        <span className="flex items-center gap-1.5 text-[12.5px] shrink-0">
                          {p.dirty && <span className="text-warn">dirty</span>}
                          {p.ahead > 0 && <span className="text-ok">↑{p.ahead}</span>}
                          {p.behind > 0 && <span className="text-danger">↓{p.behind}</span>}
                        </span>
                        <span className="ml-auto flex items-center gap-1 shrink-0 flex-wrap">
                          <button
                            className={btn}
                            title="Show changes (Diff)"
                            onClick={() => {
                              selectProject(p);
                              setFocusTab("diff");
                            }}
                          >
                            <GitCompare size={12} /> Diff
                          </button>
                          {p.ahead > 0 && (
                            <button
                              className={btn}
                              title="git push"
                              onClick={() => gitOp(p.path, "push", "Push")}
                            >
                              <PendingIcon pending={pending === `${p.path}:push`} size={12}>
                                <ArrowUpFromLine size={12} />
                              </PendingIcon>{" "}
                              Push
                              <PendingDots pending={pending === `${p.path}:push`} />
                            </button>
                          )}
                          {p.behind > 0 && (
                            <button
                              className={btn}
                              title="git pull --ff-only"
                              onClick={() => gitOp(p.path, "pull", "Pull")}
                            >
                              <PendingIcon pending={pending === `${p.path}:pull`} size={12}>
                                <ArrowDownToLine size={12} />
                              </PendingIcon>{" "}
                              Pull
                              <PendingDots pending={pending === `${p.path}:pull`} />
                            </button>
                          )}
                          <button
                            className={`${btn} !text-accent !border-accent/40 hover:!bg-accent-soft`}
                            title={`Ask ${agentForProject(cfg, p)} about ${p.name}: it asks clarifying questions about the repo state and what to do next`}
                            disabled={!!agentBusy}
                            onClick={() => runAgentTask(p.path, "ask", undefined, p)}
                          >
                            <AgentLogo agent={agentForProject(cfg, p)} size={12} />
                            {agentBusy === `${p.path}:ask` ? "Starting…" : `Ask ${agentForProject(cfg, p)}`}
                          </button>
                          <button
                            className={iconBtn}
                            title={`Open a shell in ${p.name}`}
                            onClick={() => openSession(p.path)}
                          >
                            <TerminalSquare size={12} />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="text-[12px] text-dim mt-3">
              Populated from the current git state, grouped per folder. Both{" "}
              <span className="text-muted">Let &lt;agent&gt; clean up</span> (all folders) and a folder's{" "}
              <span className="text-muted">Let &lt;agent&gt; clean up</span> start{" "}
              <span className="text-muted">one agent session per folder root</span> (e.g.{" "}
              <span className="mono">~/code</span>) — never one per repo — with the context for the projects
              inside that need attention. the <span className="text-muted">Ask &lt;agent&gt;</span> button
              starts a session that first asks you clarifying questions. Uses each folder's configured agent
              {attention[0] ? ` (${agentForProject(cfg, attention[0])})` : ""} — also editable in Settings.
            </p>
          </>
        )}
      </BentoCard>

      {afterAttention}

      {/* Recent activity — session history across projects */}
      <BentoCard
        title="Recent activity"
        tutorialId="recent-activity"
        className="min-w-0 md:min-h-[560px]"
        loading={histLoading}
        action={
          <span className="flex items-center gap-1.5">
            <button
              className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors disabled:opacity-50"
              title="Import old sessions from Claude Code, Vibe, Codex, and OpenCode"
              disabled={importing}
              onClick={() => void importOldSessions()}
            >
              <Download size={12} />
              {importing ? "Importing…" : "Import old"}
            </button>
            {history && history.length > 0 && (
              <button
                className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-danger hover:border-danger/40 transition-colors"
                title="Clear the session history (Home → Recent activity)"
                onClick={async () => {
                  try {
                    await api.clearHistory();
                    qc.setQueryData(["allHistory"], []);
                    qc.invalidateQueries({ queryKey: ["allHistory"] });
                    pushToast("Recent activity cleared", "ok");
                  } catch (e) {
                    pushToast(`Could not clear history: ${String(e)}`, "error");
                  }
                }}
              >
                <Trash2 size={12} />
                Clear
              </button>
            )}
          </span>
        }
      >
        {histLoading ? (
          <div className="flex items-center gap-2 py-1">
            <Spinner size={12} />
            <div className="h-2.5 w-40 rounded bg-panel2 animate-pulse" />
          </div>
        ) : !history || history.length === 0 ? (
          <p className="text-dim text-[14px] py-1">
            No agent sessions yet. Start one from a project's Sessions tab, or import old agent CLI sessions.
          </p>
        ) : (
          (() => {
            const PER_PAGE = 8;
            const pageCount = Math.max(1, Math.ceil(history.length / PER_PAGE));
            const page = Math.min(Math.max(1, histPage), pageCount);
            const pageItems = history.slice((page - 1) * PER_PAGE, page * PER_PAGE);
            return (
              <>
                <ul className="space-y-1 mb-3">
                  {pageItems.map((h, i) => {
                    const owner = projectOf(h.cwd);
                    const imported = h.imported_from != null;
                    return (
                      <li
                        key={`${h.cli}-${h.started_at}-${(page - 1) * PER_PAGE + i}`}
                        className="flex items-center gap-2 py-1 min-w-0"
                      >
                        <ProjectLogo cwd={h.cwd} agent={h.cli} size={20} className="shrink-0" title={h.cli} />
                        <span className="text-[14px] text-muted truncate min-w-0">
                          {owner?.name ?? h.cwd}
                        </span>
                        {h.goal && (
                          <span className="text-[12.5px] text-faint truncate min-w-0">— {h.goal}</span>
                        )}
                        <span className="ml-auto text-[12px] text-dim shrink-0 tabular-nums text-right w-[52px]">
                          {timeAgo(h.started_at)}
                        </span>
                        <span className="flex items-center gap-1 shrink-0">
                          {/* Fixed-width action slots so rows align regardless of agent capabilities */}
                          {imported ? (
                            <span
                              className="w-[74px] inline-flex justify-center text-[11px] text-dim"
                              title={`Imported from ${h.imported_from}; reopen is not available`}
                            >
                              imported
                            </span>
                          ) : isAgentSession(h) ? (
                            <button
                              className={`${btn} w-[74px] justify-center`}
                              title={`Reopen: ${h.cli} --continue`}
                              onClick={() => resume(h.cli, h.cwd, false, h.model)}
                            >
                              <RotateCcw size={12} /> Reopen
                            </button>
                          ) : (
                            <span className="w-[74px] inline-flex justify-center text-[11px] text-dim">
                              shell
                            </span>
                          )}
                          {!imported && h.cli.includes("claude") ? (
                            <button
                              className={iconBtn}
                              title="Fork: claude --continue --fork-session"
                              onClick={() => resume(h.cli, h.cwd, true, h.model)}
                            >
                              <Split size={12} />
                            </button>
                          ) : (
                            <span className="w-[26px] inline-block" aria-hidden="true" />
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {/* Pagination stays pinned to the card's bottom edge, whatever the list length. */}
                <div className="mt-auto pt-2 border-t border-border/60 flex items-center justify-between gap-2 text-[12.5px] text-dim">
                  <span>
                    {page * PER_PAGE - PER_PAGE + 1}–{Math.min(page * PER_PAGE, history.length)} of{" "}
                    {history.length}
                  </span>
                  <span className="flex items-center gap-1">
                    <button
                      className={`${btn} !px-2`}
                      title="Previous page"
                      disabled={page <= 1}
                      onClick={() => setHistPage(page - 1)}
                    >
                      ‹ Prev
                    </button>
                    <span className="px-1.5 tabular-nums text-muted">
                      {page} / {pageCount}
                    </span>
                    <button
                      className={`${btn} !px-2`}
                      title="Next page"
                      disabled={page >= pageCount}
                      onClick={() => setHistPage(page + 1)}
                    >
                      Next ›
                    </button>
                  </span>
                </div>
              </>
            );
          })()
        )}
      </BentoCard>

      {worktrees}

      {/* Stacks — full-width summary at the bottom */}
      <BentoCard
        title="Stacks"
        className="min-w-0 md:col-span-2"
        loading={scanLoading}
        action={
          stacks.total > 0 ? (
            <span className="text-[12.5px] text-dim">
              {stacks.kinds} stack{stacks.kinds === 1 ? "" : "s"} · {stacks.total} project
              {stacks.total === 1 ? "" : "s"}
            </span>
          ) : undefined
        }
      >
        {scanLoading ? (
          <div className="flex items-center gap-2 py-1">
            <Spinner size={12} />
            <div className="h-2.5 w-40 rounded bg-panel2 animate-pulse" />
          </div>
        ) : stacks.slices.length === 0 ? (
          <p className="text-dim text-[14px] py-1">No stacks detected.</p>
        ) : (
          <div className="flex items-center gap-6 flex-wrap">
            <div className="relative">
              <StackDonut slices={stacks.slices} />
              {/* centre label (rotate back for upright text) */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="mono text-[22px] leading-none text-text">{stacks.total}</span>
                <span className="text-[11px] uppercase tracking-wide text-faint mt-1">projects</span>
              </div>
            </div>
            <ul className="flex-1 min-w-[220px] grid grid-cols-1 min-[1300px]:grid-cols-2 gap-x-4 gap-y-1.5">
              {stacks.slices.map((sl) => (
                <li
                  key={sl.name}
                  className="flex items-center gap-2 text-[13.5px] min-w-0"
                  title={`${sl.name}: ${sl.n} project${sl.n === 1 ? "" : "s"} (${sl.pct.toFixed(1)}%)`}
                >
                  <span className="w-3 h-3 rounded-[3px] shrink-0" style={{ background: sl.color }} />
                  <StackLogo stack={sl.name} size={15} />
                  <span className="text-text2 truncate">{sl.name}</span>
                  <span className="ml-auto mono text-[12.5px] text-faint shrink-0 tabular-nums">
                    {sl.n} · {sl.pct.toFixed(sl.pct < 10 ? 1 : 0)}%
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </BentoCard>
    </>
  );
}
