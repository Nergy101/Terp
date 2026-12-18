//! Shared types and pure helpers for the Sessions tab.
import type { AgentSession, HistoryEntry } from "@/lib/tauri";
import { sessionRef, type SessionRef, type WorkspaceLayout } from "@/lib/workspace";

export interface SessionTab {
  id: number;
  cli: string;
  cwd: string;
  title: string;
  lastOutputAt: number;
  session: AgentSession;
}

export interface HistoryGroup {
  key: string;
  label: string;
  items: HistoryEntry[];
}

export function workspaceLayoutFor(
  tabs: SessionTab[],
  active: SessionTab | null,
  split: { splitId: number | null; ratio: number; focusedPane: "main" | "side" },
  hiddenIds: Set<number>,
): WorkspaceLayout {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const refFor = (id: number | null): SessionRef | null => {
    const tab = id == null ? undefined : byId.get(id);
    return tab ? sessionRef(tab.session) : null;
  };
  const side = refFor(split.splitId);
  return {
    tabOrder: tabs.map((tab) => sessionRef(tab.session)),
    active: active ? sessionRef(active.session) : null,
    split:
      split.splitId != null && side ? { side, ratio: split.ratio, focusedPane: split.focusedPane } : null,
    hidden: tabs.filter((tab) => hiddenIds.has(tab.id)).map((tab) => sessionRef(tab.session)),
  };
}

/** Group newest-first session history entries by calendar day ("Today", "Yesterday", date). */
export function groupSessionHistory(history: HistoryEntry[] | undefined, limit = 20): HistoryGroup[] {
  const dayKeyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const now = new Date();
  const todayKey = dayKeyOf(now);
  const yesterdayKey = dayKeyOf(new Date(now.getTime() - 86400_000));
  const groups: HistoryGroup[] = [];
  for (const h of (history ?? []).slice(0, limit)) {
    const d = new Date(h.started_at * 1000);
    const key = dayKeyOf(d);
    const label =
      key === todayKey
        ? "Today"
        : key === yesterdayKey
          ? "Yesterday"
          : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(h);
    else groups.push({ key, label, items: [h] });
  }
  return groups;
}

/** Short folder label for a history entry's cwd relative to the current scope. */
export function folderLabelOf(hCwd: string, scopeCwd: string | null): string {
  const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
  if (!scopeCwd) return hCwd;
  if (hCwd === scopeCwd) return baseName(scopeCwd);
  if (hCwd.startsWith(`${scopeCwd}/`) || hCwd.startsWith(`${scopeCwd}\\`)) {
    return hCwd.slice(scopeCwd.length + 1);
  }
  return baseName(hCwd);
}
