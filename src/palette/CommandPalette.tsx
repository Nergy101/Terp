//! ⌘K command palette — cmdk. Fuzzy over projects, sessions, worktrees, boards, actions.
//! Manual filtering (shouldFilter=false): every item carries a `keywords` string
//! and only items matching the query are rendered, so Enter always picks the
//! first *matching* item and typing narrows everything (actions included).
import { THEMES } from "@/brand/terpData";
import type { Theme } from "@/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { Command } from "cmdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTerp } from "@/store";
import { loadRecentCommands, pushRecentCommand } from "@/lib/recentCommands";
import { shortcutLabelFor } from "@/lib/shortcut";
import { api, type AgentSession } from "@/lib/tauri";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentForProject, agentForRoot, rootEntryForRoot, sessionBelongsTo } from "@/lib/agents";
import {
  GitBranch,
  GitCompare,
  RotateCcw,
  SunMoon,
  FolderGit2,
  Keyboard,
  Kanban,
  Play,
  Plus,
  Settings,
  Square,
  Terminal,
  Wrench,
} from "@/shell/icons";

interface Entry {
  id: string;
  group: string;
  keywords: string;
  label: React.ReactNode;
  onSelect: () => void | Promise<void>;
  disabled?: boolean;
  rank?: number;
}

/** A target a command acts on: a folder root or a project. */
type PaletteTarget =
  | { kind: "root"; path: string; name: string }
  | { kind: "project"; path: string; name: string; root: string };

/** A command that needs a target: selecting it opens the second-stage picker. */
interface PendingAction {
  title: string;
  placeholder: string;
  run: (t: PaletteTarget) => void | Promise<void>;
  /** Only offer projects as targets (⌘F quick-find), not folder roots. */
  projectsOnly?: boolean;
}

const GROUPS = [
  "Recent",
  "Actions",
  "Sessions",
  "Running sessions",
  "Project actions",
  "Worktrees",
  "Board cards",
  "Projects",
];

/** Subsequence match: every query char appears in order in the text. */
function fuzzy(haystack: string, needle: string): boolean {
  if (!needle) return true;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  const words = n.split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => {
    if (h.includes(w)) return true;
    let i = 0;
    for (const ch of h) {
      if (ch === w[i]) i++;
      if (i === w.length) return true;
    }
    return false;
  });
}

