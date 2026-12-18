//! How long sessions have been running, and how long agents have been waiting on you.
import type { AgentSession } from "@/lib/tauri";
import type { DotState } from "@/shell/AgentStateDot";

/** "45s", "12m", "2h 14m", "3d 4h" — two units at most. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/** Time since the session started (its `started_at` is unix seconds). */
export function runningFor(session: Pick<AgentSession, "started_at">, nowMs: number): number {
  return Math.max(0, nowMs - session.started_at * 1000);
}

/** How long an agent has been silent while needing you; null for any other state. */
export function waitingFor(
  session: Pick<AgentSession, "last_output_at">,
  state: DotState,
  nowMs: number,
): number | null {
  return state === "needs-attention" ? Math.max(0, nowMs - session.last_output_at) : null;
}

export interface WaitingSummary {
  count: number;
  longestMs: number;
}

export function summarizeWaiting(waits: (number | null)[]): WaitingSummary {
  const active = waits.filter((w): w is number => w !== null);
  return { count: active.length, longestMs: Math.max(0, ...active) };
}
