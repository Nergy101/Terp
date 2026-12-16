//! After a workspace root is added, changed or removed: rescan, then refresh everything derived from the
//! project list so the app reflects it at once.
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/tauri";

const DERIVED_FROM_ROOTS = [
  "config",
  "configText",
  "scan",
  "agentModeChoices",
  "allPrs",
  "allWorktrees",
  "allHistory",
  "boards",
] as const;

export function invalidateRootQueries(qc: QueryClient): void {
  for (const key of DERIVED_FROM_ROOTS) qc.invalidateQueries({ queryKey: [key] });
}

/** Rescan the roots (a failed scan must not hide the change) and refresh the views that depend on them. */
export async function rescanAndRefresh(qc: QueryClient): Promise<void> {
  await api.rescan().catch(() => {});
  invalidateRootQueries(qc);
}
