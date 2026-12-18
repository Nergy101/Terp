//! Navigator — left pane of Focus: roots → projects → worktrees.
//!
//! Auto-collapses to a compact "Current" card whenever you open a project,
//! root or session (so the content gets the room). Expanding shows the full
//! tree to pick something else.
import { EmptyState } from "@/shell/EmptyState";
import { describeCounts } from "@/lib/projectCounts";
import { useMemo, useState } from "react";
import { ChevronRight, Folder, ArrowUp, ArrowDown, SquareTerminal, Split } from "@/shell/icons";
import { useTerp } from "@/store";
import { useQuery } from "@tanstack/react-query";
import { api, type ProjectInfo, type WorktreeInfo } from "@/lib/tauri";
import { useVirtualList } from "@/lib/virtual";
import { AddRootButton } from "@/shell/AddRootButton";
import { ProjectLogo } from "@/shell/ProjectLogo";
import {
  agentForProject,
  agentForRoot,
  isAgentSession,
  sessionsForProject,
  sessionsForRoot,
  rootEntryForRoot,
} from "@/lib/agents";

/** Short display of an absolute folder path: `/Users/chris/code` → `~/code`. */
function shortPath(abs: string): string {
  return abs.replace(/^\/Users\/[^/]+/, "~");
}

/** Compact indicator of where you are: the currently open project or folder root
 *  with a few simple stats. Sits at the top of the Navigator in both states. */
