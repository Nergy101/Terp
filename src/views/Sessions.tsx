//! Sessions tab — the terminal workspace for a project.
//! Delegates tab bar, menus, and empty state to `./sessions/*` while keeping
//! PTY layout persistence, split state, and keyboard/command actions here.
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, drainSpawnedSessions, SESSION_SPAWNED_EVENT, type AgentSession } from "@/lib/tauri";
import { XTermView } from "@/shell/XTermView";
import { SplitDivider } from "@/shell/SplitDivider";
import { useSplitPane } from "@/views/useSplitPane";
import {
  agentForProject,
  agentForRoot,
  isAgentSession,
  sessionsForProject,
  sessionsForRoot,
} from "@/lib/agents";
import { openWithAgents, useAgentDetection } from "@/lib/agentDetection";
import { loadSplitPresets, saveSplitPreset, deleteSplitPreset, type SplitPreset } from "@/lib/splitPresets";
import { reportError } from "@/lib/errors";
import { shellQuote } from "@/lib/shell";
import { killSessionWithConfirmation } from "@/lib/sessionActions";
import { mergeWorkspaceLayout, resolveWorkspaceLayout, type WorkspaceLayout } from "@/lib/workspace";
import { useTerp } from "@/store";
import { EmptySessions } from "./sessions/EmptySessions";
import { SessionTabBar } from "./sessions/SessionTabBar";
import { workspaceLayoutFor, type SessionTab } from "./sessions/types";

