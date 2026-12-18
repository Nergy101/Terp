//! ⌘K command palette — cmdk. Delegates target picking, entry construction, and
//! fuzzy ranking/grouping to `./TargetPicker`, `./buildEntries`, and `./types`.
import { useEffect, useMemo, useRef, useState } from "react";
import { Command } from "cmdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTerp } from "@/store";
import { loadRecentCommands, pushRecentCommand } from "@/lib/recentCommands";
import { api } from "@/lib/tauri";
import { agentForProject, agentForRoot, rootEntryForRoot, sessionBelongsTo } from "@/lib/agents";
import { buildPaletteEntries } from "./buildEntries";
import { TargetPicker } from "./TargetPicker";
import { filterAndRankEntries, groupPaletteEntries, type PaletteTarget, type PendingAction } from "./types";

export function CommandPalette() {
  const {
    paletteOpen,
    setPaletteOpen,
    projects,
    selectProject,
    selectRoot,
    selectedProject,
    selectedRoot,
    setSettingsOpen,
    setMode,
    setFocusTab,
    setFocusSessionId,
    setPendingWorkflow,
    sessionActions,
    setCheatsheetOpen,
    pushToast,
    shortcutBindings,
  } = useTerp();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [projectOnly, setProjectOnly] = useState(false);
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentCommands());

  const palettePreset = useTerp((s) => s.palettePreset);
  const paletteWasOpen = useRef(false);
  const pickerOpeningRef = useRef(false);

  const selectTarget = (t: PaletteTarget) => {
    if (t.kind === "root") selectRoot(t.path);
    else {
      const p = projects.find((x) => x.path === t.path);
      if (p) selectProject(p);
    }
  };

  const openPicker = (action: PendingAction) => {
    pickerOpeningRef.current = true;
    setQuery("");
    setPending(action);
  };

  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    enabled: paletteOpen,
    refetchInterval: paletteOpen ? 1500 : false,
  });
  const { data: worktrees } = useQuery({
    queryKey: ["worktrees", selectedProject?.path],
    queryFn: () => api.listWorktrees(selectedProject!.path),
    enabled: paletteOpen && !!selectedProject,
  });
  const { data: boards } = useQuery({
    queryKey: ["boards"],
    queryFn: api.listBoards,
    enabled: paletteOpen,
    refetchInterval: paletteOpen ? 5000 : false,
  });
  const { data: cfg } = useQuery({
    queryKey: ["config"],
    queryFn: api.getConfig,
    enabled: paletteOpen,
  });

  const newShellAction: PendingAction = {
    title: "New shell in…",
    placeholder: "Pick a folder or project for the new shell…",
    run: async (t) => {
      try {
        const id = await api.spawnAgent("zsh", t.path, ["-l"]);
        qc.invalidateQueries({ queryKey: ["sessions"] });
        selectTarget(t);
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      } catch (e) {
        pushToast(`Could not start shell: ${String(e)}`, "error");
      }
    },
  };
  const newAgentAction: PendingAction = {
    title: "New agent in…",
    placeholder: "Pick a folder or project for the new agent…",
    run: async (t) => {
      const fresh = (qc.getQueryData<typeof cfg>(["config"]) ?? cfg) as typeof cfg;
      const agent =
        t.kind === "root" ? agentForRoot(fresh, t.path) : agentForProject(fresh, { root: t.root });
      try {
        const id = await api.spawnAgent(agent, t.path, []);
        qc.invalidateQueries({ queryKey: ["sessions"] });
        selectTarget(t);
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      } catch (e) {
        pushToast(`Could not start ${agent}: ${String(e)}`, "error");
      }
    },
  };
  const openProjectAction: PendingAction = {
    title: "Open project…",
    placeholder: "Pick a project to open in its session…",
    projectsOnly: true,
    run: (t) => {
      const p = projects.find((x) => x.path === t.path);
      if (!p) return;
      const allPaths = projects.map((x) => x.path);
      const running = (sessions ?? []).find(
        (s) => s.status === "running" && sessionBelongsTo(s.cwd, p.path, allPaths),
      );
      selectProject(p);
      if (running) setFocusSessionId(running.id);
      setFocusTab("sessions");
      setMode("focus");
    },
  };

  useEffect(() => {
    if (!paletteOpen) {
      paletteWasOpen.current = false;
      return;
    }
    const justOpened = !paletteWasOpen.current;
    paletteWasOpen.current = true;
    if (!justOpened && !palettePreset) return;
    if (palettePreset) {
      useTerp.getState().setPalettePreset(null);
      setQuery("");
      if (palettePreset === "switch-project") {
        setProjectOnly(true);
        setPending(null);
      } else {
        setProjectOnly(false);
        pickerOpeningRef.current = true;
        setPending(
          palettePreset === "new-shell"
            ? newShellAction
            : palettePreset === "new-agent"
              ? newAgentAction
              : openProjectAction,
        );
      }
    } else {
      setQuery("");
      setPending(null);
      setProjectOnly(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteOpen, palettePreset]);

  useEffect(() => {
    if (!paletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pending) {
        e.preventDefault();
        e.stopPropagation();
        setPending(null);
        setQuery("");
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [paletteOpen, pending]);

  const targets = useMemo<PaletteTarget[]>(() => {
    const roots: PaletteTarget[] = [];
    const seen = new Set<string>();
    for (const p of projects) {
      if (!p.root || seen.has(p.root)) continue;
      seen.add(p.root);
      roots.push({
        kind: "root",
        path: p.root,
        name: rootEntryForRoot(cfg, p.root)?.[0] ?? p.root.replace(/^\/Users\/[^/]+/, "~"),
      });
    }
    if (selectedRoot && !seen.has(selectedRoot)) {
      roots.push({
        kind: "root",
        path: selectedRoot,
        name: rootEntryForRoot(cfg, selectedRoot)?.[0] ?? selectedRoot.replace(/^\/Users\/[^/]+/, "~"),
      });
    }
    return [
      ...roots,
      ...projects.map((p) => ({ kind: "project" as const, path: p.path, name: p.name, root: p.root })),
    ];
  }, [projects, cfg, selectedRoot]);

  const entries = useMemo(
    () =>
      buildPaletteEntries({
        projects,
        sessions,
        worktrees,
        boards,
        selectedProject,
        sessionActions,
        shortcutBindings,
        qc,
        openPicker,
        selectTarget,
        selectProject,
        setMode,
        setFocusTab,
        setFocusSessionId,
        setPendingWorkflow,
        workflows: cfg?.workflows ?? [],
        setCheatsheetOpen,
        setSettingsOpen,
        pushToast,
        openProjectAction,
        newShellAction,
        newAgentAction,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      projects,
      sessions,
      worktrees,
      boards,
      selectedProject,
      selectedRoot,
      selectRoot,
      cfg,
      sessionActions,
      shortcutBindings,
      qc,
      pushToast,
      setMode,
      setCheatsheetOpen,
      setSettingsOpen,
      selectProject,
      setFocusTab,
      setFocusSessionId,
    ],
  );

  const q = query.trim();
  const visible = useMemo(
    () => filterAndRankEntries(entries, q, projectOnly, recentIds),
    [entries, q, projectOnly, recentIds],
  );
  const grouped = useMemo(() => groupPaletteEntries(visible), [visible]);

  if (!paletteOpen) return null;
  const close = () => setPaletteOpen(false);

  if (pending) {
    return (
      <TargetPicker
        pending={pending}
        query={query}
        targets={targets}
        cfg={cfg}
        onQueryChange={setQuery}
        onBack={() => {
          setPending(null);
          setQuery("");
        }}
        onClose={close}
        onError={(msg) => pushToast(msg, "error")}
      />
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-start justify-center pt-[10vh] px-3"
      onClick={close}
    >
      <div
        className="w-[560px] max-w-full max-h-[85vh] flex flex-col bg-panel border border-border-strong rounded-[10px] shadow-overlay overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Terp command palette" shouldFilter={false} loop>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                projectOnly ? "Switch to project…" : "Search projects, sessions, worktrees, cards, actions…"
              }
              className="w-full bg-transparent py-3 text-[15.5px] text-text placeholder:text-dim outline-none"
            />
          </div>
          <Command.List ref={listRef} className="flex-1 min-h-0 max-h-[55vh] overflow-y-auto p-1.5">
            {grouped.length === 0 && (
              <div className="px-2 py-3 text-[14px] text-dim">No matches for “{q}”.</div>
            )}
            {grouped.map((g) => (
              <Command.Group
                key={g.name}
                heading={g.name}
                className="[&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:text-faint [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
              >
                {g.items.map((e) => (
                  <Command.Item
                    key={e.id}
                    value={e.id}
                    disabled={e.disabled}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-sm text-[14.5px] text-muted aria-selected:bg-panel2 aria-selected:text-text aria-disabled:opacity-40 cursor-pointer"
                    onSelect={async () => {
                      pickerOpeningRef.current = false;
                      try {
                        const r = e.onSelect();
                        if (!pickerOpeningRef.current) {
                          setRecentIds(pushRecentCommand(e.id));
                          close();
                        }
                        await r;
                      } catch (err) {
                        pushToast(String(err), "error");
                      }
                    }}
                  >
                    {e.label}
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
