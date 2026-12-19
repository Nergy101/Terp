//! Demo mode for screenshots: `npm run dev` then open `/?demo`. Pretends to be the Tauri host and answers every
//! command with the made-up workspace in fixtures.ts. Development builds only; nothing here ships.
import {
  ATTENTION_IDS,
  BOOKMARKS,
  CONFIG,
  CONFIG_TEXT,
  HISTORY,
  PRS,
  PROJECTS,
  SESSIONS,
  WAITING_TERMINAL,
  VIBE_FULL_SCREEN_TERMINAL,
  VIBE_STALE_FULL_SCREEN_TERMINAL,
  WORKING_TERMINAL,
  WORKTREES,
} from "@/demo/fixtures";

type Handler = (args: Record<string, unknown>) => unknown;

const CLI_STATUS = {
  bundled: "/Applications/Terp.app/Contents/MacOS/terp",
  install_dir: "/usr/local/bin",
  installed: true,
  up_to_date: true,
  on_path: true,
};

const MODES = [
  {
    agent: "claude",
    choices: [
      { value: "default", label: "Ask first" },
      { value: "acceptEdits", label: "Accept edits" },
      { value: "plan", label: "Plan only" },
    ],
    custom: [],
  },
  {
    agent: "vibe",
    choices: [
      { value: "default", label: "Ask first" },
      { value: "smart-approve", label: "Smart approve" },
    ],
    custom: [],
  },
];

const handlers: Record<string, Handler> = {
  scan_projects: () => ({ projects: PROJECTS, scanned_roots: Object.keys(CONFIG.roots) }),
  rescan: () => ({ projects: PROJECTS, scanned_roots: Object.keys(CONFIG.roots) }),
  list_cached_projects: () => PROJECTS,
  list_sessions: () => SESSIONS.map((session) => ({ ...session })),
  list_attention: () => ATTENTION_IDS,
  all_history: () => HISTORY,
  import_agent_sessions: () => ({ found: 0, imported: 0, duplicates: 0 }),
  session_history: () => HISTORY,
  all_worktrees: () => WORKTREES,
  list_all_prs: () => PRS,
  get_config: () => CONFIG,
  set_open_with_agents: (a) => {
    CONFIG.open_with_agents = a.agents as string[] | null;
    return null;
  },
  complete_tutorial: () => null,
  set_project_override: (a) => {
    const { path, tracker, agent, args } = a as {
      path: string;
      tracker: string | null;
      agent: string | null;
      args: string | null;
    };
    CONFIG.projects = { ...(CONFIG.projects ?? {}), [path]: { tracker, agent, args } };
    return null;
  },
  get_config_text: () => CONFIG_TEXT,
  get_bookmarks: () => BOOKMARKS,
  list_presets: () => [],
  list_boards: () => [],
  get_saved_sessions: () => [],
  agent_mode_choices: () => MODES,
  cli_status: () => CLI_STATUS,
  stats_enabled: () => true,
  stats_summary: () => [],
  track_event: () => null,
  list_worktrees: () => [],
  project_log: () => [],
  session_output: (args) => {
    const text =
      args.id === 1
        ? WAITING_TERMINAL
        : args.id === 2
          ? WORKING_TERMINAL
          : args.id === 6
            ? VIBE_STALE_FULL_SCREEN_TERMINAL
            : "";
    const chunks = text ? [{ seq: 1, b64: btoa(unescape(encodeURIComponent(text))) }] : [];
    return { last_seq: chunks.length, chunks };
  },
  session_screen: (args) => {
    if (args.id !== 6) return null;
    const contents = btoa(unescape(encodeURIComponent(VIBE_FULL_SCREEN_TERMINAL)));
    return { last_seq: 1, alternate: true, contents };
  },
  session_subscribe: (args) => {
    const text =
      args.id === 1
        ? WAITING_TERMINAL
        : args.id === 2
          ? WORKING_TERMINAL
          : args.id === 6
            ? VIBE_STALE_FULL_SCREEN_TERMINAL
            : "";
    const chunks = text ? [{ seq: 1, b64: btoa(unescape(encodeURIComponent(text))) }] : [];
    return { last_seq: chunks.length, chunks };
  },
  kill_session: (args) => {
    const session = SESSIONS.find((item) => item.id === Number(args.id));
    if (session) session.status = "killed";
    return null;
  },
  "plugin:updater|check": () => null,
};

let nextCallback = 1;
const callbacks = new Map<number, (payload: unknown) => void>();
const listeners = new Map<string, Set<number>>();

function listen(args: Record<string, unknown>): number {
  const event = String(args.event);
  const handler = Number(args.handler);
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(handler);
  return handler;
}

/** Fire an event at the app, like the backend does: `__demoEmit("attention://raised", {...})`. */
function emit(event: string, payload: unknown) {
  listeners.get(event)?.forEach((id) => callbacks.get(id)?.({ event, id, payload }));
}

export function installDemoHost() {
  const w = window as unknown as Record<string, unknown>;
  w.__TAURI_INTERNALS__ = {
    transformCallback: (cb: (payload: unknown) => void) => {
      const id = nextCallback++;
      callbacks.set(id, cb);
      return id;
    },
    unregisterCallback: (id: number) => callbacks.delete(id),
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      if (cmd === "plugin:event|listen") return listen(args);
      if (cmd === "plugin:event|unlisten") return null;
      const handler = handlers[cmd];
      if (!handler) {
        console.debug(`[demo] no fixture for ${cmd}`);
        return null;
      }
      return handler(args);
    },
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  };
  // `listen()` hands this to its unlisten function.
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event: string, id: number) => listeners.get(event)?.delete(id),
  };
  w.__demoEmit = emit;
}
