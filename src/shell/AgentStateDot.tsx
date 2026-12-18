//! Status dot for a running session: needs attention (amber, pulsing) · working (green) · idle (grey-blue).
import type { AgentState } from "@/lib/agents";

export type DotState = AgentState | "shell";

const DOT: Record<DotState, { color: string; text: string; label: string; hint: string }> = {
  "needs-attention": {
    color: "bg-warn animate-pulse",
    text: "text-warn",
    label: "Needs attention",
    hint: "Needs attention — the agent stopped and is waiting for you",
  },
  working: {
    color: "bg-ok",
    text: "text-ok",
    label: "Working",
    hint: "Working — the agent is producing output",
  },
  watching: {
    color: "bg-accent",
    text: "text-accent",
    label: "Watching",
    hint: "Watching — a watcher or monitor is running, not active work",
  },
  idle: {
    color: "bg-accent/50",
    text: "text-accent",
    label: "Idle",
    hint: "Idle — the agent is quiet and you've seen its last output",
  },
  shell: { color: "bg-dim", text: "text-faint", label: "Shell", hint: "Plain shell session" },
};

export function AgentStateDot({ state, className = "w-2 h-2" }: { state: DotState; className?: string }) {
  const { color, hint } = DOT[state];
  return <span className={`rounded-full shrink-0 ${className} ${color}`} title={hint} />;
}

/** Coloured text label for a state ("Needs attention", "Working", …) with the same hint as the dot. */
export function AgentStateLabel({ state, label: override }: { state: DotState; label?: string }) {
  const { text, label, hint } = DOT[state];
  return (
    <span className={`text-[12px] font-medium ${text}`} title={hint}>
      {override ?? label}
    </span>
  );
}
