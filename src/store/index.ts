//! Global UI state — zustand.
import { create } from "zustand";
import type { ProjectInfo, SavedSession } from "@/lib/tauri";
import { THEMES, type ThemeId, type SceneId } from "@/brand/terpData";
import { SCENE_CHOICES } from "@/brand/scene";
import {
  DEFAULT_SHORTCUT_BINDINGS,
  extractShortcutOverrides,
  loadShortcutOverrides,
  resolveShortcutBindings,
  saveShortcutOverrides,
  type ShortcutBinding,
  type ShortcutBindings,
} from "@/lib/shortcuts";
import { EMPTY_WORKSPACE_LAYOUT, type WorkspaceLayout } from "@/lib/workspace";

/** "working" = background work was started (worktree, PR, agent): shows the windmill. */
export type ToastKind = "info" | "ok" | "error" | "working";
export interface ToastAction {
  label: string;
  onClick: () => void;
}
export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
  actions?: ToastAction[];
}

export interface AppNotification {
  id: number;
  sessionId: number;
  /** Working directory of the session — used to find its project when opening it. */
  cwd: string;
  title: string;
  body: string;
  /** What the agent is asking, as the last readable lines of its output. */
  summary?: string[];
  at: number;
  read: boolean;
  /** Still showing as a popup in the top-right corner. */
  popup: boolean;
}
const MAX_NOTIFICATIONS = 50;

/** Imperative actions registered by the Sessions view so global UI (palette,
 * shortcuts, Home) can drive terminals without owning their state. */
export interface SessionActions {
  newShell?: () => void;
  newAgent?: (cli?: string) => void;
  /** Close the active session and stop its PTY after confirmation. */
  closeActive?: () => void;
  /** Hide the active tab without stopping its PTY. */
  hideActive?: () => void;
  /** Kill the active PTY after confirmation. */
  killActive?: () => void;
  /** Toggle the side-by-side session layout. */
  split?: () => void;
  gotoTab?: (index: number) => void;
  tabCount?: () => number;
}

export type Mode = "home" | "focus";

/** Palette preset opened directly on the second-stage target picker. */
export type PalettePreset = "new-shell" | "new-agent" | "switch-project" | "open-project";

export type Theme = ThemeId;
const THEME_KEY = "terp.theme";
/** Keys used while the app was called Harbor; read once so a dev/web profile keeps its settings. */
const LEGACY_KEYS = { [THEME_KEY]: "harbor.theme" } as Record<string, string>;

export const DEFAULT_NAV_WIDTH = 260;
export const MIN_NAV_WIDTH = 180;
export const MAX_NAV_WIDTH = 520;

export function clampNavWidth(width: number): number {
  return Math.min(MAX_NAV_WIDTH, Math.max(MIN_NAV_WIDTH, Math.round(width)));
}

// ---- UI-state persistence (survives app restarts) ----
const UI_KEY = "terp.ui";
LEGACY_KEYS[UI_KEY] = "harbor.ui";

function readStored(key: string): string | null {
  return localStorage.getItem(key) ?? localStorage.getItem(LEGACY_KEYS[key] ?? "");
}

interface PersistedUi {
  focusTab?: TerpState["focusTab"];
  navWidth?: number;
  doNotDisturb?: boolean;
  soundOn?: boolean;
  aiSummaries?: boolean;
  bookmarks?: string[];
  sceneOverride?: SceneId | null;
  /** Per-project/session-root layout, keyed by absolute project or root path. */
  workspaceLayouts?: Record<string, WorkspaceLayout>;
  /** Last selected project/root path, used to restore selection without leaving Home. */
  lastWorkspaceScope?: string | null;
}

function loadPersistedUi(): PersistedUi {
  try {
    const raw = readStored(UI_KEY);
    if (raw) return JSON.parse(raw) as PersistedUi;
  } catch {
    /* ignore */
  }
  return {};
}

