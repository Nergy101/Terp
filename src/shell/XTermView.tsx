//! Reusable xterm.js view. Two modes:
//!  - attach: bind to an already-spawned PTY session id (read/write).
//!  - spawn : create a new session via `spawn_agent` in `cwd` (used by Terminal tab).
import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { listen } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import { api, type SessionOutput } from "@/lib/tauri";
import { reportError } from "@/lib/errors";
import { SHORTCUT_DEFINITIONS, hasShortcutModifier, matchesShortcut } from "@/lib/shortcuts";
import {
  loadTerminalFontSize,
  nextTerminalFontSize,
  saveTerminalFontSize,
  subscribeTerminalFontSize,
} from "@/lib/terminal";
import { useTerp, type Theme } from "@/store";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

/** Fire a macOS notification (asks for permission once). */
export async function notify(title: string, body: string) {
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (granted) sendNotification({ title, body });
  } catch {
    /* notification unavailable */
  }
}

function writeToSession(id: number | null, data: string): void {
  if (id == null) return;
  api.sessionWrite(id, data).catch((error) => {
    reportError(error, "Could not write to the terminal", [
      { label: "Retry", onClick: () => writeToSession(id, data) },
    ]);
  });
}

/** xterm palette per app theme. Dark mirrors Graphite; light is a soft
 * "Paper" terminal with the same accent hues darkened for contrast. */
const THEME_DARK = {
  background: "#09090b",
  foreground: "#e4e4e7",
  cursor: "#22d3ee",
  selectionBackground: "rgba(34,211,238,0.25)",
  black: "#18181b",
  red: "#fb7185",
  green: "#34d399",
  yellow: "#fbbf24",
  blue: "#38bdf8",
  magenta: "#a78bfa",
  cyan: "#22d3ee",
  white: "#e4e4e7",
  brightBlack: "#52525b",
  brightRed: "#fda4af",
  brightGreen: "#6ee7b7",
  brightYellow: "#fde68a",
  brightBlue: "#7dd3fc",
  brightMagenta: "#c4b5fd",
  brightCyan: "#67e8f9",
  brightWhite: "#f4f4f5",
};
const THEME_LIGHT = {
  background: "#fbfbfc",
  foreground: "#27272a",
  cursor: "#0891b2",
  selectionBackground: "rgba(8,145,178,0.18)",
  black: "#27272a",
  red: "#be123c",
  green: "#047857",
  yellow: "#b45309",
  blue: "#0369a1",
  magenta: "#7c3aed",
  cyan: "#0e7490",
  white: "#e4e4e7",
  brightBlack: "#71717a",
  brightRed: "#e11d48",
  brightGreen: "#059669",
  brightYellow: "#d97706",
  brightBlue: "#0284c7",
  brightMagenta: "#8b5cf6",
  brightCyan: "#0891b2",
  brightWhite: "#18181b",
};
/** Read a theme token (`--ok`) off <html> as a colour string. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Terminal palette for the extra Terp themes, built from the theme's own tokens
 * so terminals always match the surrounding UI. Graphite and Paper keep their hand-tuned palettes. */
function themedXterm() {
  const accent = token("--accent");
  const accentRgb = token("--accent-rgb").split(/\s+/).join(",");
  return {
    background: token("--bg"),
    foreground: token("--text2"),
    cursor: accent,
    selectionBackground: `rgba(${accentRgb},0.3)`,
    black: token("--panel2"),
    red: token("--danger"),
    green: token("--ok"),
    yellow: token("--warn"),
    blue: token("--accent-strong"),
    magenta: token("--muted"),
    cyan: accent,
    white: token("--text2"),
    brightBlack: token("--faint"),
    brightRed: token("--danger"),
    brightGreen: token("--ok"),
    brightYellow: token("--warn"),
    brightBlue: accent,
    brightMagenta: token("--text2"),
    brightCyan: accent,
    brightWhite: token("--text"),
  };
}

function xtermTheme(theme: Theme) {
  if (theme === "dark") return THEME_DARK;
  if (theme === "light") return THEME_LIGHT;
  return themedXterm();
}

function hasMeasurableHost(host: HTMLElement): boolean {
  return host.clientWidth > 0 && host.clientHeight > 0;
}

