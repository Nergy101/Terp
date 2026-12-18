//! App root — Mission Bench shell: TopStrip + mode switch (Home ⇄ Focus) + palette + settings.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { TopStrip } from "@/shell/TopStrip";
import { Home } from "@/views/Home";
import { Focus } from "@/views/Focus";
import { CommandPalette } from "@/palette/CommandPalette";
import { ThemePicker } from "@/palette/ThemePicker";
import { Settings } from "@/views/Settings";
import { Toasts } from "@/shell/Toasts";
import { ErrorBoundary } from "@/shell/ErrorBoundary";
import { Cheatsheet } from "@/shell/Cheatsheet";
import { HintLayer } from "@/shell/HintLayer";
import { Particles } from "@/brand";
import { NotificationPanel, NotificationPopups } from "@/shell/Notifications";
import { useAutoTitles } from "@/shell/useAutoTitles";
import { useWatchDetection } from "@/shell/useWatchDetection";
import { useAgentAttention } from "@/shell/useAgentAttention";
import { useCliOpen } from "@/shell/useCliOpen";
import { useSessionPersistence } from "@/shell/useSessionPersistence";
import { useUpdateCheck } from "@/shell/useUpdateCheck";
import { useTerp } from "@/store";
import { api, type ProjectInfo } from "@/lib/tauri";

export default function App() {
  const { mode, setMode, setProjects, theme, ambientMotion } = useTerp();
  const qc = useQueryClient();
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
      setProjects(ev.payload);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [setProjects]);

  // Global keyboard: Esc → Home, ⌘⇧N → begin work (opens Plan tab for the
  // selected project), ⌘T → new shell session in the selected project,
  // ⌘, → settings.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const st = useTerp.getState();
        // Close overlays before leaving Focus.
        if (st.notificationsPanelOpen) {
          st.setNotificationsPanelOpen(false);
          return;
        }
        if (st.cheatsheetOpen) {
          st.setCheatsheetOpen(false);
          return;
        }
        if (st.themePickerOpen) {
          st.closeThemePicker(false);
          return;
        }
        if (st.paletteOpen) {
          st.setPaletteOpen(false);
          return;
        }
        if (st.settingsOpen) {
          st.setSettingsOpen(false);
          return;
        }
        setMode("home");
      }
      // `?` → keyboard shortcuts cheatsheet (only outside text fields).
      if (e.key === "?" && !(e.metaKey || e.ctrlKey || e.altKey)) {
        const t = e.target as HTMLElement | null;
        const tag = t?.tagName?.toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || t?.isContentEditable) return;
        e.preventDefault();
        useTerp.getState().setCheatsheetOpen(!useTerp.getState().cheatsheetOpen);
      }
      // ⌘T → new shell, ⌘Y → new agent. In the Sessions tab they open the tab right away
      // (in the current project / folder); elsewhere they open the command palette on its
      // target picker ("New shell in…" / "New agent in…") to choose where.
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (k === "t" || k === "y")) {
        e.preventDefault();
        const st = useTerp.getState();
        const inSessions = st.mode === "focus" && st.focusTab === "sessions";
        const openDirectly = k === "t" ? st.sessionActions.newShell : st.sessionActions.newAgent;
        if (inSessions && openDirectly) openDirectly();
        else st.openPalette(k === "t" ? "new-shell" : "new-agent");
      }
      // ⌘F → quick-find a project and open it in its session. Inside a terminal
      // the key stays with xterm (in-terminal find), so skip those events.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        const t = e.target as HTMLElement | null;
        if (t?.closest?.(".xterm")) return;
        e.preventDefault();
        useTerp.getState().openPalette("open-project");
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        useTerp.getState().setSettingsOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "n") {
        const st = useTerp.getState();
        if (st.selectedProject || st.selectedRoot) {
          e.preventDefault();
          st.setFocusTab(st.selectedProject ? "plan" : "sessions");
          st.setMode("focus");
        }
      }
      // ⌘P → quick project switcher (palette in project-only mode).
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        useTerp.getState().openPalette("switch-project");
      }
      // ⌘⇧L → theme picker modal (arrows preview, Enter applies, Esc reverts).
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        useTerp.getState().openThemePicker();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setMode, qc]);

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
      <Cheatsheet />
      <Toasts />
      <NotificationPanel />
      <NotificationPopups />
      <HintLayer />
      <Particles theme={theme} enabled={ambientMotion} />
    </div>
  );
}