/** The theme after `current` in the Settings order (wraps around). */
function nextTheme(current: Theme) {
  const i = THEMES.findIndex((t) => t.id === current);
  return THEMES[(i + 1) % THEMES.length];
}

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
    sessionActions,
    setCheatsheetOpen,
    pushToast,
    shortcutBindings,
  } = useTerp();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  // Second-stage picker: a command that needs a target (project or folder root)
  // opens a nested palette-like list to choose that target.
  const [pending, setPending] = useState<PendingAction | null>(null);
  // ⌘P mode: show only projects (and folders), no actions/sessions/etc.
  const [projectOnly, setProjectOnly] = useState(false);
  // Recently used command ids (for the empty-query "Recent" group).
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentCommands());

  // On open: start fresh, or go straight to the picker if a preset was set
  // (⌘T → new shell, ⌘Y → new agent). The preset is consumed (cleared), so we
  // remember whether the palette was already open to avoid resetting `pending`
  // on the re-render that clears it.
  const palettePreset = useTerp((s) => s.palettePreset);
  const paletteWasOpen = useRef(false);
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

  // Esc closes the picker back to the main palette (or closes the palette).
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
    // Capture phase so the picker handles Esc before the palette close handler.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [paletteOpen, pending]);

  // Data for palette entries (sessions, worktrees of the selected project, boards).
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

  const q = query.trim();

  /** Targets a command can act on: configured folder roots first, then projects. */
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

  /** Select the picked target (project or folder root) and focus it. */
  const selectTarget = (t: PaletteTarget) => {
    if (t.kind === "root") selectRoot(t.path);
    else {
      const p = projects.find((x) => x.path === t.path);
      if (p) selectProject(p);
    }
  };

  const pickerOpeningRef = useRef(false);
  const openPicker = (action: PendingAction) => {
    pickerOpeningRef.current = true;
    setQuery("");
    setPending(action);
  };

  // ⌘T / ⌘Y: the palette opens directly on the "New shell in…" / "New agent
  // in…" target picker (folder root or project).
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
      // Read fresh config at run time (the palette's config query may have
      // resolved after this closure was created).
      const fresh = (qc.getQueryData<typeof cfg>(["config"]) ?? cfg) as typeof cfg;
      const agent = t.kind === "root" ? agentForRoot(fresh, t.path) : agentForProject(fresh, { root: t.root });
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

  // ⌘F: quick-find a project and open it in its session — go into the running
  // session when the project has one, otherwise land on its Sessions tab.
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

  // ===== All entries =====
  const entries: Entry[] = useMemo(() => {
    const out: Entry[] = [];

    // Actions
    out.push({
      id: "act-home",
      group: "Actions",
      keywords: "go home esc",
      rank: 1,
      label: (
        <>
          <Wrench size={13} className="text-accent" /> Go Home{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">Esc</kbd>
        </>
      ),
      onSelect: () => setMode("home"),
    });
    out.push({
      id: "act-shortcuts",
      group: "Actions",
      keywords: "keyboard shortcuts cheatsheet keybinds",
      rank: 2,
      label: (
        <>
          <Keyboard size={13} className="text-accent" /> Keyboard shortcuts{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">?</kbd>
        </>
      ),
      onSelect: () => setCheatsheetOpen(true),
    });
    out.push({
      id: "act-theme",
      group: "Actions",
      keywords: "theme dark light appearance mode toggle colour delft handheld sunset winter night",
      rank: 2.5,
      label: (
        <>
          <SunMoon size={13} className="text-accent" /> Next theme:{" "}
          {nextTheme(useTerp.getState().theme).name}
        </>
      ),
      onSelect: () => {
        useTerp.getState().setTheme(nextTheme(useTerp.getState().theme).id);
      },
    });
    out.push({
      id: "act-open-project",
      group: "Actions",
      keywords: "open project find quick jump session search",
      rank: 2.2,
      label: (
        <>
          <FolderGit2 size={13} className="text-accent" /> Quick-find project…{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">{shortcutLabelFor("project-find", shortcutBindings)}</kbd>
        </>
      ),
      onSelect: () => openPicker(openProjectAction),
    });
    out.push({
      id: "act-settings",
      group: "Actions",
      keywords: "settings preferences config",
      rank: 3,
      label: (
        <>
          <Settings size={13} className="text-accent" /> Settings{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">{shortcutLabelFor("settings", shortcutBindings)}</kbd>
        </>
      ),
      onSelect: () => setSettingsOpen(true),
    });

    // Session actions — selecting one asks for the target (folder root or project).
    out.push({
      id: "act-new-shell",
      group: "Sessions",
      keywords: "new shell terminal zsh pick project folder",
      rank: 1,
      label: (
        <>
          <Plus size={13} className="text-accent" /> New shell in …{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">{shortcutLabelFor("new-shell", shortcutBindings)}</kbd>
        </>
      ),
      onSelect: () => openPicker(newShellAction),
    });
    out.push({
      id: "act-new-agent",
      group: "Sessions",
      keywords: "new agent claude vibe codex gemini opencode hermes pick project folder",
      rank: 2,
      label: (
        <>
          <Play size={13} className="text-accent" /> New agent in …{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">{shortcutLabelFor("new-agent", shortcutBindings)}</kbd>
        </>
      ),
      onSelect: () => openPicker(newAgentAction),
    });
    if (sessionActions.closeActive) {
      out.push({
        id: "act-hide-session",
        group: "Sessions",
        keywords: "hide close active session tab keep running",
        rank: 3,
        label: (
          <>
            <Square size={13} className="text-accent" /> Hide active session tab{" "}
            <kbd className="ml-auto mono text-[12px] text-dim">{shortcutLabelFor("session-hide", shortcutBindings)}</kbd>
          </>
        ),
        onSelect: () => sessionActions.closeActive?.(),
      });
    }
    if (sessionActions.killActive) {
      out.push({
        id: "act-kill-session",
        group: "Sessions",
        keywords: "kill stop active session process terminal",
        rank: 3.5,
        label: (
          <>
            <Square size={13} className="text-danger" /> Kill active session…{" "}
            <kbd className="ml-auto mono text-[12px] text-dim">{shortcutLabelFor("session-kill", shortcutBindings)}</kbd>
          </>
        ),
        onSelect: () => sessionActions.killActive?.(),
      });
    }

    // Running sessions (jump into one, across projects)
    const allPaths = projects.map((p) => p.path);
    const ownerOf = (cwd: string) =>
      projects
        .filter((p) => cwd === p.path || cwd.startsWith(`${p.path}/`))
        .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
    for (const s of (sessions ?? []) as AgentSession[]) {
      if (s.status !== "running") continue;
      const owner = ownerOf(s.cwd);
      out.push({
        id: `sess-${s.id}`,
        group: "Running sessions",
        keywords: `session ${s.cli} ${s.goal ?? ""} ${owner?.name ?? ""} ${s.cwd}`,
        rank: 1,
        label: (
          <>
            <span className="w-1.5 h-1.5 rounded-full bg-ok shrink-0" />
            <span title={s.cli} className="inline-flex">
              <AgentLogo agent={s.cli} size={13} />
            </span>
            <span className="truncate text-faint">{owner?.name ?? s.cwd}</span>
            {s.goal && <span className="truncate text-dim ml-auto">{s.goal}</span>}
          </>
        ),
        onSelect: () => {
          if (owner) selectProject(owner);
          if (owner) setFocusTab("sessions");
          setFocusSessionId(s.id);
        },
      });
    }

    // Worktrees of the selected project
    for (const w of worktrees ?? []) {
      if (selectedProject && w.path === selectedProject.path) continue;
      out.push({
        id: `wt-${w.path}`,
        group: "Worktrees",
        keywords: `worktree branch ${w.branch} ${w.path}`,
        rank: 1,
        label: (
          <>
            <GitBranch size={13} className="text-faint" />
            <span className="mono">{w.branch || w.path.split("/").pop()}</span>
            <span className="text-faint truncate text-[13px]">{w.path}</span>
          </>
        ),
        onSelect: async () => {
          if (!selectedProject) return;
          try {
            const id = await api.spawnAgent("zsh", w.path, ["-l"]);
            setFocusSessionId(id);
            setFocusTab("sessions");
            qc.invalidateQueries({ queryKey: ["sessions"] });
          } catch (e) {
            pushToast(`Could not open worktree session: ${String(e)}`, "error");
          }
        },
      });
    }

    // Board cards
    for (const b of boards ?? []) {
      for (const c of b.cards) {
        out.push({
          id: `card-${b.path}-${c.id}`,
          group: "Board cards",
          keywords: `board card ${b.name} ${c.column} ${c.title} ${c.labels.join(" ")}`,
          rank: 1,
          label: (
            <>
              <Kanban size={13} className="text-faint" />
              <span className="truncate">{c.title}</span>
              <span className="mono text-[12px] text-dim ml-auto">{c.column}</span>
            </>
          ),
          onSelect: () => {
            setMode("focus");
            setFocusTab("board");
          },
        });
      }
    }

    // Projects (with quick actions in keywords)
    for (const p of projects) {
      out.push({
        id: `proj-${p.path}`,
        group: "Projects",
        keywords: `project ${p.name} ${p.branch ?? ""} ${p.path}`,
        rank: 0,
        label: (
          <>
            <FolderGit2 size={13} className="text-faint" />
            <span>{p.name}</span>
            <span className="mono text-[12.5px] text-dim ml-auto">{p.branch ?? ""}</span>
          </>
        ),
        onSelect: () => selectProject(p),
      });
    }

    // Project actions — selecting one asks for the target (folder root or project).
    for (const [cli, label] of [
      ["claude", "Reopen last claude"],
      ["vibe", "Reopen last vibe"],
    ] as const) {
      out.push({
        id: `pa-reopen-${cli}`,
        group: "Project actions",
        keywords: `resume reopen continue history ${cli} pick project folder`,
        rank: 5,
        label: (
          <>
            <RotateCcw size={13} className="text-accent" /> Reopen last <AgentLogo agent={cli} size={13} className="align-middle" /> in …
          </>
        ),
        onSelect: () =>
          openPicker({
            title: `${label} in…`,
            placeholder: `Pick a folder or project to reopen ${cli} in…`,
            run: async (t) => {
              try {
                const id = await api.resumeSession(cli, t.path, false);
                qc.invalidateQueries({ queryKey: ["sessions"] });
                selectTarget(t);
                setFocusSessionId(id);
                setFocusTab("sessions");
                setMode("focus");
              } catch (e) {
                pushToast(`Could not reopen ${cli}: ${String(e)}`, "error");
              }
            },
          }),
      });
    }
    out.push({
      id: "pa-editor",
      group: "Project actions",
      keywords: "open editor vscode code pick project folder",
      rank: 1,
      label: (
        <>
          <Play size={13} className="text-accent" /> Open … in Editor
        </>
      ),
      onSelect: () =>
        openPicker({
          title: "Open in Editor…",
          placeholder: "Pick a folder or project to open in Editor…",
          run: (t) => api.openInEditor(t.path).catch((e) => pushToast(`Editor: ${e}`, "error")),
        }),
    });
    out.push({
      id: "pa-terminal-ext",
      group: "Project actions",
      keywords: "open terminal app external finder pick project folder",
      rank: 2,
      label: (
        <>
          <Terminal size={13} className="text-accent" /> Open … in Terminal.app
        </>
      ),
      onSelect: () =>
        openPicker({
          title: "Open in Terminal.app…",
          placeholder: "Pick a folder or project to open in Terminal.app…",
          run: (t) => api.openInTerminal(t.path).catch((e) => pushToast(`Terminal: ${e}`, "error")),
        }),
    });
    out.push({
      id: "pa-diff",
      group: "Project actions",
      keywords: "diff changes git status show changes pick project folder",
      rank: 3,
      label: (
        <>
          <GitCompare size={13} className="text-accent" /> Show changes (Diff) — …
        </>
      ),
      onSelect: () =>
        openPicker({
          title: "Show changes in…",
          placeholder: "Pick a folder or project to show its diff…",
          run: (t) => {
            if (t.kind === "project") selectTarget(t);
            setFocusTab("diff");
          },
        }),
    });

    return out;
  }, [
    projects,
    sessions,
    worktrees,
    boards,
    selectedProject,
    selectedRoot,
    selectRoot,
    cfg,
    sessionActions,
    qc,
    pushToast,
    setMode,
    setCheatsheetOpen,
    setSettingsOpen,
    selectProject,
    setFocusTab,
    setFocusSessionId,
  ]);

  const visible = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const allowedGroups = projectOnly ? new Set(["Projects"]) : null;
    // When the query is empty and we're not in project-only mode, surface
    // recently used commands at the very top in a "Recent" group.
    if (!q && !projectOnly && recentIds.length > 0) {
      const byId = new Map(entries.map((e) => [e.id, e]));
      const recent = recentIds
        .map((id) => byId.get(id))
        .filter((e): e is Entry => !!e)
        .map((e) => ({ ...e, group: "Recent" }));
      return [...recent, ...entries.filter((e) => !recentIds.includes(e.id))];
    }
    const score = (e: Entry): number => {
      if (allowedGroups && !allowedGroups.has(e.group)) return Infinity;
      let total = e.rank ?? 9;
      if (!words.length) return total;
      const hay = `${e.keywords} ${typeof e.label === "string" ? e.label : ""}`.toLowerCase();
      for (const w of words) {
        if (!fuzzy(e.keywords, w)) return Infinity;
        // Exact word / prefix matches rank well above subsequence matches.
        if (hay.includes(` ${w}`) || hay.startsWith(w)) total -= 2;
        else if (hay.includes(w)) total -= 1;
        // Match in the visible title (last part of the label) is more relevant
        // than a match in the project path.
        const labelText =
          typeof e.label === "string"
            ? e.label
            : ((e.label as { props?: { children?: unknown } })?.props?.children ?? "");
        const flat = String(labelText).toLowerCase();
        if (flat.includes(w)) total -= 1.5;
      }
      // Group preference for non-empty queries: actions first, then sessions.
      const g = GROUPS.indexOf(e.group);
      if (g >= 0) total += g * 0.35;
      return total;
    };
    return entries
      .map((e) => ({ e, sc: q ? score(e) : (e.rank ?? 9) }))
      .filter((x) => x.sc !== Infinity)
      .sort((a, b) => a.sc - b.sc)
      .map((x) => x.e);
  }, [entries, q, projectOnly, recentIds]);

  // Best match first for non-empty queries by group ordering: actions first.
  const grouped = useMemo(() => {
    const order = (name: string) => {
      const i = GROUPS.indexOf(name);
      return i < 0 ? GROUPS.length : i;
    };
    const map = new Map<string, Entry[]>();
    for (const e of visible) {
      const arr = map.get(e.group) ?? [];
      arr.push(e);
      map.set(e.group, arr);
    }
    return [...map.entries()]
      .sort((a, b) => order(a[0]) - order(b[0]))
      .map(([name, items]) => ({ name, items }));
  }, [visible]);

  if (!paletteOpen) return null;

  const close = () => setPaletteOpen(false);

  // ── Second stage: pick the target (folder root or project) for a command ──
  if (pending) {
    const ql = query.trim();
    // Rank matches: exact name, then name prefix, then name/path contains —
    // otherwise a common query leaves the wanted project buried alphabetically.
    const rank = (t: PaletteTarget): number => {
      if (!ql) return 0;
      const name = t.name.toLowerCase();
      if (name === ql.toLowerCase()) return 0;
      if (name.startsWith(ql.toLowerCase())) return 1;
      if (name.includes(ql.toLowerCase())) return 2;
      return 3; // matched via path or fuzzy only
    };
    const matches = targets
      .filter((t) => !pending.projectsOnly || t.kind === "project")
      .filter((t) => !ql || fuzzy(`${t.name} ${t.path} ${t.kind}`, ql))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const rootTargets = matches.filter((t) => t.kind === "root");
    const projectTargets = matches.filter((t) => t.kind === "project");
    const runTarget = async (t: PaletteTarget) => {
      close();
      try {
        await pending.run(t);
      } catch (err) {
        pushToast(String(err), "error");
      }
    };
    const groupCls =
      "[&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:text-faint [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5";
    const itemCls =
      "flex items-center gap-2 px-2 py-1.5 rounded-sm text-[14.5px] text-muted aria-selected:bg-panel2 aria-selected:text-text aria-disabled:opacity-40 cursor-pointer";
    return (
      <div
        className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-start justify-center pt-[10vh] px-3"
        onClick={close}
      >
        <div
          className="w-[560px] max-w-full max-h-[85vh] flex flex-col bg-panel border border-border-strong rounded-[10px] shadow-overlay overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <Command key={`pick-${pending.title}`} label={`Pick target for ${pending.title}`} shouldFilter={false} loop>
            <div className="flex items-center gap-2 border-b border-border px-3">
              <button
                className="text-faint hover:text-text p-1 -ml-1 shrink-0"
                title="Back (Esc)"
                onClick={() => {
                  setPending(null);
                  setQuery("");
                }}
              >
                ‹
              </button>
              <span className="text-[13px] text-faint shrink-0 max-w-[45%] truncate" title={pending.title}>
                {pending.title}
              </span>
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={pending.placeholder}
                className="w-full bg-transparent py-3 text-[15.5px] text-text placeholder:text-dim outline-none"
              />
            </div>
            <Command.List className="flex-1 min-h-0 max-h-[55vh] overflow-y-auto p-1.5">
              {matches.length === 0 && (
                <div className="px-2 py-3 text-[14px] text-dim">No matching folders or projects for “{ql}”.</div>
              )}
              {rootTargets.length > 0 && (
                <Command.Group heading="Folders" className={groupCls}>
                  {rootTargets.map((t) => (
                    <Command.Item
                      key={`root-${t.path}`}
                      value={`root-${t.path}`}
                      className={itemCls}
                      onSelect={() => void runTarget(t)}
                    >
                      <FolderGit2 size={13} className="text-faint" />
                      <AgentLogo agent={agentForRoot(cfg, t.path)} size={14} className="shrink-0" />
                      <span className="mono">{t.name}</span>
                      <span className="text-faint truncate text-[13px]">{t.path}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {projectTargets.length > 0 && (
                <Command.Group heading="Projects" className={groupCls}>
                  {projectTargets.map((t) => (
                    <Command.Item
                      key={`proj-${t.path}`}
                      value={`proj-${t.path}`}
                      className={itemCls}
                      onSelect={() => void runTarget(t)}
                    >
                      <GitBranch size={13} className="text-faint" />
                      <span>{t.name}</span>
                      <span className="mono text-[12.5px] text-dim ml-auto truncate">{t.path}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </div>
      </div>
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
              placeholder={projectOnly ? "Switch to project…" : "Search projects, sessions, worktrees, cards, actions…"}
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
                        // Record the command as recently used (only for non-picker commands).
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
