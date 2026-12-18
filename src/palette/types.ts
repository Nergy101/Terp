//! Shared types, fuzzy matching, ranking, and grouping helpers for the command palette.
import type { ReactNode } from "react";
import { THEMES } from "@/brand/terpData";
import type { Theme } from "@/store";

export interface Entry {
  id: string;
  group: string;
  keywords: string;
  label: ReactNode;
  onSelect: () => void | Promise<void>;
  disabled?: boolean;
  rank?: number;
}

/** A target a command acts on: a folder root or a project. */
export type PaletteTarget =
  | { kind: "root"; path: string; name: string }
  | { kind: "project"; path: string; name: string; root: string };

/** A command that needs a target: selecting it opens the second-stage picker. */
export interface PendingAction {
  title: string;
  placeholder: string;
  run: (t: PaletteTarget) => void | Promise<void>;
  /** Only offer projects as targets (⌘F quick-find), not folder roots. */
  projectsOnly?: boolean;
}

export const GROUPS = [
  "Recent",
  "Actions",
  "Sessions",
  "Running sessions",
  "Project actions",
  "Worktrees",
  "Board cards",
  "Projects",
];

/** Subsequence match: every query word appears as a substring or in-order subsequence. */
export function fuzzy(haystack: string, needle: string): boolean {
  if (!needle) return true;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  const words = n.split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => {
    if (h.includes(w)) return true;
    let i = 0;
    for (const ch of h) {
      if (ch === w[i]) i++;
      if (i === w.length) return true;
    }
    return false;
  });
}

/** The theme after `current` in the Settings order (wraps around). */
export function nextTheme(current: Theme) {
  const i = THEMES.findIndex((t) => t.id === current);
  return THEMES[(i + 1) % THEMES.length];
}

export function rankPaletteTarget(t: PaletteTarget, rawQuery: string): number {
  const ql = rawQuery.trim().toLowerCase();
  if (!ql) return 0;
  const name = t.name.toLowerCase();
  if (name === ql) return 0;
  if (name.startsWith(ql)) return 1;
  if (name.includes(ql)) return 2;
  return 3;
}

export function filterAndRankEntries(
  entries: Entry[],
  q: string,
  projectOnly: boolean,
  recentIds: string[],
): Entry[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const allowedGroups = projectOnly ? new Set(["Projects"]) : null;
  if (!q && !projectOnly && recentIds.length > 0) {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const recent = recentIds
      .map((id) => byId.get(id))
      .filter((e): e is Entry => !!e)
      .map((e) => ({ ...e, group: "Recent" }));
    return [...recent, ...entries.filter((e) => !recentIds.includes(e.id))];
  }
  const score = (e: Entry): number => {
    if (allowedGroups && !allowedGroups.has(e.group)) return Infinity;
    let total = e.rank ?? 9;
    if (!words.length) return total;
    const hay = `${e.keywords} ${typeof e.label === "string" ? e.label : ""}`.toLowerCase();
    for (const w of words) {
      if (!fuzzy(e.keywords, w)) return Infinity;
      if (hay.includes(` ${w}`) || hay.startsWith(w)) total -= 2;
      else if (hay.includes(w)) total -= 1;
      const labelText =
        typeof e.label === "string"
          ? e.label
          : ((e.label as { props?: { children?: unknown } })?.props?.children ?? "");
      if (String(labelText).toLowerCase().includes(w)) total -= 1.5;
    }
    const g = GROUPS.indexOf(e.group);
    if (g >= 0) total += g * 0.35;
    return total;
  };
  return entries
    .map((e) => ({ e, sc: q ? score(e) : (e.rank ?? 9) }))
    .filter((x) => x.sc !== Infinity)
    .sort((a, b) => a.sc - b.sc)
    .map((x) => x.e);
}

export function groupPaletteEntries(visible: Entry[]): { name: string; items: Entry[] }[] {
  const order = (name: string) => {
    const i = GROUPS.indexOf(name);
    return i < 0 ? GROUPS.length : i;
  };
  const map = new Map<string, Entry[]>();
  for (const e of visible) {
    const arr = map.get(e.group) ?? [];
    arr.push(e);
    map.set(e.group, arr);
  }
  return [...map.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]))
    .map(([name, items]) => ({ name, items }));
}
