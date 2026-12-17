//! Sessions card header summary: agents per state (only non-zero ones) plus the total session count.
import { AgentStateDot, AgentStateLabel, type DotState } from "@/shell/AgentStateDot";
import { formatDuration, summarizeWaiting, waitingFor } from "@/lib/sessionStats";
import { sessionDotState } from "@/lib/agents";
import type { AgentSession } from "@/lib/tauri";

export function SessionCounts({
  sessions,
  attention,
  watching = {},
}: {
  sessions: AgentSession[];
  attention: Record<number, true>;
  watching?: Record<number, true>;
}) {
  const now = Date.now();
  const running = sessions.filter((s) => s.status === "running");
  const perState = new Map<DotState, number>();
  const waits: (number | null)[] = [];
  for (const s of running) {
    const state = sessionDotState(s, now, Boolean(attention[s.id]), watching);
    perState.set(state, (perState.get(state) ?? 0) + 1);
    waits.push(waitingFor(s, state, now));
  }
  const waiting = summarizeWaiting(waits);
  const agentStates: DotState[] = ["needs-attention", "working", "watching", "idle"];
  return (
    <span className="flex items-center gap-3 text-[12.5px] text-dim">
      {agentStates.map((state) =>
        perState.get(state) ? (
          <span key={state} className="inline-flex items-center gap-1.5">
            <AgentStateDot state={state} className="w-2 h-2" />
            {perState.get(state)} <AgentStateLabel state={state} />
          </span>
        ) : null,
      )}
      {waiting.count > 0 && (
        <span className="text-warn" title="Longest an agent has been waiting for you">
          longest wait {formatDuration(waiting.longestMs)}
        </span>
      )}
      <span>
        {running.length} session{running.length === 1 ? "" : "s"}
      </span>
    </span>
  );
}
