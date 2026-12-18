//! Rules for showing two sessions side by side in the Sessions view.

export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;

/** Share of the width taken by the main (left) pane. */
export function clampSplitRatio(ratio: number): number {
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

/** The tab to show beside the active one: its right neighbour, else its left; null when it is the only tab. */
export function pickSplitPartner(tabIds: number[], activeId: number | null): number | null {
  const at = activeId == null ? -1 : tabIds.indexOf(activeId);
  if (at === -1) return null;
  return tabIds[at + 1] ?? tabIds[at - 1] ?? null;
}

/** The split session only counts while it is a different, still existing tab. */
export function resolveSplit(
  splitId: number | null,
  activeId: number | null,
  tabIds: number[],
): number | null {
  return splitId != null && splitId !== activeId && tabIds.includes(splitId) ? splitId : null;
}

/** Selecting the tab that sits in the side pane swaps the two panes instead of showing one session twice. */
export function selectInSplit(
  selectedId: number,
  activeId: number | null,
  splitId: number | null,
): { activeId: number; splitId: number | null } {
  if (selectedId === splitId) return { activeId: selectedId, splitId: activeId };
  return { activeId: selectedId, splitId };
}
