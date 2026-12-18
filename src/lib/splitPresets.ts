//! Saved split-view layout presets, persisted in localStorage.
export interface SplitPreset {
  name: string;
  mainId: number;
  sideId: number;
  ratio: number;
}

const KEY = "terp.splitPresets";
const MAX = 5;

export function loadSplitPresets(): SplitPreset[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr.filter((x) => x && typeof x.name === "string").slice(0, MAX);
    }
  } catch {
    /* ignore */
  }
  return [];
}

export function saveSplitPreset(p: SplitPreset): SplitPreset[] {
  try {
    const cur = loadSplitPresets().filter((x) => x.name !== p.name);
    const next = [p, ...cur].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadSplitPresets();
  }
}

export function deleteSplitPreset(name: string): SplitPreset[] {
  try {
    const next = loadSplitPresets().filter((x) => x.name !== name);
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadSplitPresets();
  }
}
