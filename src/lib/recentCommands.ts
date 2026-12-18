//! Recently used command-palette entries, persisted in localStorage.
const KEY = "terp.recentCommands";
const MAX = 5;

export function loadRecentCommands(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === "string").slice(0, MAX);
    }
  } catch {
    /* ignore */
  }
  return [];
}

export function pushRecentCommand(id: string): string[] {
  try {
    const cur = loadRecentCommands().filter((x) => x !== id);
    const next = [id, ...cur].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadRecentCommands();
  }
}
