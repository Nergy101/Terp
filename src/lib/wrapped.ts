//! Wrapped: the numbers shown in Settings → Wrapped.
import type { KindCount } from "@/lib/tauri";

/** Total events logged, across every kind. */
export function totalEvents(counts: KindCount[]): number {
  return counts.reduce((sum, c) => sum + c.count, 0);
}

/** How many agent sessions were started. */
export function sessionsStarted(counts: KindCount[]): number {
  return counts.find((c) => c.kind === "session_start")?.count ?? 0;
}

/** "terp-wrapped-2027.json" */
export function exportFileName(year: number): string {
  return `terp-wrapped-${year}.json`;
}
