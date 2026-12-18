//! Remembered sessions: which sessions to bring back after a restart.
import type { AgentSession, SavedSession } from "@/lib/tauri";
import { isAgentCli } from "@/lib/agents";

function toSaved(s: AgentSession): SavedSession {
  return {
    id: s.id,
    cli: s.cli,
    is_agent: s.is_agent ?? isAgentCli(s.cli),
    cwd: s.cwd,
    goal: s.goal,
    started_at: s.started_at,
    conversation_id: s.conversation_id ?? null,
    model: s.model ?? null,
  };
}

function isSame(a: SavedSession, b: SavedSession): boolean {
  return (
    a.id === b.id &&
    a.cli === b.cli &&
    (a.is_agent ?? null) === (b.is_agent ?? null) &&
    a.cwd === b.cwd &&
    a.goal === b.goal &&
    a.conversation_id === b.conversation_id &&
    (a.model ?? null) === (b.model ?? null)
  );
}

/**
 * The remembered list mirrors what is running: a stopped or closed session (killed
 * sessions vanish from the live list) must not come back on the next start.
 * Returns null when the remembered list is already up to date.
 */
export function syncSavedWithLive(saved: SavedSession[], live: AgentSession[]): SavedSession[] | null {
  const next = live.filter((s) => s.status === "running").map(toSaved);
  const unchanged = next.length === saved.length && next.every((n) => saved.some((s) => isSame(s, n)));
  return unchanged ? null : next;
}
