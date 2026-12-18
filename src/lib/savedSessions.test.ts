import { describe, expect, it } from "vitest";
import { syncSavedWithLive } from "@/lib/savedSessions";
import type { AgentSession } from "@/lib/tauri";

const live = (over: Partial<AgentSession> = {}): AgentSession => ({
  id: 1,
  cli: "claude",
  cwd: "/p",
  pid: 1,
  started_at: 1,
  status: "running",
  goal: null,
  last_output_at: 0,
  conversation_id: "conv-1",
  ...over,
});

describe("syncSavedWithLive", () => {
  it("remembers the pinned conversation and explicit model of each running session", () => {
    const saved = syncSavedWithLive([], [live({ model: "sonnet-4-5" })])!;
    expect(saved[0].conversation_id).toBe("conv-1");
    expect(saved[0].model).toBe("sonnet-4-5");
  });
  it("preserves custom agent metadata", () => {
    const saved = syncSavedWithLive([], [live({ cli: "my-agent", is_agent: true })])!;
    expect(saved[0].is_agent).toBe(true);
  });
  it("reports no change when the remembered list is already current", () => {
    const saved = syncSavedWithLive([], [live()])!;
    expect(syncSavedWithLive(saved, [live()])).toBeNull();
  });
  it("forgets sessions that stopped", () => {
    const saved = syncSavedWithLive([], [live()])!;
    expect(syncSavedWithLive(saved, [live({ status: "exited" })])).toEqual([]);
  });
});