// Give a newly spawned full-screen TUI a chance to draw before reattaching its
// terminal from the backend's current, correctly-sized screen snapshot.
const FRESH_SESSION_REATTACH_MS = 750;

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
    workspaceLayouts,
    setWorkspaceLayout,
    shortcutBindings,
  } = useTerp();
  const qc = useQueryClient();
  const [activeId, setActiveIdState] = useState<number | null>(focusSessionId);
  const workspaceActiveTouchedRef = useRef(false);
  const workspaceSplitTouchedRef = useRef(false);
  const setActiveId = useCallback((value: SetStateAction<number | null>) => {
    workspaceActiveTouchedRef.current = true;
    setActiveIdState(value);
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [terminalEpochs, setTerminalEpochs] = useState<Record<number, number>>({});
  const reattachTimersRef = useRef(new Map<number, number>());
  const [err, setErr] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [order, setOrder] = useState<number[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(new Set());
  const hiddenIdsRef = useRef(hiddenIds);
  hiddenIdsRef.current = hiddenIds;
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const workspaceLayoutRef = useRef<WorkspaceLayout | null>(null);
  const workspaceLayoutScopeRef = useRef<string | null>(null);
  const workspaceInitializedRef = useRef(false);
  const previousSessionIdsRef = useRef<Set<number>>(new Set());
  const insertAfterRef = useRef<number | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropBeforeId, setDropBeforeId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [tabFilter, setTabFilter] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [presets, setPresets] = useState<SplitPreset[]>(() => loadSplitPresets());
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presetsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timers = reattachTimersRef.current;
    const scheduleReattach = (id: number) => {
      const previous = timers.get(id);
      if (previous !== undefined) window.clearTimeout(previous);
      const timer = window.setTimeout(() => {
        timers.delete(id);
        setTerminalEpochs((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
      }, FRESH_SESSION_REATTACH_MS);
      timers.set(id, timer);
    };
    const flushSpawned = () => {
      for (const id of drainSpawnedSessions()) scheduleReattach(id);
    };
    window.addEventListener(SESSION_SPAWNED_EVENT, flushSpawned);
    flushSpawned();
    return () => {
      window.removeEventListener(SESSION_SPAWNED_EVENT, flushSpawned);
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const cwd = selectedProject?.path ?? selectedRoot ?? null;
  const scopeName =
    selectedProject?.name ?? (selectedRoot ? selectedRoot.split(/[\\/]/).pop() || selectedRoot : null);

  const { data: allSessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 1500,
  });
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: detectedAgents } = useAgentDetection();
  const openWithAgentChoices = openWithAgents(cfg, detectedAgents);

  const allPaths = useMemo(() => projects.map((p) => p.path), [projects]);
  const projectSessions: AgentSession[] = useMemo(() => {
    if (!cwd) return [];
    const running = (allSessions ?? []).filter((s) => s.status === "running");
    if (selectedRoot && !selectedProject) return sessionsForRoot(running, cwd, allPaths);
    return sessionsForProject(running, cwd, allPaths);
  }, [allSessions, cwd, allPaths, selectedRoot, selectedProject]);

  const pinnedSessions: AgentSession[] = useMemo(() => {
    if (focusSessionId == null) return [];
    return (allSessions ?? []).filter(
      (s) => s.id === focusSessionId && s.status === "running" && !projectSessions.some((x) => x.id === s.id),
    );
  }, [allSessions, focusSessionId, projectSessions]);
  const visibleSessions = useMemo(
    () => [...projectSessions, ...pinnedSessions],
    [projectSessions, pinnedSessions],
  );

  const planBySession = useMemo(() => {
    const m = new Map<number, string>();
    for (const ps of Object.values(planSessions)) {
      if (cwd && sessionsForProject([ps], cwd, allPaths).length > 0) m.set(ps.sessionId, ps.title);
    }
    return m;
  }, [planSessions, cwd, allPaths]);

  const tabs: SessionTab[] = useMemo(
    () =>
      visibleSessions.map((s) => {
        let title = planBySession.get(s.id) ?? s.goal ?? "";
        if (!cwd || sessionsForProject([s], cwd, allPaths).length === 0) {
          const folder = s.cwd.split(/[\\/]/).pop() || s.cwd;
          title = title ? `${title} · ${folder}` : `${s.cli} · ${folder}`;
        }
        return { id: s.id, cli: s.cli, cwd: s.cwd, title, lastOutputAt: s.last_output_at, session: s };
      }),
    [visibleSessions, planBySession, cwd, allPaths],
  );

  const sessionIdsKey = tabs.map((tab) => tab.id).join(",");
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const focusSessionRef = useRef(focusSessionId);
  focusSessionRef.current = focusSessionId;
  const splitRef = useRef<ReturnType<typeof useSplitPane> | null>(null);
  const workspaceHadSessionsRef = useRef(false);
  if (workspaceLayoutScopeRef.current !== cwd) {
    workspaceLayoutScopeRef.current = cwd;
    workspaceLayoutRef.current = cwd ? (workspaceLayouts[cwd] ?? null) : null;
    workspaceInitializedRef.current = false;
  }

  useEffect(() => {
    if (!cwd || workspaceInitializedRef.current || workspaceLayoutRef.current) return;
    const saved = workspaceLayouts[cwd];
    if (saved) workspaceLayoutRef.current = saved;
  }, [cwd, workspaceLayouts]);

  useEffect(() => {
    setActiveIdState(focusSessionId);
    workspaceActiveTouchedRef.current = false;
    workspaceSplitTouchedRef.current = false;
    setOrder([]);
    setHiddenIds(new Set());
    setWorkspaceReady(false);
    workspaceHadSessionsRef.current = false;
    workspaceInitializedRef.current = false;
    previousSessionIdsRef.current = new Set();
    setMenuOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd]);

  useEffect(() => {
    if (focusSessionId == null) return;
    setActiveId(focusSessionId);
    setHiddenIds((current) => {
      if (!current.has(focusSessionId)) return current;
      const next = new Set(current);
      next.delete(focusSessionId);
      return next;
    });
  }, [focusSessionId, setActiveId]);

  useEffect(() => {
    if (!cwd) return;
    const currentTabs = tabsRef.current;
    const sessions = currentTabs.map((tab) => tab.session);
    const liveIds = new Set(sessions.map((session) => session.id));
    const deadSessionIds = [...previousSessionIdsRef.current].filter((id) => !liveIds.has(id));
    const saved = workspaceLayoutRef.current;
    const hasSavedLayout = Boolean(
      saved && (saved.tabOrder.length > 0 || saved.active || saved.split || saved.hidden.length > 0),
    );
    const focused = focusSessionRef.current;
    if (sessions.length > 0) workspaceHadSessionsRef.current = true;
    if (
      !workspaceInitializedRef.current &&
      hasSavedLayout &&
      sessions.length === 0 &&
      !workspaceHadSessionsRef.current
    )
      return;

    if (!workspaceInitializedRef.current) {
      if (saved && hasSavedLayout) {
        const resolved = resolveWorkspaceLayout(saved, sessions);
        const hidden = new Set(resolved.hiddenIds);
        if (focused != null) hidden.delete(focused);
        setOrder(resolved.order);
        setHiddenIds(hidden);
        setActiveIdState((current) => {
          if (focused != null && sessions.some((session) => session.id === focused)) return focused;
          if (current != null && resolved.order.includes(current) && !hidden.has(current)) return current;
          return resolved.activeId;
        });
        splitRef.current?.restore({
          splitId: resolved.splitId != null && !hidden.has(resolved.splitId) ? resolved.splitId : null,
          ratio: resolved.ratio,
          focusedPane: resolved.focusedPane,
        });
      } else {
        setOrder((current) => {
          const known = new Set(current);
          return [...current, ...sessions.map((session) => session.id).filter((id) => !known.has(id))];
        });
        setHiddenIds(new Set());
        setActiveIdState((current) => {
          if (focused != null && sessions.some((session) => session.id === focused)) return focused;
          if (current != null && sessions.some((session) => session.id === current)) return current;
          return sessions[0]?.id ?? null;
        });
      }
      workspaceInitializedRef.current = true;
    } else {
      const hidden = hiddenIdsRef.current;
      setOrder((current) => {
        const known = new Set(current);
        return [...current, ...sessions.map((session) => session.id).filter((id) => !known.has(id))];
      });
      setActiveIdState((current) => {
        if (focused != null && liveIds.has(focused) && !hidden.has(focused)) return focused;
        if (current != null && liveIds.has(current) && !hidden.has(current)) return current;
        return sessions.find((session) => !hidden.has(session.id))?.id ?? null;
      });
      splitRef.current?.prune(deadSessionIds);
    }
    previousSessionIdsRef.current = liveIds;
    setWorkspaceReady(true);
  }, [cwd, sessionIdsKey]);

  useEffect(() => {
    if (activeId == null) return;
    const t = setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    return () => clearTimeout(t);
  }, [activeId]);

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

  const { data: history } = useQuery({
    queryKey: ["sessionHistory", cwd],
    queryFn: () => api.sessionHistory(cwd!),
    enabled: !!cwd,
    refetchInterval: historyOpen ? 3000 : false,
  });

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

  const visibleOrderedTabs = useMemo(
    () => orderedTabs.filter((tab) => !hiddenIds.has(tab.id)),
    [orderedTabs, hiddenIds],
  );

  const filteredTabs = useMemo(() => {
    const f = tabFilter.trim().toLowerCase();
    if (!f) return visibleOrderedTabs;
    return visibleOrderedTabs.filter(
      (t) =>
        t.title.toLowerCase().includes(f) ||
        t.cli.toLowerCase().includes(f) ||
        t.cwd.toLowerCase().includes(f),
    );
  }, [visibleOrderedTabs, tabFilter]);

  const active = visibleOrderedTabs.find((t) => t.id === activeId) ?? visibleOrderedTabs[0] ?? null;

  const tabIds = visibleOrderedTabs.map((t) => t.id);
  const tabIdsKey = tabIds.join(",");
  useEffect(() => {
    if (!workspaceReady || activeId == null) return;
    const ids = tabIdsKey ? tabIdsKey.split(",").map(Number) : [];
    if (!ids.includes(activeId)) setActiveIdState(ids[0] ?? null);
  }, [workspaceReady, activeId, tabIdsKey]);

  const handleSplitActiveChange = useCallback(
    (id: number) => {
      workspaceSplitTouchedRef.current = true;
      setActiveId(id);
    },
    [setActiveId],
  );
  const split = useSplitPane(tabIds, active?.id ?? null, handleSplitActiveChange);
  splitRef.current = split;
  // Only visible terminals are mounted. Inactive xterms can remain paused in
  // WKWebView and cannot measure themselves while display:none; the backend
  // replays buffered output when a terminal is attached again.
  const displayedTabs = orderedTabs.filter((tab) => tab.id === active?.id || tab.id === split.splitId);
  const showBeside = (id: number) => {
    workspaceSplitTouchedRef.current = true;
    split.showBeside(id);
  };
  const unsplit = () => {
    workspaceSplitTouchedRef.current = true;
    split.unsplit();
  };
  const changeSplitRatio = (value: number) => {
    workspaceSplitTouchedRef.current = true;
    split.setRatio(value);
  };

  const runtimeWorkspaceLayout = workspaceLayoutFor(orderedTabs, active, split, hiddenIds);
  const runtimeWorkspaceLayoutKey = JSON.stringify(runtimeWorkspaceLayout);
  useEffect(() => {
    if (!cwd || !workspaceReady) return;
    const current = JSON.parse(runtimeWorkspaceLayoutKey) as WorkspaceLayout;
    const saved = workspaceLayoutRef.current ?? { tabOrder: [], active: null, split: null, hidden: [] };
    const merged = mergeWorkspaceLayout(
      saved,
      current,
      tabsRef.current.map((tab) => tab.session),
      {
        activeTouched: workspaceActiveTouchedRef.current,
        splitTouched: workspaceSplitTouchedRef.current,
      },
    );
    if (merged.complete) workspaceLayoutRef.current = merged.layout;
    setWorkspaceLayout(cwd, merged.layout);
  }, [cwd, workspaceReady, runtimeWorkspaceLayoutKey, setWorkspaceLayout]);
  const terminalsRef = useRef<HTMLDivElement>(null);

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

  const reorderTab = (fromId: number, beforeId: number | null) => {
    setOrder((prev) => {
      const without = prev.filter((id) => id !== fromId);
      if (beforeId == null || !without.includes(beforeId)) return [...without, fromId];
      const at = without.indexOf(beforeId);
      return [...without.slice(0, at), fromId, ...without.slice(at)];
    });
  };

  const commitRename = async (id: number) => {
    const title = renameDraft.trim();
    setRenamingId(null);
    try {
      await api.renameSession(id, title === "" ? null : title);
      qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (e) {
      pushToast(`Could not rename: ${String(e)}`, "error", [
        { label: "Retry", onClick: () => void commitRename(id) },
      ]);
    }
  };

  const copyToClipboard = async (text: string, success: string, failure: string) => {
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(text);
        pushToast(success, "ok");
      } catch (error) {
        pushToast(`${failure}: ${String(error)}`, "error", [{ label: "Retry", onClick: () => void copy() }]);
      }
    };
    await copy();
  };

  const copySessionCommand = async (t: SessionTab) => {
    const isShell = !isAgentSession(t.session);
    const cmd = isShell ? `${t.cli} -l` : t.cli;
    await copyToClipboard(
      `cd ${shellQuote(t.cwd)} && ${cmd}`,
      "Session command copied to clipboard",
      "Could not copy to clipboard",
    );
  };

  const copySessionPath = async (t: SessionTab) => {
    await copyToClipboard(t.cwd, "Session path copied to clipboard", "Could not copy path");
  };

  const spawn = async (cli: string, args: string[], goal?: string): Promise<number | null> => {
    if (!cwd) return null;
    setBusy(true);
    setErr(null);
    setMenuOpen(false);
    insertAfterRef.current = active?.id ?? null;
    try {
      const id = await api.spawnAgent(cli, cwd, args, goal);
      await adoptSession(id);
      return id;
    } catch (e) {
      setErr(String(e));
      pushToast(`Could not start session: ${String(e)}`, "error", [
        { label: "Retry", onClick: () => void spawn(cli, args, goal) },
      ]);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const resume = async (cli: string, fork: boolean, model?: string | null) => {
    if (!cwd) return;
    setBusy(true);
    setErr(null);
    setMenuOpen(false);
    setHistoryOpen(false);
    insertAfterRef.current = active?.id ?? null;
    try {
      const id = await api.resumeSession(cli, cwd, fork, model);
      await adoptSession(id);
      qc.invalidateQueries({ queryKey: ["sessionHistory", cwd] });
    } catch (e) {
      setErr(String(e));
      pushToast(`Could not resume ${cli}: ${String(e)}`, "error", [
        { label: "Retry", onClick: () => void resume(cli, fork, model) },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const toggleSplit = async () => {
    if (split.splitId != null) return unsplit();
    if (!active) return;
    if (split.splitWithNeighbour()) {
      workspaceSplitTouchedRef.current = true;
      return;
    }
    const mainId = active.id;
    const shellId = await spawn("zsh", ["-l"]);
    if (shellId == null) return;
    setActiveId(mainId);
    showBeside(shellId);
  };

  const savePreset = () => {
    if (split.splitId == null || active == null) return;
    const name = window.prompt("Preset name:", "My layout");
    if (!name || !name.trim()) return;
    setPresets(
      saveSplitPreset({ name: name.trim(), mainId: active.id, sideId: split.splitId, ratio: split.ratio }),
    );
    pushToast(`Saved layout “${name.trim()}”`, "ok");
  };

  const applyPreset = (p: SplitPreset) => {
    if (!tabIds.includes(p.mainId) || !tabIds.includes(p.sideId)) {
      pushToast("That layout's sessions are no longer open", "error");
      return;
    }
    setActiveId(p.mainId);
    showBeside(p.sideId);
    changeSplitRatio(p.ratio);
    setPresetsOpen(false);
  };

  const removePreset = (name: string) => setPresets(deleteSplitPreset(name));

  useEffect(() => {
    if (!presetsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (presetsRef.current && !presetsRef.current.contains(e.target as Node)) setPresetsOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [presetsOpen]);

  const selectNeighbor = (id: number) => {
    setActiveId((current) => {
      if (current !== id) return current;
      const remaining = visibleOrderedTabs.filter((tab) => tab.id !== id);
      const index = visibleOrderedTabs.findIndex((tab) => tab.id === id);
      return remaining[Math.max(0, index - 1)]?.id ?? null;
    });
  };

  const clearRemovedFocus = (id: number) => {
    if (focusSessionRef.current === id) setFocusSessionId(null);
  };

  const collapseAndSelectAfterRemoval = (id: number) => {
    if (split.splitId === id) {
      unsplit();
      return;
    }
    if (active?.id === id && split.splitId != null) {
      const survivor = split.splitId;
      unsplit();
      setActiveId(survivor);
      return;
    }
    selectNeighbor(id);
  };

  /** Hide only the tab. The PTY, saved session, and scrollback stay alive. */
  const hideTab = (id: number) => {
    clearRemovedFocus(id);
    setHiddenIds((current) => new Set(current).add(id));
    collapseAndSelectAfterRemoval(id);
    pushToast("Session tab hidden — process is still running", "info");
  };

  /** Kill is separate from hiding and always goes through confirmation. */
  const killTab = async (id: number) => {
    const tab = orderedTabs.find((item) => item.id === id);
    if (!tab) return;
    await killSessionWithConfirmation(tab.session, {
      onKilled: () => {
        clearRemovedFocus(id);
        const nextSaved = savedSessions.filter((session) => session.id !== id);
        if (nextSaved.length !== savedSessions.length) {
          setSavedSessions(nextSaved);
          api
            .setSavedSessions(nextSaved)
            .catch((error) =>
              reportError(error, "Could not update saved sessions", [
                { label: "Retry", onClick: () => void api.setSavedSessions(nextSaved).catch(() => {}) },
              ]),
            );
        }
        setHiddenIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
        setOrder((current) => current.filter((tabId) => tabId !== id));
        collapseAndSelectAfterRemoval(id);
        void qc.invalidateQueries({ queryKey: ["sessions"] });
      },
    });
  };

  const actionsRef = useRef<{
    spawn: (cli: string, args: string[], goal?: string) => Promise<number | null>;
    hideTab: (id: number) => void;
    killTab: (id: number) => Promise<void>;
    split: () => Promise<void>;
    targetId: number | null;
    tabIds: number[];
    setActiveId: (id: number) => void;
  }>({
    spawn,
    hideTab,
    killTab,
    split: toggleSplit,
    targetId: null,
    tabIds: [],
    setActiveId: split.selectTab,
  });
  actionsRef.current = {
    spawn,
    hideTab,
    killTab,
    split: toggleSplit,
    targetId: split.focusedId ?? active?.id ?? null,
    tabIds,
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
      split: () => void actionsRef.current.split(),
      closeActive: () => {
        const id = actionsRef.current.targetId;
        if (id != null) void actionsRef.current.killTab(id);
      },
      hideActive: () => {
        const id = actionsRef.current.targetId;
        if (id != null) actionsRef.current.hideTab(id);
      },
      killActive: () => {
        const id = actionsRef.current.targetId;
        if (id != null) void actionsRef.current.killTab(id);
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

  if (!cwd || !scopeName) {
    return (
      <div className="h-full flex items-center justify-center text-dim text-[14px] p-4">
        Select a project or folder to open sessions.
      </div>
    );
  }

  const configuredAgent =
    (cfg
      ? selectedProject
        ? agentForProject(cfg, selectedProject)
        : agentForRoot(cfg, selectedRoot!)
      : "claude") ?? "claude";

  return (
    <div className="h-full flex flex-col bg-bg min-h-0">
      <SessionTabBar
        scopeCwd={cwd}
        filteredTabs={filteredTabs}
        visibleOrderedTabs={visibleOrderedTabs}
        active={active}
        splitId={split.splitId}
        attentionSessionIds={attentionSessionIds}
        watchingSessionIds={watchingSessionIds}
        shortcutBindings={shortcutBindings}
        dragId={dragId}
        dropBeforeId={dropBeforeId}
        renamingId={renamingId}
        renameDraft={renameDraft}
        presets={presets}
        presetsOpen={presetsOpen}
        presetsRef={presetsRef}
        filterOpen={filterOpen}
        tabFilter={tabFilter}
        menuOpen={menuOpen}
        menuRef={menuRef}
        historyOpen={historyOpen}
        historyRef={historyRef}
        history={history}
        busy={busy}
        configuredAgent={configuredAgent}
        openWithAgentChoices={openWithAgentChoices}
        onDragStart={setDragId}
        onDragOver={setDropBeforeId}
        onDragLeave={(id) => setDropBeforeId((cur) => (cur === id ? null : cur))}
        onDrop={(id) => {
          if (dragId != null && dragId !== id) reorderTab(dragId, id);
          setDragId(null);
          setDropBeforeId(null);
        }}
        onDragEnd={() => {
          setDragId(null);
          setDropBeforeId(null);
        }}
        onSelectTab={split.selectTab}
        onShowBeside={showBeside}
        onStartRename={(t) => {
          setRenamingId(t.id);
          setRenameDraft(t.title);
        }}
        onRenameDraftChange={setRenameDraft}
        onCommitRename={(id) => void commitRename(id)}
        onCancelRename={() => setRenamingId(null)}
        onCopyPath={(t) => void copySessionPath(t)}
        onCopyCommand={(t) => void copySessionCommand(t)}
        onKillTab={(id) => void killTab(id)}
        onToggleSplit={() => void toggleSplit()}
        onTogglePresets={() => setPresetsOpen((o) => !o)}
        onSavePreset={savePreset}
        onApplyPreset={applyPreset}
        onRemovePreset={removePreset}
        onOpenFilter={() => setFilterOpen(true)}
        onFilterChange={setTabFilter}
        onCloseFilter={() => {
          setTabFilter("");
          setFilterOpen(false);
        }}
        onOpenPalette={() => openPalette()}
        onToggleHistory={() => {
          setMenuOpen(false);
          setHistoryOpen((o) => !o);
        }}
        onToggleMenu={() => setMenuOpen((o) => !o)}
        onSpawn={(cli, args) => void spawn(cli, args)}
        onResume={(cli, fork, model) => void resume(cli, fork, model)}
      />

      {err && <div className="px-2.5 py-1 text-danger text-[12.5px] border-b border-border">{err}</div>}
      {tabFilter && filteredTabs.length === 0 && visibleOrderedTabs.length > 0 && (
        <div className="px-2.5 py-1 text-dim text-[12.5px] border-b border-border">
          No tabs match “{tabFilter}”.
        </div>
      )}

      <div ref={terminalsRef} className="flex-1 min-h-0 overflow-hidden flex">
        {displayedTabs.map((t) => {
          const isMain = t.id === active?.id;
          const isSide = t.id === split.splitId;
          const focused = t.id === split.focusedId;
          return (
            <div
              key={t.id}
              className={`min-w-0 h-full ${
                split.splitId != null
                  ? `border-t-2 ${focused ? "border-accent/60" : "border-transparent"}`
                  : ""
              }`}
              style={{
                order: isSide ? 2 : 0,
                flex: split.splitId == null ? "1 1 100%" : isMain ? `0 0 ${split.ratio * 100}%` : "1 1 0",
              }}
              onMouseDown={() => split.setFocusedPane(isSide ? "side" : "main")}
            >
              <XTermView
                key={`${t.id}:${t.cli}:${terminalEpochs[t.id] ?? 0}`}
                sessionId={t.id}
                active={focused}
              />
            </div>
          );
        })}
        {split.splitId != null && (
          <SplitDivider containerRef={terminalsRef} ratio={split.ratio} onChange={changeSplitRatio} />
        )}
        {!active && (
          <EmptySessions
            scopeName={scopeName}
            configuredAgent={configuredAgent}
            shortcutBindings={shortcutBindings}
            latestHistory={history?.[0]}
            onSpawn={(cli, args) => void spawn(cli, args)}
            onResume={(cli, fork, model) => void resume(cli, fork, model)}
            onPlan={() => setFocusTab("plan")}
          />
        )}
      </div>
    </div>
  );
}
