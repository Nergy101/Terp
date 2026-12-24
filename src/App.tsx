//! App root: TopStrip + Home/Focus, palette, settings, and the central shortcut dispatcher.
import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { useQuery } from "@tanstack/react-query";
import { TopStrip } from "@/shell/TopStrip";
import { Home } from "@/views/Home";
import { Focus } from "@/views/Focus";
import { CommandPalette } from "@/palette/CommandPalette";
import { ThemePicker } from "@/palette/ThemePicker";
import { Settings } from "@/views/Settings";
import { WorkspaceOnboarding } from "@/shell/WorkspaceOnboarding";
import { WorkspaceTutorial } from "@/shell/WorkspaceTutorial";
import { Toasts } from "@/shell/Toasts";
import { ErrorBoundary } from "@/shell/ErrorBoundary";
import { Cheatsheet } from "@/shell/Cheatsheet";
import { HintLayer } from "@/shell/HintLayer";
import { Particles } from "@/brand";
import { NotificationPanel, NotificationPopups } from "@/shell/Notifications";
import { useAutoTitles } from "@/shell/useAutoTitles";
import { useWatchDetection } from "@/shell/useWatchDetection";
import { useAgentAttention } from "@/shell/useAgentAttention";
import { useAttentionQueue } from "@/shell/useAttentionQueue";
import { useCliOpen } from "@/shell/useCliOpen";
import { useSessionPersistence } from "@/shell/useSessionPersistence";
import { useUpdateCheck } from "@/shell/useUpdateCheck";
import {
  SHORTCUT_DEFINITIONS,
  hasShortcutModifier,
  isEditableTarget,
  isTerminalTarget,
  matchesShortcut,
  type ShortcutDefinition,
} from "@/lib/shortcuts";
import { useTerp } from "@/store";
import { api, type ProjectInfo } from "@/lib/tauri";