/** Wait until WKWebView has laid out the host before replaying a full-screen TUI. */
function waitForUsableTerminalLayout(
  host: HTMLElement,
  term: XTerm,
  fit: FitAddon,
): { promise: Promise<boolean>; cancel: () => void } {
  let observer: ResizeObserver | null = null;
  let settled = false;
  let resolvePromise: (ready: boolean) => void = () => {};
  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve;
  });

  function cleanup() {
    observer?.disconnect();
    window.removeEventListener("resize", check);
  }

  function finish(ready: boolean) {
    if (settled) return;
    settled = true;
    cleanup();
    resolvePromise(ready);
  }

  function check() {
    if (settled || !hasMeasurableHost(host)) return;
    try {
      fit.fit();
      // A hidden WKWebView can report a 2×1 host. Do not parse a full-screen
      // TUI into that buffer; it cannot be reconstructed by a later resize.
      if (term.cols < 10 || term.rows < 4) return;
    } catch {
      return;
    }
    finish(true);
  }

  observer = new ResizeObserver(check);
  observer.observe(host);
  window.addEventListener("resize", check);
  check();
  return { promise, cancel: () => finish(false) };
}

export interface XTermViewProps {
  /** Attach to an existing PTY session. Takes precedence over `cwd` spawning. */
  sessionId?: number | null;
  /** Spawn a new session in this directory. */
  cwd?: string;
  cli?: string;
  args?: string[];
  /** Restart the spawned session when this changes. */
  sessionKey?: string;
  onExited?: () => void;
  /** Called when the user asks to search in this terminal (⌘F); the parent may
   * show its own search bar. When omitted, a built-in inline bar is used. */
  onSearchRequest?: () => void;
  /** Whether this terminal is the one on screen. Becoming active gives it keyboard focus,
   * so Tab (path completion) and typing reach the shell instead of the tab button you clicked. */
  active?: boolean;
}

/** After the tab switch has re-fitted the terminal (Sessions dispatches a resize after 60 ms). */
const FOCUS_AFTER_SWITCH_MS = 100;