function persistUi(st: TerpState) {
  try {
    const p: PersistedUi = {
      focusTab: st.focusTab,
      navWidth: st.navWidth,
      doNotDisturb: st.doNotDisturb,
      soundOn: st.soundOn,
      aiSummaries: st.aiSummaries,
      bookmarks: st.bookmarks,
      sceneOverride: st.sceneOverride,
      workspaceLayouts: st.workspaceLayouts,
      lastWorkspaceScope: st.lastWorkspaceScope,
    };
    localStorage.setItem(UI_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

/** Stored theme choice: a concrete theme, or "system" to follow the OS light/dark setting. */
export type ThemePreference = Theme | "system";

/** Which concrete theme "system" resolves to on each OS mode. */
export interface SystemThemePicks {
  light: Theme;
  dark: Theme;
}
const SYSTEM_THEME_KEY = "terp.theme.system";
const DEFAULT_SYSTEM_PICKS: SystemThemePicks = { light: "light", dark: "dark" };

/** A theme may only be picked for its own mode, so it can never appear on both sides. */
export function pickForMode(mode: "light" | "dark", id: Theme): Theme | null {
  return THEMES.find((t) => t.id === id)?.mode === mode ? id : null;
}

function initialThemePref(): ThemePreference {
  try {
    const t = readStored(THEME_KEY);
    if (t === "system" || THEMES.some((x) => x.id === t)) return t as ThemePreference;
  } catch {
    /* ignore */
  }
  return "dark";
}

function initialSystemThemePicks(): SystemThemePicks {
  try {
    const raw = readStored(SYSTEM_THEME_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<SystemThemePicks>;
      return {
        light: (p.light && pickForMode("light", p.light)) || DEFAULT_SYSTEM_PICKS.light,
        dark: (p.dark && pickForMode("dark", p.dark)) || DEFAULT_SYSTEM_PICKS.dark,
      };
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_SYSTEM_PICKS;
}

/** The OS-level light/dark setting (works in the Tauri webview and in a browser). */
export function systemTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/** Concrete theme a preference resolves to right now. "system" picks per OS mode. */
export function resolveTheme(pref: ThemePreference, picks: SystemThemePicks = DEFAULT_SYSTEM_PICKS): Theme {
  if (pref !== "system") return pref;
  return systemTheme() === "light" ? picks.light : picks.dark;
}

/** Apply the theme to <html> (data-theme drives the CSS variables). */
export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
}

export interface PlanSession {
  sessionId: number;
  agent: string;
  cwd: string;
  prompt: string;
  title: string;
  startedAt: number;
}

/** Window/taskbar icon on Windows and Linux: follow the workspace scene, or always show the Delft icon. */
export type WindowIconStyle = "scene" | "delft";
const WINDOW_ICON_KEY = "terp.windowIcon";

function initialWindowIcon(): WindowIconStyle {
  try {
    return localStorage.getItem(WINDOW_ICON_KEY) === "delft" ? "delft" : "scene";
  } catch {
    return "scene";
  }
}

/** Ambient motion: animated marks/loaders and theme particles. Off freezes them (prefers-reduced-motion does too). */
const AMBIENT_KEY = "terp.ambientMotion";

function initialAmbientMotion(): boolean {
  try {
    return localStorage.getItem(AMBIENT_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Pinned brand scene for the header lockup / app icon; null = follow workspace status. */
function initialSceneOverride(): SceneId | null {
  const p = loadPersistedUi().sceneOverride;
  return p && SCENE_CHOICES.some((c) => c.id === p) ? p : null;
}

interface TerpState {
  ambientMotion: boolean;
  setAmbientMotion: (on: boolean) => void;
  windowIcon: WindowIconStyle;
  setWindowIcon: (s: WindowIconStyle) => void;
  /** Effective theme actually applied to <html>; always a concrete ThemeId. */
  theme: Theme;
  /** Stored choice: a concrete theme or "system" (follow the OS light/dark setting). */
  themePref: ThemePreference;
  setTheme: (t: ThemePreference) => void;
  /** Concrete themes used when themePref is "system" — one per OS mode, never the same theme on both. */
  systemThemePicks: SystemThemePicks;
  setSystemThemePick: (mode: "light" | "dark", id: Theme) => void;
  /** ⌘⇧L theme picker modal. */
  themePickerOpen: boolean;
  /** Preference that was active when the picker opened — closing without commit restores it. */
  themePickerOrigin: ThemePreference | null;
  openThemePicker: () => void;
  /** commit=true keeps the previewed theme; false restores themePickerOrigin. */
  closeThemePicker: (commit: boolean) => void;

  /** Effective keyboard bindings, including user overrides. */
  shortcutBindings: ShortcutBindings;
  setShortcutBinding: (id: string, binding: ShortcutBinding) => void;
  resetShortcutBinding: (id: string) => void;
  resetShortcuts: () => void;

  /** Pinned brand scene (header lockup + app icon); null = follow workspace status. */
  sceneOverride: SceneId | null;
  setSceneOverride: (s: SceneId | null) => void;

  mode: Mode;
  setMode: (m: Mode) => void;

  /** Focus view's left pane (Navigator) collapsed to just the "Current" card.
   *  Auto-collapses whenever you open a project / root / session in Focus; the
   *  user can expand it with the toggle to pick something else. */
  /** Width in px of the Focus sidebar (folders + sessions); dragged by the user. */
  navWidth: number;
  setNavWidth: (width: number) => void;

  projects: ProjectInfo[];
  setProjects: (p: ProjectInfo[]) => void;

  /** Persisted per-project/session-root workspace layouts. */
  workspaceLayouts: Record<string, WorkspaceLayout>;
  lastWorkspaceScope: string | null;
  setWorkspaceLayout: (scope: string, layout: WorkspaceLayout) => void;
  /** Restore selection without changing the intentional Home entry mode. */
  restoreSelection: (project: ProjectInfo | null, root: string | null) => void;

  selectedProject: ProjectInfo | null;
  selectProject: (p: ProjectInfo | null) => void;

  /** Selected configured root folder (e.g. `/Users/chris/code`) — a folder
   * selection that is mutually exclusive with `selectedProject`. Used when
   * selecting a root in the Navigator or when a session lives directly in a
   * root (e.g. the worktree cleanup agent runs there). */
  selectedRoot: string | null;
  selectRoot: (root: string | null) => void;

  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** Preset that opens the palette in a specific mode (⌘T → "New shell in…",
   *  ⌘Y → "New agent in…", ⌘P → project switcher, ⌘F → "Open project…" target
   *  picker). Cleared by the palette. */
  palettePreset: PalettePreset | null;
  setPalettePreset: (p: PalettePreset | null) => void;
  openPalette: (preset?: PalettePreset) => void;

  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;

  /** Newer release found on the updater feed (its version, e.g. "0.1.8"); null = up to date / not checked yet. Drives the chip on the Settings button. */
  updateAvailable: string | null;
  setUpdateAvailable: (version: string | null) => void;

  // Focus pane tab
  focusTab: "settings" | "plan" | "sessions" | "diff" | "board";
  setFocusTab: (t: TerpState["focusTab"]) => void;

  // Bookmarks (project paths)
  bookmarks: string[];
  setBookmarks: (paths: string[]) => void;
  toggleBookmark: (path: string) => void;

  // Planning sessions, keyed by project path (cwd), so each project's
  // Transcript tab shows its own session instead of a global last-one.
  planSessions: Record<string, PlanSession>;
  setPlanSession: (s: PlanSession | null) => void;

  // Session to open in the Transcript tab when jumping in from elsewhere
  // (e.g. the Home Agents card "go into" button).
  focusSessionId: number | null;
  setFocusSessionId: (id: number | null) => void;

  // Workflow picked in the command palette; the Plan tab consumes (and clears) it.
  pendingWorkflow: string | null;
  setPendingWorkflow: (name: string | null) => void;

  // Toast notifications (bottom-right status strip).
  toasts: Toast[];
  pushToast: (text: string, kind?: ToastKind, actions?: ToastAction[]) => void;
  dismissToast: (id: number) => void;

  // Keyboard shortcuts cheatsheet overlay.
  cheatsheetOpen: boolean;
  setCheatsheetOpen: (open: boolean) => void;

  // Sessions remembered across restarts (persisted in terp.db via kv).
  savedSessions: SavedSession[];
  setSavedSessions: (s: SavedSession[]) => void;

  // Imperative session controls, registered by the mounted Sessions view.
  sessionActions: SessionActions;
  setSessionActions: (a: SessionActions) => void;

  /** The session whose terminal is on screen right now (null when none is). */
  watchedSessionId: number | null;
  setWatchedSessionId: (id: number | null) => void;

  // In-app notification centre (agent needs attention …).
  notifications: AppNotification[];
  /** Raise time retained after a notification is dismissed, for queue ordering. */
  attentionRaisedAt: Record<number, number>;
  pushNotification: (
    n: Pick<AppNotification, "sessionId" | "cwd" | "title" | "body" | "summary">,
    options?: { silent?: boolean },
  ) => void;
  /** Hide the popup but keep the entry in the notification list. */
  dismissNotificationPopup: (id: number) => void;
  markNotificationsRead: () => void;
  /** Remove one notification from the list. */
  discardNotification: (id: number) => void;
  discardAllNotifications: () => void;
  /** Drop notifications (and attention flags) of sessions that are no longer running. */
  discardNotificationsOfEndedSessions: (runningSessionIds: ReadonlySet<number>) => void;
  /** Mute popups, system notifications and sound (alerts still collect in the list). */
  doNotDisturb: boolean;
  setDoNotDisturb: (on: boolean) => void;
  soundOn: boolean;
  setSoundOn: (on: boolean) => void;
  /** Let the project's agent write notification summaries and session titles (sends terminal text to that agent). */
  aiSummaries: boolean;
  setAiSummaries: (on: boolean) => void;
  /** Session id → unix ms until which its alerts are silent. */
  snoozedUntil: Record<number, number>;
  snoozeSession: (sessionId: number, until: number) => void;
  notificationsPanelOpen: boolean;
  setNotificationsPanelOpen: (open: boolean) => void;
  /** Sessions (running agent CLIs) that went quiet while you weren't looking. */
  attentionSessionIds: Record<number, true>;
  setSessionAttention: (id: number, on: boolean) => void;
  /** Replace the whole set (the backend decides who needs you). */
  setAttentionIds: (ids: readonly number[]) => void;
  /** Running agent sessions whose screen shows a watcher/monitor instead of active work. */
  watchingSessionIds: Record<number, true>;
  setWatchingIds: (ids: readonly number[]) => void;
}

const persistedUi = loadPersistedUi();
const initialShortcuts = resolveShortcutBindings(loadShortcutOverrides()).bindings;

export const useTerp = create<TerpState>((set, get) => ({
  ambientMotion: initialAmbientMotion(),
  setAmbientMotion: (ambientMotion) => {
    try {
      localStorage.setItem(AMBIENT_KEY, ambientMotion ? "on" : "off");
    } catch {
      /* ignore */
    }
    set({ ambientMotion });
  },
  windowIcon: initialWindowIcon(),
  setWindowIcon: (windowIcon) => {
    try {
      localStorage.setItem(WINDOW_ICON_KEY, windowIcon);
    } catch {
      /* ignore */
    }
    set({ windowIcon });
  },
  themePref: initialThemePref(),
  systemThemePicks: initialSystemThemePicks(),
  theme: resolveTheme(initialThemePref(), initialSystemThemePicks()),
  setTheme: (themePref) => {
    const theme = resolveTheme(themePref, get().systemThemePicks);
    try {
      localStorage.setItem(THEME_KEY, themePref);
    } catch {
      /* ignore */
    }
    applyTheme(theme);
    set({ themePref, theme });
  },
  setSystemThemePick: (mode, id) => {
    const picked = pickForMode(mode, id);
    if (!picked) return;
    const systemThemePicks = { ...get().systemThemePicks, [mode]: picked };
    try {
      localStorage.setItem(SYSTEM_THEME_KEY, JSON.stringify(systemThemePicks));
    } catch {
      /* ignore */
    }
    const { themePref, theme } = get();
    set({
      systemThemePicks,
      theme: themePref === "system" ? resolveTheme(themePref, systemThemePicks) : theme,
    });
  },
  themePickerOpen: false,
  themePickerOrigin: null,
  openThemePicker: () => set({ themePickerOpen: true, themePickerOrigin: get().themePref }),
  closeThemePicker: (commit) => {
    const { themePickerOrigin, setTheme } = get();
    if (!commit && themePickerOrigin) setTheme(themePickerOrigin);
    set({ themePickerOpen: false, themePickerOrigin: null });
  },
  shortcutBindings: initialShortcuts,
  setShortcutBinding: (id, binding) =>
    set((st) => {
      const shortcutBindings = { ...st.shortcutBindings, [id]: { ...binding } };
      saveShortcutOverrides(extractShortcutOverrides(shortcutBindings));
      return { shortcutBindings };
    }),
  resetShortcutBinding: (id) =>
    set((st) => {
      const shortcutBindings = { ...st.shortcutBindings, [id]: { ...DEFAULT_SHORTCUT_BINDINGS[id] } };
      saveShortcutOverrides(extractShortcutOverrides(shortcutBindings));
      return { shortcutBindings };
    }),
  resetShortcuts: () => {
    saveShortcutOverrides({});
    set({ shortcutBindings: resolveShortcutBindings().bindings });
  },
  sceneOverride: initialSceneOverride(),
  setSceneOverride: (sceneOverride) => set({ sceneOverride }),

  // Always start on Home — the mode is intentionally not persisted.
  mode: "home",
  setMode: (mode) => set({ mode }),

  navWidth: clampNavWidth(persistedUi.navWidth ?? DEFAULT_NAV_WIDTH),
  setNavWidth: (width) => set({ navWidth: clampNavWidth(width) }),

  projects: [],
  setProjects: (projects) => set({ projects }),
  workspaceLayouts: persistedUi.workspaceLayouts ?? {},
  lastWorkspaceScope: persistedUi.lastWorkspaceScope ?? null,
  setWorkspaceLayout: (scope, layout) =>
    set((st) => {
      const current = st.workspaceLayouts[scope] ?? EMPTY_WORKSPACE_LAYOUT;
      if (st.workspaceLayouts[scope] && JSON.stringify(current) === JSON.stringify(layout)) {
        return { lastWorkspaceScope: scope };
      }
      return {
        workspaceLayouts: { ...st.workspaceLayouts, [scope]: layout },
        lastWorkspaceScope: scope,
      };
    }),
  restoreSelection: (selectedProject, selectedRoot) =>
    set({ selectedProject, selectedRoot, focusSessionId: null }),

  selectedProject: null,
  selectProject: (selectedProject) =>
    set((st) => ({
      selectedProject,
      selectedRoot: null,
      lastWorkspaceScope: selectedProject?.path ?? st.lastWorkspaceScope,
      mode: selectedProject || st.selectedRoot ? "focus" : "home",
      // Switching to a different project drops the remembered focus session
      // (it belonged to the old project). Same-tick callers that set a new
      // focusSessionId right after this still win.
      focusSessionId: st.selectedProject?.path === selectedProject?.path ? st.focusSessionId : null,
    })),

  selectedRoot: null,
  selectRoot: (selectedRoot) =>
    set((st) => {
      const same = st.selectedRoot === selectedRoot;
      // null clears the selection (and goes home) unless a project is selected.
      if (selectedRoot === null && st.selectedProject) return { selectedRoot: null };
      return {
        selectedRoot,
        selectedProject: null,
        lastWorkspaceScope: selectedRoot ?? st.selectedProject?.path ?? st.lastWorkspaceScope,
        mode: selectedRoot ? "focus" : st.selectedProject ? "focus" : "home",
        focusSessionId: same ? st.focusSessionId : null,
      };
    }),

  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  palettePreset: null,
  setPalettePreset: (palettePreset) => set({ palettePreset }),
  openPalette: (preset) => set({ paletteOpen: true, palettePreset: preset ?? null }),

  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  updateAvailable: null,
  setUpdateAvailable: (updateAvailable) => set({ updateAvailable }),

  focusTab: persistedUi.focusTab ?? "plan",
  setFocusTab: (focusTab) => set({ focusTab }),

  bookmarks: persistedUi.bookmarks ?? [],
  setBookmarks: (bookmarks) => set({ bookmarks }),
  toggleBookmark: (path) => {
    const cur = get().bookmarks;
    const next = cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path];
    set({ bookmarks: next });
  },

  planSessions: {},
  setPlanSession: (s) =>
    set((st) => {
      if (!s) return { planSessions: {} };
      return { planSessions: { ...st.planSessions, [s.cwd]: s } };
    }),

  focusSessionId: null,
  setFocusSessionId: (focusSessionId) => set({ focusSessionId }),

  pendingWorkflow: null,
  setPendingWorkflow: (pendingWorkflow) => set({ pendingWorkflow }),

  toasts: [],
  pushToast: (text, kind = "info", actions) =>
    set((st) => {
      const id = (st.toasts.at(-1)?.id ?? 0) + 1;
      const toasts = [...st.toasts.slice(-4), { id, kind, text, ...(actions?.length ? { actions } : {}) }];
      setTimeout(
        () => {
          useTerp.setState((cur) => ({ toasts: cur.toasts.filter((t) => t.id !== id) }));
        },
        actions?.length ? 10_000 : 4500,
      );
      return { toasts };
    }),
  dismissToast: (id) => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })),

  cheatsheetOpen: false,
  setCheatsheetOpen: (cheatsheetOpen) => set({ cheatsheetOpen }),

  savedSessions: [],
  setSavedSessions: (savedSessions) => set({ savedSessions }),

  sessionActions: {},
  setSessionActions: (sessionActions) => set({ sessionActions }),

  watchedSessionId: null,
  setWatchedSessionId: (watchedSessionId) => set({ watchedSessionId }),

  notifications: [],
  attentionRaisedAt: {},
  pushNotification: (n, options) =>
    set((st) => {
      const id = (st.notifications[0]?.id ?? 0) + 1;
      const entry: AppNotification = { ...n, id, at: Date.now(), read: false, popup: !options?.silent };
      return {
        notifications: [entry, ...st.notifications].slice(0, MAX_NOTIFICATIONS),
        attentionRaisedAt: { ...st.attentionRaisedAt, [n.sessionId]: entry.at },
      };
    }),
  dismissNotificationPopup: (id) =>
    set((st) => ({
      notifications: st.notifications.map((n) => (n.id === id ? { ...n, popup: false } : n)),
    })),
  markNotificationsRead: () =>
    set((st) => ({ notifications: st.notifications.map((n) => ({ ...n, read: true })) })),
  discardNotification: (id) => set((st) => ({ notifications: st.notifications.filter((n) => n.id !== id) })),
  discardAllNotifications: () => set({ notifications: [] }),
  discardNotificationsOfEndedSessions: (runningSessionIds) =>
    set((st) => {
      const notifications = st.notifications.filter((n) => runningSessionIds.has(n.sessionId));
      const stale = Object.keys(st.attentionSessionIds).filter((id) => !runningSessionIds.has(Number(id)));
      const staleRaised = Object.keys(st.attentionRaisedAt).filter(
        (id) => !runningSessionIds.has(Number(id)),
      );
      if (notifications.length === st.notifications.length && stale.length === 0 && staleRaised.length === 0)
        return st;
      const attentionSessionIds = { ...st.attentionSessionIds };
      for (const id of stale) delete attentionSessionIds[Number(id)];
      const attentionRaisedAt = { ...st.attentionRaisedAt };
      for (const id of staleRaised) delete attentionRaisedAt[Number(id)];
      return { notifications, attentionSessionIds, attentionRaisedAt };
    }),
  doNotDisturb: persistedUi.doNotDisturb ?? false,
  setDoNotDisturb: (doNotDisturb) => set({ doNotDisturb }),
  soundOn: persistedUi.soundOn ?? false,
  setSoundOn: (soundOn) => set({ soundOn }),
  aiSummaries: persistedUi.aiSummaries ?? true,
  setAiSummaries: (aiSummaries) => set({ aiSummaries }),
  snoozedUntil: {},
  snoozeSession: (sessionId, until) =>
    set((st) => ({
      snoozedUntil: { ...st.snoozedUntil, [sessionId]: until },
      notifications: st.notifications.map((notification) =>
        notification.sessionId === sessionId ? { ...notification, popup: false } : notification,
      ),
    })),
  notificationsPanelOpen: false,
  setNotificationsPanelOpen: (notificationsPanelOpen) => set({ notificationsPanelOpen }),
  attentionSessionIds: {},
  setSessionAttention: (id, on) =>
    set((st) => {
      const next = { ...st.attentionSessionIds };
      if (on) next[id] = true;
      else delete next[id];
      return { attentionSessionIds: next };
    }),
  setAttentionIds: (ids) =>
    set({ attentionSessionIds: Object.fromEntries(ids.map((id) => [id, true as const])) }),
  watchingSessionIds: {},
  setWatchingIds: (ids) =>
    set({ watchingSessionIds: Object.fromEntries(ids.map((id) => [id, true as const])) }),
}));

// Persist selected UI state (mode, focus tab, nav, bookmarks) across restarts.
useTerp.subscribe((st) => persistUi(st));
