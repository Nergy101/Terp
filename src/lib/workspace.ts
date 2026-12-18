//! Stable, serializable session references for per-project workspace layout.
//!
//! PTY session IDs are intentionally not stable across app restarts. A workspace
//! stores references instead, then matches them to newly spawned sessions.

import type { AgentSession } from "@/lib/tauri";
import { clampSplitRatio } from "@/lib/splitView";

export interface SessionRef {
  cli: string;
  cwd: string;
  goal: string | null;
  conversationId: string | null;
  /** Unix seconds; useful as a tiebreaker for shells in the same directory. */
  startedAt: number;
}

export interface WorkspaceSplit {
  side: SessionRef | null;
  ratio: number;
  focusedPane: "main" | "side";
}

export interface WorkspaceLayout {
  tabOrder: SessionRef[];
  active: SessionRef | null;
  split: WorkspaceSplit | null;
  /** Hidden tabs stay alive and mounted, but are omitted from the tab bar. */
  hidden: SessionRef[];
}

export const EMPTY_WORKSPACE_LAYOUT: WorkspaceLayout = {
  tabOrder: [],
  active: null,
  split: null,
  hidden: [],
};

export function sessionRef(
  session: Pick<AgentSession, "cli" | "cwd" | "goal" | "conversation_id" | "started_at">,
): SessionRef {
  return {
    cli: session.cli,
    cwd: session.cwd,
    goal: session.goal ?? null,
    conversationId: session.conversation_id ?? null,
    startedAt: session.started_at,
  };
}

function sameLocation(a: SessionRef, b: AgentSession): boolean {
  return a.cli === b.cli && a.cwd === b.cwd;
}

function sameGoal(a: SessionRef, b: AgentSession): boolean {
  return sameLocation(a, b) && a.goal === (b.goal ?? null);
}

function sameFullIdentity(a: SessionRef, b: AgentSession): boolean {
  return sameGoal(a, b) && a.startedAt === b.started_at;
}

/**
 * Match persisted refs to live sessions without reusing a live ID twice.
 * Exact conversation IDs win, followed by full identity, then deterministic
 * grouping for shells and agents whose IDs changed during restoration.
 */
export function matchSessionRefs(refs: SessionRef[], sessions: AgentSession[]): Array<number | null> {
  const running = sessions.filter((session) => session.status === "running");
  const unused = new Set(running.map((session) => session.id));
  const result: Array<number | null> = refs.map(() => null);

  const assign = (refIndex: number, session: AgentSession) => {
    if (result[refIndex] !== null || !unused.has(session.id)) return false;
    result[refIndex] = session.id;
    unused.delete(session.id);
    return true;
  };
  const candidates = (predicate: (session: AgentSession) => boolean) =>
    running.filter((session) => unused.has(session.id) && predicate(session));

  // Conversation IDs are the strongest identity for agent sessions.
  refs.forEach((ref, index) => {
    if (!ref.conversationId) return;
    const match = candidates((session) => session.conversation_id === ref.conversationId)[0];
    if (match) assign(index, match);
  });

  // The original timestamp disambiguates repeated shells in one directory.
  refs.forEach((ref, index) => {
    if (result[index] !== null) return;
    const match = candidates((session) => sameFullIdentity(ref, session))[0];
    if (match) assign(index, match);
  });

  // Pair duplicate location/goal groups in stable spawn order. This handles
  // shells, which have no conversation ID, without attaching by numeric ID.
  const groupKey = (ref: SessionRef) => JSON.stringify([ref.cli, ref.cwd, ref.goal]);
  const sessionGroupKey = (session: AgentSession) => JSON.stringify([session.cli, session.cwd, session.goal ?? null]);
  const refGroups = new Map<string, number[]>();
  refs.forEach((ref, index) => {
    if (result[index] !== null) return;
    const key = groupKey(ref);
    refGroups.set(key, [...(refGroups.get(key) ?? []), index]);
  });
  for (const [key, indices] of refGroups) {
    const matches = candidates((session) => sessionGroupKey(session) === key).sort((a, b) => a.started_at - b.started_at);
    indices.forEach((refIndex, groupIndex) => {
      const match = matches[groupIndex];
      if (match) assign(refIndex, match);
    });
  }

  // If there is only one possible session at a location, use it as a fallback.
  refs.forEach((ref, index) => {
    if (result[index] !== null) return;
    const matches = candidates((session) => sameLocation(ref, session));
    if (matches.length === 1) assign(index, matches[0]);
  });

  return result;
}

export function refKey(ref: SessionRef): string {
  return JSON.stringify([ref.cli, ref.cwd, ref.goal, ref.conversationId, ref.startedAt]);
}

function sameRefIdentity(a: SessionRef, b: SessionRef): boolean {
  if (a.cli !== b.cli || a.cwd !== b.cwd || a.goal !== b.goal) return false;
  if (a.conversationId || b.conversationId) return a.conversationId === b.conversationId;
  return true;
}