export function XTermView({
  sessionId,
  cwd,
  cli,
  args,
  sessionKey,
  onExited,
  onSearchRequest,
  active = true,
}: XTermViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const fontSizeRef = useRef(loadTerminalFontSize());
  const sessionRef = useRef<number | null>(null);
  const cliRef = useRef(cli);
  cliRef.current = cli;
  const wheelAccRef = useRef(0);
  const [status, setStatus] = useState<"idle" | "running" | "exited" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [restartTick, setRestartTick] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const onSearchRequestRef = useRef(onSearchRequest);
  onSearchRequestRef.current = onSearchRequest;
  const argsKey = JSON.stringify(args ?? null);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => termRef.current?.focus(), FOCUS_AFTER_SWITCH_MS);
    return () => clearTimeout(timer);
  }, [active]);

  // Re-theme the terminal when the app theme switches.
  useEffect(() => {
    const unsub = useTerp.subscribe((st, prev) => {
      if (st.theme !== prev.theme) if (termRef.current) termRef.current.options.theme = xtermTheme(st.theme);
    });
    return unsub;
  }, []);

  // Keep every mounted terminal (including split panes) on the same font size.
  useEffect(
    () =>
      subscribeTerminalFontSize((size) => {
        fontSizeRef.current = size;
        const term = termRef.current;
        if (!term) return;
        term.options.fontSize = size;
        try {
          fitRef.current?.fit();
        } catch {
          /* not measured yet */
        }
        const id = sessionRef.current;
        if (id != null) api.sessionResize(id, term.rows, term.cols).catch(() => {});
      }),
    [],
  );

  // Create the xterm instance once per host.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new XTerm({
      // Menlo/JetBrains first; Fira Code Nerd Font fills in box-drawing /
      // powerline glyphs that Claude Code and other TUIs emit.
      fontFamily:
        '"JetBrains Mono", "FiraCode Nerd Font Mono", "Fira Code Nerd Font", Menlo, ui-monospace, monospace',
      fontSize: fontSizeRef.current,
      lineHeight: 1.25,
      cursorBlink: true,
      theme: xtermTheme(useTerp.getState().theme),
      scrollback: 5000,
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    searchRef.current = search;
    term.open(host);
    // Keep xterm's built-in DOM renderer. WebGL can leave terminals blank in
    // WKWebView after a context loss, making restored sessions appear empty.
    if (hasMeasurableHost(host)) {
      try {
        fit.fit();
      } catch {
        /* not measured yet */
      }
    }
    // Registry-driven terminal keys. Terminal bindings stop propagation; app
    // bindings are reserved from the PTY but bubble to the central dispatcher.
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown") return true;
      const matches = (definition: (typeof SHORTCUT_DEFINITIONS)[number]) =>
        matchesShortcut(ev, useTerp.getState().shortcutBindings[definition.id] ?? definition.defaultBinding);
      const stop = () => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      const terminalMatch = SHORTCUT_DEFINITIONS.find(
        (definition) => definition.scope === "terminal" && matches(definition),
      );
      if (terminalMatch) {
        switch (terminalMatch.id) {
          case "terminal-newline":
            stop();
            writeToSession(sessionRef.current, "\n");
            return false;
          case "terminal-line-kill-before":
            stop();
            writeToSession(sessionRef.current, "\x15");
            return false;
          case "terminal-line-kill-after":
            stop();
            writeToSession(sessionRef.current, "\x0b");
            return false;
          case "terminal-search":
            stop();
            if (onSearchRequestRef.current) onSearchRequestRef.current();
            else {
              setSearchOpen(true);
              setTimeout(() => searchInputRef.current?.focus(), 0);
            }
            return false;
          case "terminal-clear":
            stop();
            term.clear();
            term.focus();
            return false;
          case "terminal-zoom-in":
          case "terminal-zoom-out":
          case "terminal-zoom-reset": {
            stop();
            const direction =
              terminalMatch.id === "terminal-zoom-in" ? 1 : terminalMatch.id === "terminal-zoom-out" ? -1 : 0;
            const next = nextTerminalFontSize(fontSizeRef.current, direction);
            fontSizeRef.current = next;
            saveTerminalFontSize(next);
            return false;
          }
          case "terminal-copy": {
            const selection = term.getSelection();
            if (!selection) return true; // preserve Ctrl/Cmd+C as SIGINT with no selection
            stop();
            navigator.clipboard?.writeText(selection).catch((error) => {
              reportError(error, "Could not copy the terminal selection", [
                {
                  label: "Retry",
                  onClick: () => void navigator.clipboard?.writeText(selection).catch(() => {}),
                },
              ]);
            });
            return false;
          }
          case "terminal-paste":
            // Let the browser paste natively; xterm reads the paste event synchronously.
            return false;
        }
      }
      const appMatch =
        hasShortcutModifier(ev) &&
        SHORTCUT_DEFINITIONS.some(
          (definition) =>
            (definition.scope === "global" || definition.scope === "sessions") && matches(definition),
        );
      return appMatch ? false : true;
    });
    // OpenCode's TUI (opentui) runs in the alternate screen with mouse
    // reporting on, so xterm forwards wheel ticks as mouse reports to its
    // scrollbox — which scrolls unreliably (trackpad pixel deltas are
    // dropped below a line of movement). Its documented transcript scroll
    // keys are PageUp/PageDown, so in the alternate buffer translate the
    // wheel into those instead. Other agents (claude handles its own
    // wheel scrolling) and the normal buffer keep xterm's behaviour.
    term.attachCustomWheelEventHandler((ev) => {
      const cliBase = (cliRef.current ?? "").split(/[\\/]/).pop()?.toLowerCase();
      if (cliBase !== "opencode") return true;
      if (term.buffer.active.type !== "alternate") return true;
      ev.preventDefault();
      const linePx = Math.max(1, (term.options.fontSize ?? 13) * (term.options.lineHeight ?? 1.25));
      const lines = ev.deltaMode === 1 ? ev.deltaY * 3 : ev.deltaY / linePx;
      wheelAccRef.current += lines;
      const threshold = 3;
      while (wheelAccRef.current <= -threshold) {
        writeToSession(sessionRef.current, "\x1b[5~"); // PageUp
        wheelAccRef.current += threshold;
      }
      while (wheelAccRef.current >= threshold) {
        writeToSession(sessionRef.current, "\x1b[6~"); // PageDown
        wheelAccRef.current -= threshold;
      }
      return false;
    });
    termRef.current = term;

    let resizeTimer: number | null = null;
    const resize = () => {
      if (!hasMeasurableHost(host)) return;
      try {
        fit.fit();
        const id = sessionRef.current;
        if (id === null) return;
        if (resizeTimer !== null) window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
          resizeTimer = null;
          const cur = sessionRef.current;
          if (cur !== null) api.sessionResize(cur, term.rows, term.cols).catch(() => {});
        }, 50);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("resize", resize);
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // Forward input once a session is attached.
    const dataDisposable = term.onData((data) => {
      writeToSession(sessionRef.current, data);
    });

    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", resize);
      ro.disconnect();
      dataDisposable.dispose();
      searchRef.current = null;
      fitRef.current = null;
      termRef.current = null;
      term.dispose();
    };
  }, []);

  // Attach / spawn when the target changes.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    let owned: number | null = null; // only kill sessions we spawned
    let cancelLayoutWait: (() => void) | null = null;

    // PTY output arrives base64-encoded raw bytes. xterm.js decodes UTF-8
    // incrementally across writes, so multi-byte glyphs split by a read
    // boundary (or by chunking) render correctly instead of as U+FFFD.
    const decodeB64 = (b64: string): Uint8Array => {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    };

    const decodeSeqLE = (frame: Uint8Array): number => {
      const view = new DataView(frame.buffer, frame.byteOffset + 1, 8);
      return Number(view.getBigUint64(0, true));
    };

    const registerListener = async <T,>(
      event: string,
      handler: (ev: { payload: T }) => void,
    ): Promise<boolean> => {
      const unlisten = await listen<T>(event, handler);
      if (disposed) {
        unlisten();
        return false;
      }
      unlisteners.push(unlisten);
      return true;
    };

    const attach = async (id: number) => {
      const host = hostRef.current;
      const fit = fitRef.current;
      if (!host || !fit) return;
      const layoutWait = waitForUsableTerminalLayout(host, term, fit);
      cancelLayoutWait = layoutWait.cancel;
      const laidOut = await layoutWait.promise;
      cancelLayoutWait = null;
      if (disposed || !laidOut) return;
      sessionRef.current = id;
      setStatus("running");
      const pending: { seq: number; bytes: Uint8Array }[] = [];
      let ready = false;
      let lastSeq = 0;

      // Match the PTY to the measured xterm before taking any replay snapshot.
      // Otherwise a full-screen TUI can be replayed using stale dimensions.
      await api.sessionResize(id, term.rows, term.cols).catch(() => {});
      if (disposed) return;

      const writeChunk = (seq: number, bytes: Uint8Array) => {
        if (disposed) return;
        if (seq === 0 || seq > lastSeq) {
          if (seq > lastSeq) lastSeq = seq;
          term.write(bytes);
        }
      };

      const markExited = () => {
        if (disposed) return;
        setStatus("exited");
        term.write("\r\n\x1b[2m[process exited]\x1b[0m\r\n");
        onExited?.();
      };

      const writeSnapshot = async (snap: SessionOutput) => {
        const screen = await api.sessionScreen(id).catch(() => null);
        if (disposed) return;
        if (screen?.alternate) {
          // Raw history can contain output from an older PTY size. Replaying
          // that into xterm corrupts alternate-screen TUIs; use the current
          // virtual screen instead and retain only newer live frames.
          term.write("\x1b[?1049h");
          term.write(decodeB64(screen.contents));
          lastSeq = Math.max(snap.last_seq, screen.last_seq);
        } else {
          for (const c of snap.chunks) term.write(decodeB64(c.b64));
          lastSeq = snap.last_seq;
        }
      };

      // Prefer zero-base64 binary frames over a Tauri Channel; fall back to events if unavailable.
      let subscribed = false;
      try {
        const snap = await api.sessionSubscribe(id, (frame) => {
          if (disposed || frame.length === 0) return;
          if (frame[0] === 1) {
            markExited();
            return;
          }
          if (frame[0] === 0 && frame.length >= 9) {
            const seq = decodeSeqLE(frame);
            const bytes = frame.subarray(9);
            if (ready) writeChunk(seq, bytes);
            else pending.push({ seq, bytes: bytes.slice() });
          }
        });
        if (disposed) return;
        if (snap) {
          await writeSnapshot(snap);
          subscribed = true;
        }
      } catch {
        if (disposed) return;
      }

      if (!subscribed) {
        const okOut = await registerListener<string | { seq?: number; b64?: string }>(
          `session://output/${id}`,
          (ev) => {
            if (disposed) return;
            let seq = 0;
            let b64 = "";
            if (typeof ev.payload === "string") {
              b64 = ev.payload;
              try {
                const msg = JSON.parse(ev.payload) as { seq?: number; b64?: string };
                if (msg && typeof msg.b64 === "string") {
                  seq = msg.seq ?? 0;
                  b64 = msg.b64;
                }
              } catch {
                /* legacy/plain base64 payload */
              }
            } else if (ev.payload && typeof ev.payload.b64 === "string") {
              seq = ev.payload.seq ?? 0;
              b64 = ev.payload.b64;
            }
            if (!b64) return;
            const bytes = decodeB64(b64);
            if (ready) writeChunk(seq, bytes);
            else pending.push({ seq, bytes });
          },
        );
        if (!okOut) return;
        const okExit = await registerListener(`session://exit/${id}`, markExited);
        if (!okExit) return;
        try {
          const snap = await api.sessionOutput(id);
          if (disposed) return;
          if (snap) await writeSnapshot(snap);
        } catch {
          if (disposed) return;
        }
      }

      if (disposed) return;
      ready = true;
      for (const chunk of pending) writeChunk(chunk.seq, chunk.bytes);
      try {
        term.focus();
      } catch {
        /* ignore */
      }
    };

    (async () => {
      try {
        setErr(null);
        if (sessionId != null) {
          await attach(sessionId);
        } else if (cwd) {
          setStatus("idle");
          const shell = cli ?? "zsh";
          const shellArgs = args ?? (cli ? [] : ["-l"]);
          const id = await api.spawnAgent(shell, cwd, shellArgs);
          if (disposed) {
            api.killSession(id).catch(() => {});
            return;
          }
          owned = id;
          await attach(id);
        }
      } catch (e) {
        if (!disposed) {
          setStatus("error");
          setErr(String(e));
          term.write(`\x1b[31m${String(e)}\x1b[0m\r\n`);
        }
      }
    })();

    return () => {
      disposed = true;
      cancelLayoutWait?.();
      cancelLayoutWait = null;
      for (const u of unlisteners) u();
      sessionRef.current = null;
      if (owned !== null) api.killSession(owned).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, cwd, cli, argsKey, sessionKey, restartTick]);

  const canRestart = sessionId == null && !!cwd;

  return (
    <div className="h-full w-full flex flex-col bg-bg min-h-0">
      {canRestart && (
        <div className="flex items-center gap-2 px-2.5 py-1 border-b border-border text-[12.5px] text-faint shrink-0">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              status === "running"
                ? "bg-ok"
                : status === "error"
                  ? "bg-danger"
                  : status === "exited"
                    ? "bg-dim"
                    : "bg-warn"
            }`}
          />
          <span className="mono truncate">{cwd}</span>
          <span className="mono text-dim">{status}</span>
          <button
            className="ml-auto btn-ghost !py-0.5 !px-2 text-[12.5px]"
            title="Restart the session"
            onClick={() => {
              termRef.current?.reset();
              setRestartTick((t) => t + 1);
            }}
          >
            Restart
          </button>
        </div>
      )}
      {searchOpen && (
        <div className="xterm-search flex items-center gap-1.5 px-2.5 py-1 border-b border-border bg-panel/60 shrink-0">
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value) searchRef.current?.findNext(e.target.value);
              else searchRef.current?.clearDecorations();
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) searchRef.current?.findPrevious(searchQuery, { incremental: false });
                else searchRef.current?.findNext(searchQuery, { incremental: false });
              } else if (e.key === "Escape") {
                e.preventDefault();
                setSearchOpen(false);
                searchRef.current?.clearDecorations();
                termRef.current?.focus();
              }
            }}
            placeholder="Find in terminal…"
            className="flex-1 bg-input border border-border rounded-sm px-2 py-0.5 text-[13px] text-text outline-none focus:border-accent/50"
          />
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12.5px]"
            title="Previous match (⇧↵)"
            onClick={() =>
              searchQuery && searchRef.current?.findPrevious(searchQuery, { incremental: false })
            }
          >
            ↑
          </button>
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12.5px]"
            title="Next match (↵)"
            onClick={() => searchQuery && searchRef.current?.findNext(searchQuery, { incremental: false })}
          >
            ↓
          </button>
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12.5px]"
            title="Close search (Esc)"
            onClick={() => {
              setSearchOpen(false);
              searchRef.current?.clearDecorations();
              termRef.current?.focus();
            }}
          >
            ✕
          </button>
        </div>
      )}
      <div
        ref={hostRef}
        className="flex-1 min-h-0 w-full overflow-hidden"
        onMouseDown={() => termRef.current?.focus()}
      />
      {err && (
        <div className="px-2.5 py-1 border-t border-border text-danger text-[12.5px] flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words">{err}</span>
          <button
            className="btn-ghost !py-0.5 !px-2 shrink-0"
            onClick={() => {
              setErr(null);
              setRestartTick((tick) => tick + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
