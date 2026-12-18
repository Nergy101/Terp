//! Terminal display preferences shared by xterm views.

export const DEFAULT_TERMINAL_FONT_SIZE = 12;
export const MIN_TERMINAL_FONT_SIZE = 8;
export const MAX_TERMINAL_FONT_SIZE = 32;
const FONT_SIZE_KEY = "terp.terminalFontSize";
const listeners = new Set<(size: number) => void>();

export function subscribeTerminalFontSize(listener: (size: number) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function clampTerminalFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_TERMINAL_FONT_SIZE;
  return Math.min(MAX_TERMINAL_FONT_SIZE, Math.max(MIN_TERMINAL_FONT_SIZE, Math.round(size)));
}

export function nextTerminalFontSize(current: number, direction: 1 | -1 | 0): number {
  if (direction === 0) return DEFAULT_TERMINAL_FONT_SIZE;
  return clampTerminalFontSize(current + direction);
}

export function loadTerminalFontSize(): number {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(FONT_SIZE_KEY);
    return raw == null ? DEFAULT_TERMINAL_FONT_SIZE : clampTerminalFontSize(Number(raw));
  } catch {
    return DEFAULT_TERMINAL_FONT_SIZE;
  }
}

export function saveTerminalFontSize(size: number): void {
  const clamped = clampTerminalFontSize(size);
  try {
    localStorage.setItem(FONT_SIZE_KEY, String(clamped));
  } catch {
    // The terminal still works when storage is unavailable.
  }
  for (const listener of listeners) listener(clamped);
}
