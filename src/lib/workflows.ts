//! Pure helpers for workflow runs: state labels, progress text, grouping.
//! The engine lives in terp-core (`workflows.rs`); this is display logic only.
import type { WorkflowDef, WorkflowRun, WorkflowStepRun } from "@/lib/tauri";

/** Template variables a step prompt may use (mirrors `TEMPLATE_VARS` in workflows.rs). */
export const TEMPLATE_VARS = [
  "goal",
  "ticket",
  "branch",
  "worktree",
  "context",
  "agent",
  "role",
  "prev_diffstat",
  "prev_commits",
  "prev_screen",
  "prev_screens",
  "prev_summary",
  "verify_output",
] as const;

const TERMINAL_STEP_STATES = new Set(["done", "skipped", "failed", "cancelled", "discarded"]);

export function isStepTerminal(state: string): boolean {
  return TERMINAL_STEP_STATES.has(state);
}

export function isRunActive(state: string): boolean {
  return state === "running" || state === "paused-gate";
}

/** Human label + tailwind dot class for a step/run state. */
export function stateMeta(state: string): { label: string; dot: string } {
  switch (state) {
    case "running":
      return { label: "running", dot: "bg-ok animate-pulse" };
    case "ready":
      return { label: "looks done", dot: "bg-accent" };
    case "paused":
    case "paused-gate":
      return { label: state === "paused" ? "paused" : "waiting for you", dot: "bg-warn" };
    case "pending":
      return { label: "pending", dot: "bg-faint" };
    case "done":
      return { label: "done", dot: "bg-ok" };
    case "skipped":
      return { label: "skipped", dot: "bg-faint" };
    case "failed":
      return { label: "failed", dot: "bg-danger" };
    case "cancelled":
      return { label: "cancelled", dot: "bg-faint" };
    case "discarded":
      return { label: "discarded", dot: "bg-faint" };
    case "completed":
      return { label: "completed", dot: "bg-ok" };
    default:
      return { label: state, dot: "bg-faint" };
  }
}

/** Steps grouped by `group_idx` (fan-out steps share a group), in order. */
export function stepGroups(run: WorkflowRun): WorkflowStepRun[][] {
  const byGroup = new Map<number, WorkflowStepRun[]>();
  for (const s of run.steps) {
    const arr = byGroup.get(s.group_idx) ?? [];
    arr.push(s);
    byGroup.set(s.group_idx, arr);
  }
  return [...byGroup.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

/** "Step 2/3 · review · codex", or all-lanes text for races. */
export function runProgress(run: WorkflowRun): string {
  if (run.kind === "race") {
    const lanes = run.steps.length;
    const finished = run.steps.filter((s) => isStepTerminal(s.state)).length;
    return `${finished}/${lanes} lanes finished`;
  }
  const groups = stepGroups(run);
  const current = groups.findIndex((g) => g.some((s) => !isStepTerminal(s.state)));
  if (current === -1) return "finished";
  const step = groups[current].find((s) => !isStepTerminal(s.state)) ?? groups[current][0];
  const role = step?.role?.trim() ? step.role : "step";
  return `Step ${current + 1}/${groups.length} · ${role} · ${step?.agent ?? ""}`;
}

/** One-line summary of a workflow definition for pickers. */
export function workflowSummary(def: WorkflowDef): string {
  if (def.kind === "race") {
    return (def.agents ?? []).join(" vs ");
  }
  return (def.steps ?? [])
    .map((s) => {
      const agents =
        s.fan_out_agents && s.fan_out_agents.length > 0 ? s.fan_out_agents.join("+") : (s.agent ?? "");
      return `${s.role || "step"}:${agents}`;
    })
    .join(" → ");
}

/** The step session to jump to when a run starts: first running step's session. */
export function firstLiveSessionId(run: WorkflowRun): number | null {
  const live = run.steps.find(
    (s) => (s.state === "running" || s.state === "ready" || s.state === "paused") && s.session_id != null,
  );
  return live?.session_id ?? null;
}