export default function App() {
  const { mode, theme, ambientMotion, projects } = useTerp();
  const attentionQueue = useAttentionQueue();
  const attentionRef = useRef(attentionQueue);
  attentionRef.current = attentionQueue;
  const { data: workspaceConfig } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  useAgentAttention();
  useCliOpen();
  useAutoTitles();
  useWatchDetection();
  useSessionPersistence();
  useUpdateCheck();

  // When the theme preference is "system", follow the OS light/dark switch live.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const st = useTerp.getState();
      if (st.themePref === "system") st.setTheme("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Live project updates from the Rust watcher.
  useEffect(() => {
    const unlisten = listen<ProjectInfo[]>("projects://updated", (ev) => {
      useTerp.getState().setProjects(ev.payload);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  // Restore the last selected project/root in the background, while preserving
  // the intentional Home entry mode. Sessions restore their own layout on mount.
  const workspaceRestoreStarted = useRef(false);
  useEffect(() => {
    if (workspaceRestoreStarted.current || projects.length === 0) return;
    const state = useTerp.getState();
    const scope = state.lastWorkspaceScope;
    if (!scope || state.selectedProject || state.selectedRoot) {
      workspaceRestoreStarted.current = true;
      return;
    }
    const project = projects.find((item) => item.path === scope);
    if (project) {
      workspaceRestoreStarted.current = true;
      state.restoreSelection(project, null);
      return;
    }
    if (projects.some((item) => item.root === scope)) {
      workspaceRestoreStarted.current = true;
      state.restoreSelection(null, scope);
      return;
    }
    if (!workspaceConfig) return;
    let cancelled = false;
    void (async () => {
      const roots = await Promise.all(
        Object.keys(workspaceConfig.roots).map(async (key) => ({
          key,
          expanded: await api.expandRootPath(key),
        })),
      );
      if (cancelled) return;
      const normalizedScope = scope.replace(/\/+$/, "");
      const configuredRoot = roots.some(({ expanded }) => expanded?.replace(/\/+$/, "") === normalizedScope);
      workspaceRestoreStarted.current = true;
      if (configuredRoot) state.restoreSelection(null, scope);
    })().catch(() => {
      if (!cancelled) workspaceRestoreStarted.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [projects, workspaceConfig]);

  // One app-level dispatcher for global and session shortcuts. XTermView handles
  // terminal-scope bindings first and stops those events from reaching here.
  useEffect(() => {
    const run = (definition: ShortcutDefinition) => {
      const state = useTerp.getState();
      switch (definition.id) {
        case "escape": {
          if (state.notificationsPanelOpen) {
            state.setNotificationsPanelOpen(false);
            return;
          }
          if (state.cheatsheetOpen) {
            state.setCheatsheetOpen(false);
            return;
          }
          if (state.themePickerOpen) {
            state.closeThemePicker(false);
            return;
          }
          if (state.paletteOpen) {
            state.setPaletteOpen(false);
            return;
          }
          if (state.settingsOpen) {
            state.setSettingsOpen(false);
            return;
          }
          state.setMode("home");
          return;
        }
        case "palette":
          state.setPaletteOpen(!state.paletteOpen);
          return;
        case "cheatsheet":
          state.setCheatsheetOpen(!state.cheatsheetOpen);
          return;
        case "project-find":
          state.openPalette("open-project");
          return;
        case "project-switch":
          state.openPalette("switch-project");
          return;
        case "settings":
          state.setSettingsOpen(true);
          return;
        case "new-shell": {
          const inSessions = state.mode === "focus" && state.focusTab === "sessions";
          if (inSessions && state.sessionActions.newShell) state.sessionActions.newShell();
          else state.openPalette("new-shell");
          return;
        }
        case "new-agent": {
          const inSessions = state.mode === "focus" && state.focusTab === "sessions";
          if (inSessions && state.sessionActions.newAgent) state.sessionActions.newAgent();
          else state.openPalette("new-agent");
          return;
        }
        case "begin-work":
          if (state.selectedProject || state.selectedRoot) {
            state.setFocusTab(state.selectedProject ? "plan" : "sessions");
            state.setMode("focus");
          }
          return;
        case "theme-picker":
          state.openThemePicker();
          return;
        case "attention-next":
          attentionRef.current.next();
          return;
        case "attention-previous":
          attentionRef.current.previous();
          return;
        case "attention-snooze":
          attentionRef.current.snoozeCurrent();
          return;
        case "attention-handled":
          attentionRef.current.markCurrentHandled();
          return;
        case "session-split":
          state.sessionActions.split?.();
          return;
        case "session-hide":
          state.sessionActions.closeActive?.();
          return;
        case "session-kill":
          state.sessionActions.killActive?.();
          return;
        default: {
          const match = /^session-tab-([1-9])$/.exec(definition.id);
          if (match) state.sessionActions.gotoTab?.(Number(match[1]) - 1);
        }
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const state = useTerp.getState();
      const terminal = isTerminalTarget(event.target);
      if (terminal) {
        const terminalMatch = SHORTCUT_DEFINITIONS.some(
          (definition) =>
            definition.scope === "terminal" &&
            matchesShortcut(event, state.shortcutBindings[definition.id] ?? definition.defaultBinding),
        );
        // A terminal binding owns this key in the terminal context.
        if (terminalMatch) return;
        // Plain text keys (including ?) belong to the shell, not to global app
        // shortcuts. Escape may still close an open overlay; modified app
        // bindings also bubble here.
        const overlayOpen =
          state.notificationsPanelOpen ||
          state.cheatsheetOpen ||
          state.themePickerOpen ||
          state.paletteOpen ||
          state.settingsOpen;
        if (!hasShortcutModifier(event) && !(event.key === "Escape" && overlayOpen)) return;
      }
      // xterm focuses a helper textarea; it is terminal context, not a text-field
      // context for app shortcut purposes.
      const editable = !terminal && isEditableTarget(event.target);
      const sessionsActive = state.mode === "focus" && state.focusTab === "sessions";
      const candidates = SHORTCUT_DEFINITIONS.filter(
        (definition) =>
          (definition.scope === "global" || definition.scope === "sessions") &&
          matchesShortcut(event, state.shortcutBindings[definition.id] ?? definition.defaultBinding),
      );
      const definition =
        candidates.find((candidate) => candidate.scope === "sessions" && sessionsActive) ??
        candidates.find((candidate) => candidate.scope === "global");
      if (!definition || (editable && !definition.allowInTextField)) return;
      if (definition.id === "escape" && editable && !state.paletteOpen && !state.settingsOpen) return;
      event.preventDefault();
      event.stopPropagation();
      run(definition);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="h-full w-full flex flex-col bg-bg text-text overflow-hidden">
      <TopStrip />
      <div className="flex-1 min-h-0 mode-switch">
        <ErrorBoundary>
          {/* Home stays mounted (hidden in Focus) so going back never remounts
              it — no refetch flash, expanded folders and scroll position survive. */}
          <div className={mode === "home" ? "h-full min-h-0" : "hidden"}>
            <Home />
          </div>
          {mode === "focus" && <Focus />}
        </ErrorBoundary>
      </div>
      <CommandPalette />
      <ThemePicker />
      <Settings />
      <WorkspaceOnboarding />
      <WorkspaceTutorial />
      <Cheatsheet />
      <Toasts />
      <NotificationPanel />
      <NotificationPopups />
      <HintLayer />
      <Particles theme={theme} enabled={ambientMotion} />
    </div>
  );
}
