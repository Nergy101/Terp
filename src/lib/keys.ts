//! Keystroke rules shared by the terminal views.

/** Minimal shape of a DOM KeyboardEvent the rules care about. */
export interface KeyEventLike {
  type: string;
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

/**
 * Shift+Enter in a session terminal: the bytes to write to the PTY so the
 * running CLI inserts a next line in its input instead of submitting.
 * Returns null when the key should fall through to xterm's default handling
 * (Enter and Shift+Enter both emit "\r" by default, which sends the line).
 */
export function shiftEnterNewline(ev: KeyEventLike): string | null {
  if (ev.type !== "keydown") return null;
  if (ev.key !== "Enter" || !ev.shiftKey) return null;
  // ⌘/⌃/⌥ combos are app shortcuts or PTY control sequences — leave them alone.
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return null;
  return "\n";
}

/**
 * ⌘⌫ / ⌘⌦ (Cmd+Delete / Cmd+Forward-Delete) in a session terminal: the
 * bytes to write to the PTY to clear the input line, like other editors.
 * macOS "delete" is Backspace — ⌘⌫ clears before the cursor (readline
 * Ctrl+U), ⌘⌦ clears after it (Ctrl+K). Returns null when the key should fall
 * through to xterm's default handling.
 */
export function cmdLineKill(ev: KeyEventLike): string | null {
  if (ev.type !== "keydown") return null;
  if (!ev.metaKey || ev.shiftKey || ev.ctrlKey || ev.altKey) return null;
  if (ev.key === "Backspace") return "\x15"; // Ctrl+U — kill to start of line
  if (ev.key === "Delete") return "\x0b"; // Ctrl+K — kill to end of line
  return null;
}
