import { describe, expect, it } from "vitest";
import type { WorkflowRun, WorkflowStepRun } from "@/lib/tauri";
import {
  firstLiveSessionId,
  isRunActive,
  runProgress,
  stateMeta,
  stepGroups,
  workflowSummary,
} from "./workflows";

function step(partial: Partial<WorkflowStepRun>): WorkflowStepRun {
  return {
    run_id: "r1",
    idx: 0,
    group_idx: 0,
    def_idx: 0,
    role: "implement",
    agent: "claude",
    lane: null,
    session_id: null,
    branch: "wf-x",
    worktree_path: "/x/wt",
    state: "pending",
    detail: null,
    started_at: null,
    ended_at: null,
    ...partial,
  };
}

function run(partial: Partial<WorkflowRun>): WorkflowRun {
  return {
    id: "r1",
    workflow: "review-fix",
    kind: "sequence",
    state: "running",
    project_path: "/x/repo",
    branch: "wf-x",
    worktree_path: "/x/wt",
    goal: "fix it",
    created_at: 1,
    updated_at: 2,
    steps: [],
    ...partial,
  };
}

describe("runProgress", () => {
  it("reports the current sequence step", () => {
    const r = run({
      steps: [
        step({ idx: 0, state: "done" }),
        step({ idx: 1, group_idx: 1, def_idx: 1, role: "review", agent: "codex", state: "running" }),
      ],
    });
    expect(runProgress(r)).toBe("Step 2/2 · review · codex");
  });

  it("reports race lanes", () => {
    const r = run({
      kind: "race",
      steps: [
        step({ idx: 0, role: "race", lane: "claude", state: "done" }),
        step({ idx: 1, role: "race", lane: "codex", agent: "codex", state: "running" }),
      ],
    });
    expect(runProgress(r)).toBe("1/2 lanes finished");
  });

  it("says finished when every step is terminal", () => {
    const r = run({ steps: [step({ state: "done" })] });
    expect(runProgress(r)).toBe("finished");
  });
});

describe("stepGroups", () => {
  it("keeps fan-out steps in one group", () => {
    const r = run({
      steps: [
        step({ idx: 0, group_idx: 0 }),
        step({ idx: 1, group_idx: 1, agent: "codex" }),
        step({ idx: 2, group_idx: 1, agent: "gemini" }),
        step({ idx: 3, group_idx: 2 }),
      ],
    });
    expect(stepGroups(r).map((g) => g.length)).toEqual([1, 2, 1]);
  });
});

describe("workflowSummary", () => {
  it("summarises sequences and races", () => {
    expect(
      workflowSummary({
        name: "x",
        steps: [
          { role: "implement", agent: "claude" },
          { role: "review", fan_out_agents: ["codex", "gemini"] },
        ],
      }),
    ).toBe("implement:claude → review:codex+gemini");
    expect(workflowSummary({ name: "y", kind: "race", agents: ["claude", "vibe"] })).toBe("claude vs vibe");
  });
});

describe("stateMeta / isRunActive / firstLiveSessionId", () => {
  it("maps states", () => {
    expect(stateMeta("running").label).toBe("running");
    expect(stateMeta("paused-gate").label).toBe("waiting for you");
    expect(isRunActive("running")).toBe(true);
    expect(isRunActive("paused-gate")).toBe(true);
    expect(isRunActive("completed")).toBe(false);
  });

  it("finds the first live session", () => {
    const r = run({
      steps: [step({ idx: 0, state: "pending" }), step({ idx: 1, state: "running", session_id: 9 })],
    });
    expect(firstLiveSessionId(r)).toBe(9);
  });
});