export interface ResolvedWorkspaceLayout {
  /** All matched tabs, including hidden tabs, in their persisted order. */
  order: number[];
  /** Visible tabs in their persisted order. */
  visibleOrder: number[];
  activeId: number | null;
  splitId: number | null;
  ratio: number;
  focusedPane: "main" | "side";
  hiddenIds: Set<number>;
}

export function resolveWorkspaceLayout(
  layout: WorkspaceLayout,
  sessions: AgentSession[],
): ResolvedWorkspaceLayout {
  const running = sessions.filter((session) => session.status === "running");
  const orderMatches = matchSessionRefs(layout.tabOrder, running);
  const order = orderMatches.filter((id): id is number => id !== null);
  // Active, split, and hidden refs usually point at entries in tabOrder. Reuse
  // that match so duplicate folder sessions cannot be assigned independently.
  const idForRef = (ref: SessionRef): number | null => {
    const index = layout.tabOrder.findIndex((candidate) => refKey(candidate) === refKey(ref));
    return index >= 0 ? orderMatches[index] : matchSessionRefs([ref], running)[0];
  };
  const hiddenIds = new Set(
    layout.hidden.map(idForRef).filter((id): id is number => id !== null),
  );
  const visibleOrder = order.filter((id) => !hiddenIds.has(id));
  const matchedActive = layout.active ? idForRef(layout.active) : null;
  const activeId =
    matchedActive != null && visibleOrder.includes(matchedActive)
      ? matchedActive
      : visibleOrder[0] ?? null;
  const matchedSide = layout.split?.side ? idForRef(layout.split.side) : null;
  const splitId =
    matchedSide != null && matchedSide !== activeId && visibleOrder.includes(matchedSide) ? matchedSide : null;
  return {
    order,
    visibleOrder,
    activeId,
    splitId,
    ratio: clampSplitRatio(layout.split?.ratio ?? 0.5),
    focusedPane: layout.split?.focusedPane ?? "main",
    hiddenIds,
  };
}

/**
 * Merge a live workspace into the last saved layout without losing tabs that
 * have not respawned yet. Current order, visibility, active tab, and split win
 * for matched sessions; unmatched saved refs are retained for the next restore.
 */
export function mergeWorkspaceLayout(
  saved: WorkspaceLayout,
  current: WorkspaceLayout,
  sessions: AgentSession[],
  options: { activeTouched?: boolean; splitTouched?: boolean } = {},
): { layout: WorkspaceLayout; complete: boolean } {
  const running = sessions.filter((session) => session.status === "running");
  const savedMatches = matchSessionRefs(saved.tabOrder, running);
  const currentMatches = matchSessionRefs(current.tabOrder, running);
  const currentOrderIds = currentMatches.filter((id): id is number => id !== null);
  const currentRefById = new Map<number, SessionRef>();
  current.tabOrder.forEach((ref, index) => {
    const id = currentMatches[index];
    if (id != null) currentRefById.set(id, ref);
  });

  const idForSavedRef = (ref: SessionRef): number | null => {
    const index = saved.tabOrder.findIndex((candidate) => refKey(candidate) === refKey(ref));
    return index >= 0 ? savedMatches[index] : matchSessionRefs([ref], running)[0];
  };

  // Keep the user's current order for tabs that are alive. Insert only missing
  // saved tabs, before the next saved tab that is alive, so a partial restore
  // does not reorder or discard the rest of the layout.
  const order = [...current.tabOrder];
  saved.tabOrder.forEach((ref, index) => {
    if (savedMatches[index] != null) return;
    const nextAnchor = savedMatches
      .slice(index + 1)
      .find((id): id is number => id != null && currentOrderIds.includes(id));
    if (nextAnchor == null) {
      order.push(ref);
      return;
    }
    const anchorRef = currentRefById.get(nextAnchor);
    const anchorIndex = anchorRef
      ? order.findIndex((candidate) => refKey(candidate) === refKey(anchorRef))
      : -1;
    if (anchorIndex >= 0) order.splice(anchorIndex, 0, ref);
    else order.push(ref);
  });

  const hidden = [...current.hidden];
  for (const ref of saved.hidden) {
    if (idForSavedRef(ref) != null) continue;
    if (!hidden.some((candidate) => sameRefIdentity(candidate, ref))) hidden.push(ref);
  }

  const currentActiveId = current.active
    ? matchSessionRefs([current.active], running)[0]
    : null;
  const savedActiveId = saved.active ? idForSavedRef(saved.active) : null;
  let active = current.active;
  if (saved.active && savedActiveId == null && !options.activeTouched) {
    const fallbackActiveId = resolveWorkspaceLayout(saved, running).activeId;
    if (currentActiveId == null || currentActiveId === fallbackActiveId) active = saved.active;
  }

  let split = current.split;
  if (!split && saved.split?.side && idForSavedRef(saved.split.side) == null && !options.splitTouched) {
    split = saved.split;
  }

  const extraRefs = [saved.active, saved.split?.side ?? null, ...saved.hidden].filter(
    (ref): ref is SessionRef => ref != null,
  );
  const complete =
    savedMatches.every((id) => id != null) &&
    extraRefs.every((ref) => idForSavedRef(ref) != null);

  return {
    layout: { tabOrder: order, active, split, hidden },
    complete,
  };
}
