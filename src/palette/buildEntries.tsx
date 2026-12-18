//! Entry list builder for the ⌘K command palette.
import type { QueryClient } from "@tanstack/react-query";
import { shortcutLabelFor } from "@/lib/shortcut";
import type { ShortcutBindings } from "@/lib/shortcuts";
import { api, type AgentSession, type ProjectInfo, type SwrmBoard, type WorktreeInfo } from "@/lib/tauri";
import { AgentLogo } from "@/shell/AgentLogo";
import {
  FolderGit2,
  GitBranch,
  GitCompare,
  Kanban,
  Keyboard,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Square,
  SunMoon,
  Terminal,
  Workflow,
  Wrench,
} from "@/shell/icons";
import { useTerp } from "@/store";
import { nextTheme, type Entry, type PaletteTarget, type PendingAction } from "./types";

interface BuildEntriesContext {
  projects: ProjectInfo[];
  sessions: AgentSession[] | undefined;
  worktrees: WorktreeInfo[] | undefined;
  boards: SwrmBoard[] | undefined;
  selectedProject: ProjectInfo | null;
  sessionActions: {
    closeActive?: () => void;
    killActive?: () => void;
  };
  shortcutBindings: ShortcutBindings;
  qc: QueryClient;
  openPicker: (action: PendingAction) => void;
  selectTarget: (t: PaletteTarget) => void;
  selectProject: (p: ProjectInfo) => void;
  setMode: (mode: "home" | "focus") => void;
  setFocusTab: (tab: "plan" | "sessions" | "diff" | "board") => void;
  setFocusSessionId: (id: number | null) => void;
  setPendingWorkflow: (name: string | null) => void;
  workflows?: { name: string; kind?: string | null }[];
  setCheatsheetOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  pushToast: (msg: string, kind: "ok" | "error" | "info") => void;
  openProjectAction: PendingAction;
  newShellAction: PendingAction;
  newAgentAction: PendingAction;
}

export function buildPaletteEntries(ctx: BuildEntriesContext): Entry[] {
  const {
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
    workflows,
    setCheatsheetOpen,
    setSettingsOpen,
    pushToast,
    openProjectAction,
    newShellAction,
    newAgentAction,
  } = ctx;

  const out: Entry[] = [
    {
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
    },
    {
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
    },
    {
      id: "act-theme",
      group: "Actions",
      keywords: "theme dark light appearance mode toggle colour delft handheld sunset winter night",
      rank: 2.5,
      label: (
        <>
          <SunMoon size={13} className="text-accent" /> Next theme: {nextTheme(useTerp.getState().theme).name}
        </>
      ),
      onSelect: () => useTerp.getState().setTheme(nextTheme(useTerp.getState().theme).id),
    },
    {
      id: "act-open-project",
      group: "Actions",
      keywords: "open project find quick jump session search",
      rank: 2.2,
      label: (
        <>
          <FolderGit2 size={13} className="text-accent" /> Quick-find project…{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">
            {shortcutLabelFor("project-find", shortcutBindings)}
          </kbd>
        </>
      ),
      onSelect: () => openPicker(openProjectAction),
    },
    {
      id: "act-settings",
      group: "Actions",
      keywords: "settings preferences config",
      rank: 3,
      label: (
        <>
          <Settings size={13} className="text-accent" /> Settings{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">
            {shortcutLabelFor("settings", shortcutBindings)}
          </kbd>
        </>
      ),
      onSelect: () => setSettingsOpen(true),
    },
    {
      id: "act-new-shell",
      group: "Sessions",
      keywords: "new shell terminal zsh pick project folder",
      rank: 1,
      label: (
        <>
          <Plus size={13} className="text-accent" /> New shell in …{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">
            {shortcutLabelFor("new-shell", shortcutBindings)}
          </kbd>
        </>
      ),
      onSelect: () => openPicker(newShellAction),
    },
    {
      id: "act-new-agent",
      group: "Sessions",
      keywords: "new agent claude vibe codex gemini opencode hermes pick project folder",
      rank: 2,
      label: (
        <>
          <Play size={13} className="text-accent" /> New agent in …{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">
            {shortcutLabelFor("new-agent", shortcutBindings)}
          </kbd>
        </>
      ),
      onSelect: () => openPicker(newAgentAction),
    },
  ];

  if (sessionActions.closeActive) {
    out.push({
      id: "act-hide-session",
      group: "Sessions",
      keywords: "hide close active session tab keep running",
      rank: 3,
      label: (
        <>
          <Square size={13} className="text-accent" /> Hide active session tab{" "}
          <kbd className="ml-auto mono text-[12px] text-dim">
            {shortcutLabelFor("session-hide", shortcutBindings)}
          </kbd>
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
          <kbd className="ml-auto mono text-[12px] text-dim">
            {shortcutLabelFor("session-kill", shortcutBindings)}
          </kbd>
        </>
      ),
      onSelect: () => sessionActions.killActive?.(),
    });
  }

  const ownerOf = (cwd: string) =>
    projects
      .filter((p) => cwd === p.path || cwd.startsWith(`${p.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
  for (const s of sessions ?? []) {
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
        if (owner) {
          selectProject(owner);
          setFocusTab("sessions");
        }
        setFocusSessionId(s.id);
      },
    });
  }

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
          <span className="mono">{w.branch || w.path.split(/[\\/]/).pop()}</span>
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
          <RotateCcw size={13} className="text-accent" /> Reopen last{" "}
          <AgentLogo agent={cli} size={13} className="align-middle" /> in …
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

  out.push(
    {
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
    },
    {
      id: "pa-terminal-ext",
      group: "Project actions",
      keywords: "open terminal app external finder pick project folder",
      rank: 2,
      label: (
        <>
          <Terminal size={13} className="text-accent" /> Open … in Terminal
        </>
      ),
      onSelect: () =>
        openPicker({
          title: "Open in Terminal…",
          placeholder: "Pick a folder or project to open in your terminal…",
          run: (t) => api.openInTerminal(t.path).catch((e) => pushToast(`Terminal: ${e}`, "error")),
        }),
    },
    {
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
    },
  );

  for (const wf of workflows ?? []) {
    out.push({
      id: `wf-${wf.name}`,
      group: "Actions",
      keywords: `run workflow ${wf.name} multi agent sequence race`,
      rank: 2,
      label: (
        <>
          <Workflow size={13} className="text-accent" /> Run workflow: {wf.name}{" "}
          <span className="text-faint">({wf.kind ?? "sequence"})</span>
        </>
      ),
      disabled: !selectedProject,
      onSelect: () => {
        setPendingWorkflow(wf.name);
        setMode("focus");
        setFocusTab("plan");
      },
    });
  }

  return out;
}