function CurrentCard() {
  const { projects, selectedProject, selectedRoot } = useTerp();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 2000,
  });
  if (!selectedProject && !selectedRoot) return null;

  const allPaths = projects.map((p) => p.path);
  const running = (sessions ?? []).filter((s) => s.status === "running");

  let title: string;
  let sub: string;
  let logo: string | null;
  let stats: { icon: React.ReactNode; label: string; cls?: string }[];

  if (selectedProject) {
    const p = selectedProject;
    title = p.name;
    const rootKey = rootEntryForRoot(cfg, p.root)?.[0] ?? shortPath(p.root);
    sub = `${rootKey}${p.branch ? ` · ${p.branch}` : ""}`;
    logo = cfg ? agentForProject(cfg, p) : null;
    const mine = sessionsForProject(running, p.path, allPaths);
    const agents = mine.filter(isAgentSession).length;
    stats = [
      {
        icon: <span className={`w-2 h-2 rounded-full ${p.dirty ? "bg-warn" : "bg-ok"}`} />,
        label: p.dirty ? "dirty" : "clean",
        cls: p.dirty ? "text-warn" : "text-ok",
      },
    ];
    if (p.ahead > 0) stats.push({ icon: <ArrowUp size={11} />, label: `${p.ahead}`, cls: "text-ok" });
    if (p.behind > 0) stats.push({ icon: <ArrowDown size={11} />, label: `${p.behind}`, cls: "text-danger" });
    if (agents > 0)
      stats.push({
        icon: <SquareTerminal size={11} />,
        label: `${agents} agent${agents === 1 ? "" : "s"}`,
        cls: "text-accent",
      });
  } else {
    const root = selectedRoot!;
    const rootKey = rootEntryForRoot(cfg, root)?.[0] ?? shortPath(root);
    title = rootKey;
    sub = describeCounts(projects.filter((p) => p.root === root));
    logo = cfg ? agentForRoot(cfg, root) : null;
    const mine = sessionsForRoot(running, root, allPaths);
    const agents = mine.filter(isAgentSession).length;
    stats = [
      {
        icon: <Folder size={11} />,
        label: "folder root",
        cls: "text-accent",
      },
    ];
    if (agents > 0)
      stats.push({
        icon: <SquareTerminal size={11} />,
        label: `${agents} agent${agents === 1 ? "" : "s"}`,
        cls: "text-accent",
      });
  }
  const dirty = selectedProject
    ? selectedProject.dirty
      ? 1
      : 0
    : projects.filter((p) => p.root === selectedRoot && p.dirty).length;
  if (!selectedProject && dirty > 0)
    stats.push({
      icon: <span className="w-2 h-2 rounded-full bg-warn" />,
      label: `${dirty} dirty`,
      cls: "text-warn",
    });

  return (
    <div className="px-1.5 pt-1.5 pb-1.5 border-b border-border/70 shrink-0">
      <div className="flex items-center gap-1 mb-1 px-0.5">
        <span className="text-[10.5px] uppercase tracking-[0.08em] text-faint font-semibold">Current</span>
      </div>
      <div className="w-full text-left rounded-sm border border-border/70 bg-panel2/50 px-2 py-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <ProjectLogo
            cwd={selectedProject?.path ?? selectedRoot}
            agent={logo}
            size={18}
            className="shrink-0"
          />
          <span className="mono text-[13.5px] text-text truncate">{title}</span>
          {selectedProject && selectedProject.dirty && (
            <span className="w-1.5 h-1.5 rounded-full bg-warn shrink-0" />
          )}
        </div>
        <div className="text-[11.5px] text-faint truncate mono mt-0.5">{sub}</div>
        {stats.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[11.5px]">
            {stats.map((st, i) => (
              <span key={i} className={`inline-flex items-center gap-0.5 ${st.cls ?? "text-dim"}`}>
                {st.icon}
                {st.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function Navigator() {
  const { projects, selectedProject, selectedRoot, selectProject, selectRoot } = useTerp();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const { data: worktrees } = useQuery({
    queryKey: ["worktrees", selectedProject?.path],
    queryFn: () => (selectedProject ? api.listWorktrees(selectedProject.path) : Promise.resolve([])),
    enabled: !!selectedProject,
  });
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });

  const byRoot = projects.reduce<Record<string, typeof projects>>((acc, p) => {
    (acc[p.root] ||= []).push(p);
    return acc;
  }, {});

  // Flatten the tree (root header + project rows + worktree rows) into fixed-
  // height rows and window them — a root with hundreds of projects stays smooth.
  type Row =
    | { kind: "root"; root: string; h: number }
    | { kind: "project"; p: ProjectInfo; h: number }
    | { kind: "worktree"; w: WorktreeInfo; h: number };
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const [root, projs] of Object.entries(byRoot)) {
      out.push({ kind: "root", root, h: 37 });
      if (expanded[root] ?? false) {
        for (const p of projs) {
          out.push({ kind: "project", p, h: 31 });
          if (selectedProject?.path === p.path) {
            for (const w of worktrees ?? []) out.push({ kind: "worktree", w, h: 25 });
          }
        }
      }
    }
    return out;
  }, [byRoot, expanded, selectedProject, worktrees]);

  const virt = useVirtualList(rows, (r) => r.h);

  return (
    <div className="h-full flex flex-col min-h-0 text-[14px]">
      <CurrentCard />
      <div ref={virt.ref} className="flex-1 min-h-0 overflow-y-auto p-2">
        <div style={{ height: virt.total, position: "relative" }}>
          {virt.rows.map((r) => {
            const top = { position: "absolute" as const, top: r.top, left: 0, right: 0, height: r.height };
            if (r.item.kind === "root") {
              const root = r.item.root;
              return (
                <div key={root} style={top} className="mb-1">
                  <div
                    className={`flex items-center gap-0.5 w-full rounded-sm transition-colors ${
                      selectedRoot === root ? "bg-panel2 text-text" : "text-faint hover:bg-panel"
                    }`}
                  >
                    <button
                      className="shrink-0 px-1 py-2 text-faint hover:text-text transition-colors"
                      title={(expanded[root] ?? false) ? "Collapse folder" : "Expand folder"}
                      onClick={() => setExpanded((e) => ({ ...e, [root]: !(e[root] ?? false) }))}
                    >
                      <ChevronRight
                        size={14}
                        className={`transition-transform ${(expanded[root] ?? false) ? "rotate-90" : ""}`}
                      />
                    </button>
                    <button
                      className="flex items-center gap-1.5 flex-1 min-w-0 text-left px-1 py-1.5 hover:text-text transition-colors"
                      title={`${root} — open the folder itself (sessions in the folder root, e.g. agent cleanups)`}
                      onClick={() => selectRoot(root)}
                    >
                      <ProjectLogo cwd={root} agent={cfg ? agentForRoot(cfg, root) : null} size={15} />
                      <span className="mono text-[13.5px] truncate">{shortPath(root)}</span>
                    </button>
                  </div>
                </div>
              );
            }
            if (r.item.kind === "project") {
              const p = r.item.p;
              return (
                <div key={p.path} style={top}>
                  <button
                    className={`flex items-center gap-2 w-full text-left px-3 py-1.5 rounded-sm ml-1 hover:bg-panel transition-colors ${
                      selectedProject?.path === p.path ? "bg-panel2 text-text" : "text-muted"
                    }`}
                    onClick={() => selectProject(p)}
                  >
                    <ProjectLogo
                      cwd={p.path}
                      agent={cfg ? agentForProject(cfg, p) : null}
                      size={15}
                      className="shrink-0"
                    />
                    <span className="truncate text-[14px]">{p.name}</span>
                    {p.dirty && (
                      <span className="w-2 h-2 rounded-full bg-warn shrink-0" title="Uncommitted changes" />
                    )}
                  </button>
                </div>
              );
            }
            const w = r.item.w;
            return (
              <div
                key={w.path}
                style={top}
                className="flex items-center gap-1.5 ml-6 px-3 py-1 text-faint"
                title="Git worktree"
              >
                <Split size={12} className="text-accent" />
                <span className="mono text-[13px] truncate">{w.branch}</span>
              </div>
            );
          })}
        </div>
        {projects.length === 0 && (
          <div className="px-2 py-4 flex flex-col items-start gap-2">
            <EmptyState state="empty">No projects found.</EmptyState>
            <AddRootButton />
          </div>
        )}
      </div>
    </div>
  );
}
