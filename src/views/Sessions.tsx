//! Sessions tab — the terminal workspace for a project.
//! Transcript + Terminal are consolidated here: a tab bar of every PTY session
//! in the selected project (planning agents started from Plan, agent CLIs,
//! plain shells) and a full interactive xterm attached to the selected one.
//! `+ New` starts another shell or agent session in the project directory.
import { shortcutLabel } from "@/lib/shortcut";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Columns2, Copy, History, Pencil, Plus, RotateCcw, Search, Split, Square, TerminalSquare, X } from "@/shell/icons";
import { api, type AgentSession, type HistoryEntry, type SavedSession } from "@/lib/tauri";
import { timeAgo } from "@/lib/time";
import { XTermView } from "@/shell/XTermView";
import { SplitDivider } from "@/shell/SplitDivider";
import { useSplitPane } from "@/views/useSplitPane";
import { AgentLogo } from "@/shell/AgentLogo";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { AgentStateDot } from "@/shell/AgentStateDot";
import { agentForProject, agentForRoot, isAgentCli, sessionDotState, sessionsForProject, sessionsForRoot } from "@/lib/agents";
import { loadSplitPresets, saveSplitPreset, deleteSplitPreset, type SplitPreset } from "@/lib/splitPresets";
import { useTerp } from "@/store";

interface SessionTab {
  id: number;
  cli: string;
  cwd: string;
  title: string;
  lastOutputAt: number;
}

