//! Home → Worktrees: all extra worktrees grouped by configured folder (root).
//! Each folder group has its own "Ask agent which to remove" button which
//! starts the agent in the folder root itself (e.g. ~/code).
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, GitBranch, Sparkles, TerminalSquare, Trash2 } from "@/shell/icons";
import { api, type ProjectInfo, type WorktreeOverview } from "@/lib/tauri";
import { useTerp } from "@/store";
import { BentoCard, Spinner } from "@/shell/BentoCard";
import { EmptyState } from "@/shell/EmptyState";
import { ProjectLogo } from "@/shell/ProjectLogo";

type AgeFilter = "2w" | "1w" | "all";
const AGE_FILTERS: Record<AgeFilter, { label: string; secs: number }> = {
  "2w": { label: "2 weeks", secs: 14 * 86_400 },
  "1w": { label: "1 week", secs: 7 * 86_400 },
  all: { label: "any age", secs: 0 },
};

const btn =
  "inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors disabled:opacity-50";
/** Icon-only button: same height as `btn` (h-7), square. */
const iconBtn = `${btn} w-7 justify-center px-0`;

export function HomeWorktrees({ projects }: { projects: ProjectInfo[] }) {
  const { selectProject, selectRoot, setFocusTab, setFocusSessionId, setMode, pushToast } = useTerp();
  const qc = useQueryClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // Age filter: recent worktrees are kept for a bit (default: only list worktrees
  // with no activity in the last 2 weeks; 1 week / all loosen that).
  const [ageFilter, setAgeFilter] = useState<AgeFilter>("2w");
  // Multi-select for bulk removal: worktree paths selected via checkboxes.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState(false);

  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: worktrees, isLoading: wtLoading } = useQuery({
    queryKey: ["allWorktrees"],
    queryFn: api.allWorktrees,
    refetchInterval: 15000,
  });

  const minAgeSecs = AGE_FILTERS[ageFilter].secs;
  const visibleWorktrees = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    return (worktrees ?? []).filter((w) => minAgeSecs === 0 || now - w.last_active >= minAgeSecs);
  }, [worktrees, minAgeSecs]);

  // Group worktrees by the configured folder (root) of their project.
  const groups = useMemo(() => {
    const byRoot = new Map<string, { root: string; label: string; items: WorktreeOverview[] }>();
    for (const w of visibleWorktrees) {
      const project = projects.find((p) => p.path === w.project);
      const root = project?.root ?? w.project.replace(/\/[^/]+$/, "");
      let g = byRoot.get(root);
      if (!g) {
        const cfgKey = Object.keys(cfg?.roots ?? {}).find((k) => root.endsWith(k.replace(/^~\//, "")));
        const short = root.replace(/^\/Users\/[^/]+/, "~");
        g = { root, label: cfgKey ?? short, items: [] };
        byRoot.set(root, g);
      }
      g.items.push(w);
    }
    return [...byRoot.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [visibleWorktrees, projects, cfg]);

  const openSession = (cwd: string, projectPath: string) => {
    api
      .spawnAgent("zsh", cwd, ["-l"])
      .then((id) => {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        // Worktree sessions belong to their project (longest-prefix owner).
        const owner = projects.find((p) => p.path === projectPath);
        if (owner) selectProject(owner);
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      })
      .catch((e) => pushToast(`Could not open session: ${String(e)}`, "error"));
  };

  /** Ask the folder's agent which worktrees under this root are outdated. */
  const askRemove = async (g: { root: string; label: string; items: WorktreeOverview[] }) => {
    if (busyKey) return;
    setBusyKey(g.root);
    try {
      const context = g.items
        .map(
          (w) =>
            `- ${w.project_name} (${w.project}): branch ${w.branch || "(detached)"}, path ${w.path}, ${
              w.dirty ? "DIRTY (uncommitted changes)" : "clean"
            }`,
        )
        .join("\n");
      const res = await api.agentTask(g.root, "worktrees", undefined, context);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["allHistory"] });
      // Select the folder root itself (e.g. ~/code) — Focus's left sidebar
      // highlights it, and Sessions shows sessions living in the root.
      selectRoot(g.root);
      setFocusSessionId(res.session_id);
      setFocusTab("sessions");
      setMode("focus");
      pushToast(`${res.agent} is reviewing worktrees in ${g.label}…`, "working");
    } catch (e) {
      pushToast(`Could not start agent: ${String(e)}`, "error");
    } finally {
      setBusyKey(null);
    }
  };

  /** Remove all selected worktrees at once (skip dirty ones). */
  const removeSelected = async () => {
    if (selected.size === 0 || removing) return;
    setRemoving(true);
    try {
      let removed = 0;
      let skipped = 0;
      for (const w of visibleWorktrees) {
        if (!selected.has(w.path)) continue;
        if (w.dirty) {
          skipped++;
          continue;
        }
        try {
          await api.removeWorktree(w.project, w.branch || w.path);
          removed++;
        } catch {
          skipped++;
        }
      }
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["allWorktrees"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      pushToast(
        removed > 0
          ? `Removed ${removed} worktree${removed === 1 ? "" : "s"}${skipped > 0 ? ` (${skipped} skipped)` : ""}`
          : `Nothing removed${skipped > 0 ? ` — ${skipped} skipped (dirty or failed)` : ""}`,
        removed > 0 ? "ok" : "info",
      );
    } finally {
      setRemoving(false);
    }
  };

  const toggleOne = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => {
      const allClean = visibleWorktrees.filter((w) => !w.dirty).map((w) => w.path);
      const allSelected = allClean.every((p) => prev.has(p)) && allClean.length > 0;
      return allSelected ? new Set() : new Set(allClean);
    });
  };

  const selectedCount = visibleWorktrees.filter((w) => selected.has(w.path) && !w.dirty).length;

  return (
    <BentoCard
      title="Worktrees"
      className="md:col-span-2 min-w-0"
      loading={wtLoading}
      titleAside={
        <span className="inline-flex items-center gap-2">
          {selectedCount > 0 && (
            <button
              className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-danger/40 bg-danger/10 text-[12.5px] text-danger hover:border-danger transition-colors disabled:opacity-50"
              onClick={removeSelected}
              disabled={removing}
              title={`Remove ${selectedCount} selected worktree${selectedCount === 1 ? "" : "s"} (dirty ones are skipped)`}
            >
              <Trash2 size={12} />
              {removing ? "Removing…" : `Remove ${selectedCount}`}
            </button>
          )}
          <span className="text-[12px] text-dim">older than</span>
          <select
            className="bg-panel2 border border-border rounded-sm text-[12.5px] text-muted px-1.5 py-0.5 outline-none hover:border-border-strong"
            value={ageFilter}
            onChange={(e) => setAgeFilter(e.target.value as AgeFilter)}
            title="Only show worktrees older than…"
          >
            <option value="2w">2 weeks</option>
            <option value="1w">1 week</option>
            <option value="all">all</option>
          </select>
        </span>
      }
      action={
        worktrees && worktrees.length > 0 ? (
          <span className="text-[12.5px] text-dim shrink-0">
            {visibleWorktrees.length}
            {visibleWorktrees.length !== worktrees.length ? ` / ${worktrees.length}` : ""} worktree
            {worktrees.length === 1 ? "" : "s"} · {groups.length} folder
            {groups.length === 1 ? "" : "s"}
          </span>
        ) : undefined
      }
    >
      {wtLoading ? (
        <div className="flex items-center gap-2 py-1">
          <Spinner size={12} />
          <div className="h-2.5 w-40 rounded bg-panel2 animate-pulse" />
        </div>
      ) : visibleWorktrees.length === 0 ? (
        <EmptyState className="py-1">
          {worktrees && worktrees.length > 0
            ? `No worktrees matching “${AGE_FILTERS[ageFilter].label}” — ${worktrees.length} hidden by the age filter.`
            : "No extra worktrees. Create one from a project's context panel (right side, Worktrees)."}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 min-[1300px]:grid-cols-2 gap-2">
          {groups.map((g) => (
            <div key={g.root} className="rounded-sm border border-border/70 bg-panel2/40 min-w-0">
              <div className="flex items-center gap-2 px-3 py-2 flex-wrap">
                <input
                  type="checkbox"
                  className="accent-accent cursor-pointer shrink-0"
                  checked={g.items.filter((w) => !w.dirty).length > 0 && g.items.filter((w) => !w.dirty).every((w) => selected.has(w.path))}
                  onChange={() => {
                    setSelected((prev) => {
                      const next = new Set(prev);
                      const clean = g.items.filter((w) => !w.dirty);
                      const allSel = clean.length > 0 && clean.every((w) => prev.has(w.path));
                      for (const w of clean) {
                        if (allSel) next.delete(w.path);
                        else next.add(w.path);
                      }
                      return next;
                    });
                  }}
                  title="Select all clean worktrees in this folder"
                />
                <span className="mono text-[13.5px] text-text2 truncate" title={g.root}>
                  {g.label}
                </span>
                <span className="text-[12px] text-faint">
                  {g.items.length} worktree{g.items.length === 1 ? "" : "s"}
                </span>
                <button
                  className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-accent/40 bg-accent-soft text-[12.5px] text-accent hover:border-accent transition-colors disabled:opacity-50"
                  title={`Open an agent session in ${g.label}: reviews the worktrees here, proposes which are outdated to remove and which to keep — and waits for your go-ahead`}
                  disabled={!!busyKey}
                  onClick={() => askRemove(g)}
                >
                  <Sparkles size={13} />
                  {busyKey === g.root ? "Asking…" : "Ask agent which to remove"}
                </button>
              </div>
              <ul className="px-3 pb-2.5 pt-0.5 space-y-0.5">
                {g.items.map((w) => (
                  <li key={w.path} className="flex items-center gap-2 py-1 min-w-0">
                    <input
                      type="checkbox"
                      className="accent-accent cursor-pointer shrink-0"
                      checked={selected.has(w.path)}
                      disabled={w.dirty}
                      onChange={() => toggleOne(w.path)}
                      title={w.dirty ? "Dirty — cannot bulk-remove" : "Select for bulk removal"}
                    />
                    <ProjectLogo cwd={w.project} size={24} className="shrink-0" fallbackAgent={false} />
                    <GitBranch size={14} className="text-faint shrink-0" />
                    <span className="mono text-[13px] text-text2 shrink-0">
                      {w.branch || w.path}
                    </span>
                    <span className="text-[15px] font-semibold text-text truncate min-w-0">{w.project_name}</span>
                    {w.dirty && (
                      <span
                        className="w-2 h-2 rounded-full bg-warn shrink-0"
                        title="uncommitted changes"
                      />
                    )}
                    <span className="ml-auto flex items-center gap-1 shrink-0">
                      <button
                        className={btn}
                        title="Start a shell session in this worktree"
                        onClick={() => openSession(w.path, w.project)}
                      >
                        <TerminalSquare size={12} /> Shell
                      </button>
                      <button
                        className={iconBtn}
                        title="Show in project (Diff)"
                        onClick={() => {
                          const owner = projects.find((p) => p.path === w.project);
                          if (owner) selectProject(owner);
                          setFocusTab("diff");
                        }}
                      >
                        <ExternalLink size={12} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {visibleWorktrees.length > 0 && (
        <p className="text-[12px] text-dim mt-3">
          <span className="text-muted">Ask agent which to remove</span> starts the agent in that
          folder (e.g. <span className="mono">~/code</span>) with a prompt to review its worktrees
          and propose which are outdated to remove and which to keep — it won't remove anything
          without your go-ahead. Only worktrees with no activity in the last {AGE_FILTERS[ageFilter].label}
          {" "}are listed (switch the filter to include recent work).
        </p>
      )}
    </BentoCard>
  );
}