export function Sessions() {
  const {
    projects,
    selectedProject,
    selectedRoot,
    planSessions,
    setFocusTab,
    focusSessionId,
    setFocusSessionId,
    savedSessions,
    setSavedSessions,
    pushToast,
    setSessionActions,
    attentionSessionIds,
    watchingSessionIds,
    setWatchedSessionId,
    openPalette,
  } = useTerp();
  const qc = useQueryClient();
  const [activeId, setActiveId] = useState<number | null>(focusSessionId);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Explicit tab order (session ids). New sessions are inserted right after the
  // active tab; unknown sessions (spawned elsewhere, e.g. Plan) append at the end.
  const [order, setOrder] = useState<number[]>([]);
  // Where the next spawned session should be placed: id of the tab it
  // should follow (-1 = at the end, 0 = at the very front).
  const insertAfterRef = useRef<number | null>(null);
  // Drag-to-reorder state: the id being dragged and the id it would land before.
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropBeforeId, setDropBeforeId] = useState<number | null>(null);
  // Inline rename state: session id being renamed and its draft text.
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  // Tab filter: a small search input that narrows the visible tabs.
  const [tabFilter, setTabFilter] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  // Split layout presets.
  const [presets, setPresets] = useState<SplitPreset[]>(() => loadSplitPresets());
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presetsRef = useRef<HTMLDivElement>(null);

  // Selected project, or — when a root folder is selected in the left sidebar
  // — the root folder itself (sessions that live directly in it, e.g. the
  // worktree cleanup agent).
  const cwd = selectedProject?.path ?? selectedRoot ?? null;
  const scopeName = selectedProject?.name ?? (selectedRoot ? selectedRoot.split("/").pop() || selectedRoot : null);

  const { data: allSessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 1500,
  });
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });

  // Sessions living in this project — exact cwd match, or a worktree/subdir
  // that no more specific project owns. Only *running* sessions get a tab:
  // when a session is stopped/exits, its tab closes.
  const allPaths = useMemo(() => projects.map((p) => p.path), [projects]);
  const projectSessions: AgentSession[] = useMemo(() => {
    if (!cwd) return [];
    const running = (allSessions ?? []).filter((s) => s.status === "running");
    if (selectedRoot && !selectedProject) {
      // Root folder scope: sessions in the root itself, or under it that no
      // project owns (projects own their own dirs/worktrees, not the root).
      return sessionsForRoot(running, cwd, allPaths);
    }
    return sessionsForProject(running, cwd, allPaths);
  }, [allSessions, cwd, allPaths, selectedRoot, selectedProject]);

  // A session started outside any project (e.g. Home's worktree cleanup runs
  // the agent in a folder root like ~/code) still gets a tab here while it is
  // running and focused — it is "pinned" by focusSessionId.
  const pinnedSessions: AgentSession[] = useMemo(() => {
    if (focusSessionId == null) return [];
    return (allSessions ?? []).filter(
      (s) =>
        s.id === focusSessionId &&
        s.status === "running" &&
        !projectSessions.some((x) => x.id === s.id),
    );
  }, [allSessions, focusSessionId, projectSessions]);
  const visibleSessions = useMemo(
    () => [...projectSessions, ...pinnedSessions],
    [projectSessions, pinnedSessions],
  );

  // Plan metadata (title) by session id for this project.
  const planBySession = useMemo(() => {
    const m = new Map<number, string>();
    for (const ps of Object.values(planSessions)) {
      if (cwd && sessionsForProject([ps], cwd, allPaths).length > 0) m.set(ps.sessionId, ps.title);
    }
    return m;
  }, [planSessions, cwd]);

  const tabs: SessionTab[] = useMemo(
    () =>
      visibleSessions.map((s) => {
        let title = planBySession.get(s.id) ?? s.goal ?? "";
        if (!cwd || sessionsForProject([s], cwd, allPaths).length === 0) {
          // Foreign (root-level) session — prefix with where it actually lives.
          const folder = s.cwd.split("/").pop() || s.cwd;
          title = title ? `${title} · ${folder}` : `${s.cli} · ${folder}`;
        }
        return { id: s.id, cli: s.cli, cwd: s.cwd, title, lastOutputAt: s.last_output_at };
      }),
    [visibleSessions, planBySession, cwd, allPaths],
  );

  // Reset the active tab when switching projects (focusSessionId is cleared
  // by selectProject itself; callers that immediately set a new focusSessionId
  // win and the effect below activates it).
  useEffect(() => {
    setActiveId(focusSessionId);
    setMenuOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd]);

  // Jump-in from elsewhere (e.g. "Go into" on Home's Agents card, or Plan).
  useEffect(() => {
    if (focusSessionId != null) setActiveId(focusSessionId);
  }, [focusSessionId]);

  // Tab bars stay mounted (hidden) so scrollback survives switching. A hidden
  // xterm can't measure itself, so re-fit the newly visible one after the
  // switch (XTermView listens for window resize → fit + session_resize).
  useEffect(() => {
    if (activeId == null) return;
    const t = setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    return () => clearTimeout(t);
  }, [activeId]);

  // Close the + / history menus on outside click.
  useEffect(() => {
    if (!menuOpen && !historyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (historyOpen && historyRef.current && !historyRef.current.contains(e.target as Node))
        setHistoryOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [menuOpen, historyOpen]);

  // Past sessions in this project (for Reopen / Fork).
  const { data: history } = useQuery({
    queryKey: ["sessionHistory", cwd],
    queryFn: () => api.sessionHistory(cwd!),
    enabled: !!cwd,
    refetchInterval: historyOpen ? 3000 : false,
  });

  // History dropdown: newest first, grouped by calendar day ("Today",
  // "Yesterday", then a date) so entries get divider headers.
  const historyGroups = useMemo(() => {
    const dayKeyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const now = new Date();
    const todayKey = dayKeyOf(now);
    const yesterdayKey = dayKeyOf(new Date(now.getTime() - 86400_000));
    const groups: { key: string; label: string; items: HistoryEntry[] }[] = [];
    for (const h of (history ?? []).slice(0, 20)) {
      const d = new Date(h.started_at * 1000);
      const key = dayKeyOf(d);
      const label =
        key === todayKey
          ? "Today"
          : key === yesterdayKey
            ? "Yesterday"
            : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.items.push(h);
      else groups.push({ key, label, items: [h] });
    }
    return groups;
  }, [history]);

  /** Short folder label for a history entry's cwd: relative to the current
   *  scope when it sits inside it (worktree, project under a root), else the
   *  folder's basename. Full path stays in the row tooltip. */
  const folderOf = (hCwd: string) => {
    if (!cwd) return hCwd;
    if (hCwd === cwd) return cwd.split("/").pop() ?? cwd;
    if (hCwd.startsWith(`${cwd}/`)) return hCwd.slice(cwd.length + 1);
    return hCwd.split("/").pop() ?? hCwd;
  };

  // Ordered tabs: explicit order first (filtered to existing), then any
  // remaining tabs (in arrival order) at the end.
  const orderedTabs: SessionTab[] = useMemo(() => {
    const byId = new Map(tabs.map((t) => [t.id, t]));
    const out: SessionTab[] = [];
    for (const id of order) {
      const t = byId.get(id);
      if (t) {
        out.push(t);
        byId.delete(id);
      }
    }
    for (const t of tabs) if (byId.has(t.id)) out.push(t);
    return out;
  }, [tabs, order]);

  // Append sessions we haven't seen yet (e.g. spawned from Plan) to the end of
  // the order. Closed ids are kept in `order` (inert — `orderedTabs` ignores
  // them) so a session inserted by `spawn` isn't dropped in the window between
  // `setOrder` and the next `list_sessions` refresh.
  useEffect(() => {
    const added = tabs.map((t) => t.id).filter((id) => !order.includes(id));
    if (added.length > 0) setOrder([...order, ...added]);
  }, [tabs, order]);

  // Apply the tab filter (matches title, cli, or cwd).
  const filteredTabs = useMemo(() => {
    const f = tabFilter.trim().toLowerCase();
    if (!f) return orderedTabs;
    return orderedTabs.filter(
      (t) =>
        t.title.toLowerCase().includes(f) ||
        t.cli.toLowerCase().includes(f) ||
        t.cwd.toLowerCase().includes(f),
    );
  }, [orderedTabs, tabFilter]);

  const active = orderedTabs.find((t) => t.id === activeId) ?? orderedTabs[0] ?? null;

  const tabIds = orderedTabs.map((t) => t.id);
  const split = useSplitPane(tabIds, active?.id ?? null, setActiveId);
  const terminalsRef = useRef<HTMLDivElement>(null);

  // Tell the attention watcher which terminal has the keyboard.
  const activeSessionId = split.focusedId;
  useEffect(() => {
    setWatchedSessionId(activeSessionId);
    return () => setWatchedSessionId(null);
  }, [activeSessionId, setWatchedSessionId]);

  const adoptSession = async (id: number) => {
    setOrder((prev) => {
      if (prev.includes(id)) return prev;
      const after = insertAfterRef.current;
      const at = after == null ? -1 : prev.indexOf(after);
      if (at === -1) return [...prev, id];
      return [...prev.slice(0, at + 1), id, ...prev.slice(at + 1)];
    });
    await qc.invalidateQueries({ queryKey: ["sessions"] });
    setActiveId(id);
    setFocusSessionId(id);
  };

  /** Move `fromId` to just before `beforeId` in the tab order (null = end). */
  const reorderTab = (fromId: number, beforeId: number | null) => {
    setOrder((prev) => {
      const without = prev.filter((id) => id !== fromId);
      if (beforeId == null || !without.includes(beforeId)) return [...without, fromId];
      const at = without.indexOf(beforeId);
      return [...without.slice(0, at), fromId, ...without.slice(at)];
    });
  };

  /** Commit the inline rename via the backend. */
  const commitRename = async (id: number) => {
    const title = renameDraft.trim();
    setRenamingId(null);
    try {
      await api.renameSession(id, title === "" ? null : title);
      qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (e) {
      pushToast(`Could not rename: ${String(e)}`, "error");
    }
  };

  /** Copy the shell command that launched this session to the clipboard. */
  const copySessionCommand = async (t: SessionTab) => {
    const isShell = !isAgentCli(t.cli);
    const cmd = isShell ? `${t.cli} -l` : t.cli;
    try {
      await navigator.clipboard.writeText(`cd ${t.cwd} && ${cmd}`);
      pushToast("Session command copied to clipboard", "ok");
    } catch {
      pushToast("Could not copy to clipboard", "error");
    }
  };

  const spawn = async (cli: string, args: string[], goal?: string): Promise<number | null> => {
    if (!cwd) return null;
    setBusy(true);
    setErr(null);
    setMenuOpen(false);
    // Insert the new tab directly to the right of the active one.
    insertAfterRef.current = active?.id ?? null;
    try {
      const id = await api.spawnAgent(cli, cwd, args, goal);
      await adoptSession(id);
      return id;
    } catch (e) {
      setErr(String(e));
      pushToast(`Could not start session: ${String(e)}`, "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** Reopen (resume last conversation) or fork it in this project. */
  const resume = async (cli: string, fork: boolean) => {
    if (!cwd) return;
    setBusy(true);
    setErr(null);
    setMenuOpen(false);
    setHistoryOpen(false);
    insertAfterRef.current = active?.id ?? null;
    try {
      const id = await api.resumeSession(cli, cwd, fork);
      await adoptSession(id);
      qc.invalidateQueries({ queryKey: ["sessionHistory", cwd] });
    } catch (e) {
      setErr(String(e));
      pushToast(`Could not resume ${cli}: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  /** Show two sessions side by side; with a single tab, a new shell opens beside it. */
  const toggleSplit = async () => {
    if (split.splitId != null) return split.unsplit();
    if (split.splitWithNeighbour() || !active) return;
    const mainId = active.id;
    const shellId = await spawn("zsh", ["-l"]);
    if (shellId == null) return;
    setActiveId(mainId);
    split.showBeside(shellId);
  };

  /** Save the current split layout as a named preset. */
  const savePreset = () => {
    if (split.splitId == null || active == null) return;
    const name = window.prompt("Preset name:", "My layout");
    if (!name || !name.trim()) return;
    setPresets(saveSplitPreset({ name: name.trim(), mainId: active.id, sideId: split.splitId, ratio: split.ratio }));
    pushToast(`Saved layout “${name.trim()}”`, "ok");
  };

  /** Apply a saved preset: select the main tab and show the side tab beside it. */
  const applyPreset = (p: SplitPreset) => {
    if (!tabIds.includes(p.mainId) || !tabIds.includes(p.sideId)) {
      pushToast("That layout's sessions are no longer open", "error");
      return;
    }
    setActiveId(p.mainId);
    split.showBeside(p.sideId);
    split.setRatio(p.ratio);
    setPresetsOpen(false);
  };

  const removePreset = (name: string) => {
    setPresets(deleteSplitPreset(name));
  };

  // Close presets dropdown on outside click.
  useEffect(() => {
    if (!presetsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (presetsRef.current && !presetsRef.current.contains(e.target as Node)) setPresetsOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [presetsOpen]);

  const closeTab = async (id: number) => {
    await api.killSession(id).catch(() => {});
    // Drop it from the remembered list too, so it doesn't come back on restart.
    const nextSaved = savedSessions.filter((s) => s.id !== id);
    if (nextSaved.length !== savedSessions.length) {
      setSavedSessions(nextSaved);
      api.setSavedSessions(nextSaved).catch(() => {});
    }
    qc.invalidateQueries({ queryKey: ["sessions"] });
    if (activeId === id) {
      // Activate the tab above the closed one, else the one below; closing the
      // last session leaves activeId null → the project's empty-sessions state.
      const idx = orderedTabs.findIndex((t) => t.id === id);
      const next = orderedTabs[idx - 1] ?? orderedTabs[idx + 1];
      setActiveId(next?.id ?? null);
    }
  };

  // Expose imperative controls to the command palette / global shortcuts.
  // Uses refs through kbRef so the actions always see fresh tab state.
  const actionsRef = useRef<{
    spawn: (cli: string, args: string[], goal?: string) => Promise<number | null>;
    closeTab: (id: number) => Promise<void>;
    activeId: number | null;
    tabIds: number[];
    setActiveId: (id: number) => void;
  }>({ spawn, closeTab, activeId: null, tabIds: [], setActiveId: split.selectTab });
  actionsRef.current = {
    spawn,
    closeTab,
    activeId: active?.id ?? null,
    tabIds: orderedTabs.map((t) => t.id),
    setActiveId: split.selectTab,
  };
  useEffect(() => {
    const configured = cfg
      ? selectedProject
        ? agentForProject(cfg, selectedProject)
        : selectedRoot
          ? agentForRoot(cfg, selectedRoot)
          : "claude"
      : "claude";
    setSessionActions({
      newShell: () => void actionsRef.current.spawn("zsh", ["-l"]),
      newAgent: (cli?: string) => void actionsRef.current.spawn(cli ?? configured, []),
      closeActive: () => {
        const id = actionsRef.current.activeId;
        if (id != null) void actionsRef.current.closeTab(id);
      },
      gotoTab: (index: number) => {
        const id = actionsRef.current.tabIds[index];
        if (id != null) actionsRef.current.setActiveId(id);
      },
      tabCount: () => actionsRef.current.tabIds.length,
    });
    return () => setSessionActions({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, selectedProject?.path, selectedRoot, setSessionActions]);

  // Terminal-style keybinds: ⌘1–9 → jump to tab, ⌘W → close active session (⌘T / ⌘Y are global, see App.tsx).
  // Registered globally while the Sessions view is mounted (i.e. the Focus
  // tab is Sessions); we key off a ref so the handler always sees fresh state.
  const kbRef = useRef({ spawn, closeTab, activeId, tabIds: [] as number[], setActiveId });
  kbRef.current = {
    spawn,
    closeTab,
    activeId: active?.id ?? null,
    tabIds: orderedTabs.map((t) => t.id),
    setActiveId,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      // ⌘1..⌘9 → jump to that tab (in tab-bar order).
      if (!e.shiftKey && /^[1-9]$/.test(e.key)) {
        const id = kbRef.current.tabIds[Number(e.key) - 1];
        if (id != null) {
          e.preventDefault();
          kbRef.current.setActiveId(id);
        }
        return;
      }
      if (k === "t" && !e.shiftKey) {
        // ⌘T is handled globally by App.tsx → opens the palette on "New shell in…".
        return;
      } else if (k === "w" && !e.shiftKey) {
        const id = kbRef.current.activeId;
        if (id != null) {
          e.preventDefault();
          kbRef.current.closeTab(id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!cwd || !scopeName) {
    return (
      <div className="h-full flex items-center justify-center text-dim text-[14px] p-4">
        Select a project or folder to open sessions.
      </div>
    );
  }

  const configuredAgent =
    (cfg ? (selectedProject ? agentForProject(cfg, selectedProject) : agentForRoot(cfg, selectedRoot!)) : "claude") ??
    "claude";

  return (
    <div className="h-full flex flex-col bg-bg min-h-0">
      {/* Session tab bar (outer is relative so the + menu can overflow the scroll area) */}
      <div className="relative z-30 shrink-0 border-b border-border bg-panel/60 flex items-center">
      <div className="flex-1 min-w-0 flex items-center gap-1 px-2 py-1 overflow-x-auto overflow-y-hidden">
        {filteredTabs.map((t) => {
          const i = orderedTabs.findIndex((x) => x.id === t.id);
          return (
          <button
            key={t.id}
            draggable
            onDragStart={(e) => {
              setDragId(t.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (dragId == null || dragId === t.id) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setDropBeforeId(t.id);
            }}
            onDragLeave={() => setDropBeforeId((cur) => (cur === t.id ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId != null && dragId !== t.id) reorderTab(dragId, t.id);
              setDragId(null);
              setDropBeforeId(null);
            }}
            onDragEnd={() => {
              setDragId(null);
              setDropBeforeId(null);
            }}
            className={`group inline-flex items-center gap-1.5 px-2 py-1 rounded-sm shrink-0 text-[13px] transition-colors ${
              dropBeforeId === t.id && dragId !== t.id ? "border-l-2 border-l-accent " : ""
            }${dragId === t.id ? "opacity-50 " : ""}${
              t.id === active?.id
                ? "bg-panel2 text-text border border-border-strong"
                : t.id === split.splitId
                  ? "bg-panel2/60 text-text border border-accent/40"
                  : "text-muted hover:text-text hover:bg-panel2/60 border border-transparent"
            }`}
            title={`${t.title || t.cli}  (${i < 9 ? `⌘${i + 1}` : ""})\n⌥-click: show it beside the current terminal\nDouble-click: rename\nDrag: reorder`}
            onClick={(e) => (e.altKey && t.id !== active?.id ? split.showBeside(t.id) : split.selectTab(t.id))}
            onDoubleClick={() => {
              setRenamingId(t.id);
              setRenameDraft(t.title);
            }}
          >
            {i < 9 && (
              <span className="mono text-[11px] text-faint tabular-nums">{i + 1}</span>
            )}
            <AgentStateDot state={sessionDotState({ id: t.id, cli: t.cli, last_output_at: t.lastOutputAt }, Date.now(), Boolean(attentionSessionIds[t.id]), watchingSessionIds)} className="w-2 h-2" />
            <ProjectLogo cwd={t.cwd} agent={t.cli} size={16} title={t.cli} />
            {renamingId === t.id ? (
              <input
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void commitRename(t.id);
                  if (e.key === "Escape") setRenamingId(null);
                  e.stopPropagation();
                }}
                onBlur={() => void commitRename(t.id)}
                className="max-w-[26ch] bg-panel border border-accent/40 rounded-sm px-1 py-0 text-[13px] text-text outline-none"
              />
            ) : (
              t.title && <span className="max-w-[26ch] truncate text-faint">{t.title}</span>
            )}
            <span
              role="button"
              tabIndex={-1}
              className="ml-1 p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-accent hover:bg-panel"
              title="Copy session command"
              onClick={(e) => {
                e.stopPropagation();
                copySessionCommand(t);
              }}
            >
              <Copy size={10} />
            </span>
            <span
              role="button"
              tabIndex={-1}
              className="p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-accent hover:bg-panel"
              title="Rename tab (double-click)"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingId(t.id);
                setRenameDraft(t.title);
              }}
            >
              <Pencil size={10} />
            </span>
            <span
              role="button"
              tabIndex={-1}
              className="p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-danger hover:bg-panel"
              title="Close session (⌘W)"
              onClick={(e) => {
                e.stopPropagation();
                closeTab(t.id);
              }}
            >
              <X size={10} />
            </span>
          </button>
          );
        })}
        {active && (
          <div className="relative shrink-0" ref={presetsRef}>
            <div className="flex items-center">
              <button
                className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] border transition-colors ${
                  split.splitId != null
                    ? "border-accent/50 bg-accent-soft text-accent"
                    : "border-transparent text-muted hover:text-text hover:bg-panel2"
                }`}
                title={split.splitId != null ? "Back to one terminal" : "Show two terminals side by side (⌥-click a tab to pick the second one)"}
                aria-pressed={split.splitId != null}
                onClick={() => void toggleSplit()}
              >
                <Columns2 size={13} />
                {split.splitId != null ? "Unsplit" : "Split"}
              </button>
              {split.splitId != null && (
                <button
                  className={`shrink-0 inline-flex items-center px-1 py-1 rounded-sm text-[13px] border transition-colors ${
                    presetsOpen
                      ? "border-accent/50 bg-accent-soft text-accent"
                      : "border-transparent text-faint hover:text-text hover:bg-panel2"
                  }`}
                  title="Split layout presets"
                  onClick={() => setPresetsOpen((o) => !o)}
                >
                  <ChevronDown size={10} />
                </button>
              )}
            </div>
            {presetsOpen && split.splitId != null && (
              <div className="absolute left-0 top-full mt-1 z-20 min-w-[180px] card p-1 shadow-lg shadow-black/40">
                <button
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 text-left"
                  onClick={savePreset}
                >
                  <Plus size={12} className="text-faint" />
                  Save current layout…
                </button>
                {presets.length > 0 && <div className="border-t border-border/60 my-1" />}
                {presets.map((p) => (
                  <div key={p.name} className="flex items-center gap-1 group">
                    <button
                      className="flex-1 flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 text-left truncate"
                      onClick={() => applyPreset(p)}
                      title={`Apply “${p.name}”`}
                    >
                      <Columns2 size={12} className="text-faint shrink-0" />
                      <span className="truncate">{p.name}</span>
                    </button>
                    <button
                      className="p-1 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-danger hover:bg-panel"
                      title={`Delete preset “${p.name}”`}
                      onClick={() => removePreset(p.name)}
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
        {/* Tab filter */}
        <div className="shrink-0 flex items-center">
          {filterOpen ? (
            <input
              autoFocus
              value={tabFilter}
              onChange={(e) => setTabFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setTabFilter("");
                  setFilterOpen(false);
                }
              }}
              onBlur={() => {
                if (!tabFilter) setFilterOpen(false);
              }}
              placeholder="Filter tabs…"
              className="w-32 bg-panel2 border border-border rounded-sm px-2 py-1 text-[13px] text-text placeholder:text-dim outline-none"
            />
          ) : (
            <button
              className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors"
              title="Filter session tabs"
              onClick={() => setFilterOpen(true)}
            >
              <Search size={12} />
            </button>
          )}
        </div>
        {/* Command palette */}
        <div className="shrink-0">
          <button
            className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors"
            title={`Command palette (${shortcutLabel("K")})`}
            onClick={() => openPalette()}
          >
            <span className="text-[12px] text-faint">{shortcutLabel("K")}</span>
          </button>
        </div>
        {/* History (reopen / fork last session) */}
        <div className="relative shrink-0" ref={historyRef}>
          <button
            className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              setMenuOpen(false);
              setHistoryOpen((o) => !o);
            }}
            title="Reopen or fork a previous session"
          >
            <History size={12} />
            History
            <ChevronDown size={10} className="text-faint" />
          </button>
          {historyOpen && (
            <div className="absolute right-0 top-full mt-1 z-20 w-[320px] max-h-[320px] overflow-y-auto card p-1 shadow-lg shadow-black/40">
              {!history || history.length === 0 ? (
                <div className="px-2 py-2 text-[13px] text-dim">No previous sessions in this project.</div>
              ) : (
                historyGroups.map((g, gi) => (
                  <div key={g.key}>
                    <div
                      className={`px-2 pb-0.5 text-[10.5px] uppercase tracking-wide text-faint ${
                        gi > 0 ? "mt-1 pt-2 border-t border-border/60" : "pt-1"
                      }`}
                    >
                      {g.label}
                    </div>
                    {g.items.map((h, i) => (
                      <div
                        key={`${h.cli}-${h.started_at}-${i}`}
                        className="flex items-center gap-1.5 px-2 py-1.5 rounded-sm hover:bg-panel2"
                      >
                        <AgentLogo agent={h.cli} size={13} />
                        <span
                          className="truncate text-[12.5px] text-faint min-w-0"
                          title={`${h.cwd}${h.goal ? ` — ${h.goal}` : ""}`}
                        >
                          <span className="mono text-[11px] text-dim">{folderOf(h.cwd)}</span> {h.goal ?? "no goal"}
                        </span>
                        <span className="ml-auto flex items-center gap-1.5 shrink-0">
                          <span
                            className="mono text-[11px] text-dim tabular-nums"
                            title={new Date(h.started_at * 1000).toLocaleString()}
                          >
                            {timeAgo(h.started_at)}
                          </span>
                          {isAgentCli(h.cli) ? (
                            <button
                              className="p-1 rounded-sm text-faint hover:text-accent hover:bg-panel"
                              title={`Reopen: ${h.cli} --continue`}
                              onClick={() => resume(h.cli, false)}
                            >
                              <RotateCcw size={11} />
                            </button>
                          ) : (
                            <span className="text-[11px] text-dim">shell</span>
                          )}
                          {h.cli.includes("claude") && (
                            <button
                              className="p-1 rounded-sm text-faint hover:text-accent hover:bg-panel"
                              title={`Fork: ${h.cli} --continue --fork-session`}
                              onClick={() => resume(h.cli, true)}
                            >
                              <Split size={11} />
                            </button>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
        {/* + New session */}
        <div className="relative shrink-0 mr-2 group/new" ref={menuRef}>
          <button
            className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors disabled:opacity-50"
            disabled={busy}
            onClick={() => setMenuOpen((o) => !o)}
            title="New shell session — opens in this project (⌘T)"
          >
            <Plus size={12} />
            New
            <ChevronDown size={10} className="text-faint" />
          </button>
          <div
            className={`absolute right-0 top-full mt-1 z-20 min-w-[190px] card p-1 shadow-lg shadow-black/40 ${
              menuOpen ? "block" : "hidden group-hover/new:block"
            }`}
          >
              <button
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
                onClick={() => spawn("zsh", ["-l"])}
              >
                <TerminalSquare size={13} className="text-faint" />
                Shell
                <span className="ml-auto mono text-[12px] text-faint">zsh · {shortcutLabel("T")}</span>
              </button>
              <button
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
                onClick={() => spawn(configuredAgent, [])}
              >
                <AgentLogo agent={configuredAgent} size={13} />
                Agent
                <span className="ml-auto mono text-[12px] text-faint">{shortcutLabel("Y")}</span>
              </button>
              {configuredAgent !== "claude" && (
                <button
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
                  onClick={() => spawn("claude", [])}
                >
                  <AgentLogo agent="claude" size={13} />
                  Agent
                </button>
              )}
              {configuredAgent !== "vibe" && (
                <button
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
                  onClick={() => spawn("vibe", [])}
                >
                  <AgentLogo agent="vibe" size={13} />
                  Agent
                </button>
              )}
          </div>
        </div>
      </div>

      {err && <div className="px-2.5 py-1 text-danger text-[12.5px] border-b border-border">{err}</div>}
      {tabFilter && filteredTabs.length === 0 && orderedTabs.length > 0 && (
        <div className="px-2.5 py-1 text-dim text-[12.5px] border-b border-border">
          No tabs match “{tabFilter}”.
        </div>
      )}

      {/* Terminals — every tab stays mounted (hidden when inactive) so each
          xterm keeps its scrollback when switching tabs. */}
      <div ref={terminalsRef} className="flex-1 min-h-0 overflow-hidden flex">
        {orderedTabs.map((t) => {
          const isMain = t.id === active?.id;
          const isSide = t.id === split.splitId;
          const focused = t.id === split.focusedId;
          return (
            <div
              key={t.id}
              className={`min-w-0 h-full ${isMain || isSide ? "" : "hidden"} ${
                split.splitId != null ? `border-t-2 ${focused ? "border-accent/60" : "border-transparent"}` : ""
              }`}
              style={{
                order: isSide ? 2 : 0,
                flex: split.splitId == null ? "1 1 100%" : isMain ? `0 0 ${split.ratio * 100}%` : "1 1 0",
              }}
              aria-hidden={!isMain && !isSide}
              onMouseDown={() => split.setFocusedPane(isSide ? "side" : "main")}
            >
              <XTermView sessionId={t.id} active={focused} />
            </div>
          );
        })}
        {split.splitId != null && <SplitDivider containerRef={terminalsRef} ratio={split.ratio} onChange={split.setRatio} />}
        {!active && (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-dim text-[14px] p-4 text-center">
            <span>No sessions in {scopeName} yet.</span>
            <div className="flex items-center gap-2">
              <button
                className="btn-ghost !py-1 !px-2.5 text-[13px] inline-flex items-center gap-1"
                onClick={() => spawn(configuredAgent, [])}
                title={`Start a ${configuredAgent} session`}
              >
                <AgentLogo agent={configuredAgent} size={12} />
                Start agent
              </button>
              <button
                className="btn-ghost !py-1 !px-2.5 text-[13px] inline-flex items-center gap-1"
                onClick={() => spawn("zsh", ["-l"])}
                title="New shell session — opens in this project (⌘T)"
              >
                <TerminalSquare size={12} />
                Open shell
              </button>
              {history && history.length > 0 && (
                <button
                  className="btn-ghost !py-1 !px-2.5 text-[13px] inline-flex items-center gap-1"
                  onClick={() => resume(history[0].cli, false)}
                >
                  <RotateCcw size={12} />
                  Resume last {history[0].cli}
                </button>
              )}
              <button
                className="btn-ghost !py-1 !px-2.5 text-[13px]"
                onClick={() => setFocusTab("plan")}
              >
                Plan…
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
