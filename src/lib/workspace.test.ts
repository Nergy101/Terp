import { describe, expect, it } from "vitest";
import type { AgentSession } from "@/lib/tauri";
import {
  matchSessionRefs,
  mergeWorkspaceLayout,
  resolveWorkspaceLayout,
  sessionRef,
  type WorkspaceLayout,
} from "@/lib/workspace";

const session = (id: number, over: Partial<AgentSession> = {}): AgentSession => ({
  id,
  cli: "claude",
  cwd: "/code/a",
  pid: id,
  started_at: id,
  status: "running",
  goal: null,
  last_output_at: 0,
  conversation_id: `conversation-${id}`,
  ...over,
});

describe("workspace session refs", () => {
  it("matches a restored agent by conversation instead of its old numeric ID", () => {
    const ref = sessionRef(session(1));
    expect(matchSessionRefs([ref], [session(99, { started_at: 999 })])).toEqual([99]);
  });

  it("pairs duplicate shells in stable spawn order", () => {
    const old = [
      session(1, { cli: "zsh", started_at: 1, conversation_id: null }),
      session(2, { cli: "zsh", started_at: 2, conversation_id: null }),
    ];
    const restored = [
      session(20, { cli: "zsh", started_at: 20, conversation_id: null }),
      session(21, { cli: "zsh", started_at: 21, conversation_id: null }),
    ];
    expect(matchSessionRefs(old.map(sessionRef), restored)).toEqual([20, 21]);
  });

  it("resolves order, visibility, active tab, and split after ID changes", () => {
    const old = [session(1), session(2), session(3)];
    const restored = [session(11), session(12), session(13)];
    const layout: WorkspaceLayout = {
      tabOrder: old.map(sessionRef),
      active: sessionRef(old[0]),
      split: { side: sessionRef(old[2]), ratio: 0.95, focusedPane: "side" },
      hidden: [sessionRef(old[1])],
    };
    const resolved = resolveWorkspaceLayout(layout, restored);
    expect(resolved.order).toEqual([11, 12, 13]);
    expect(resolved.visibleOrder).toEqual([11, 13]);
    expect(resolved.activeId).toBe(11);
    expect(resolved.splitId).toBe(13);
    expect(resolved.ratio).toBe(0.8);
    expect([...resolved.hiddenIds]).toEqual([12]);
  });

  it("retains pending saved tabs without overriding current edits", () => {
    const old = [session(1), session(2), session(3)];
    const restoredA = session(11, { conversation_id: "conversation-1", started_at: 11 });
    const restoredC = session(13, { conversation_id: "conversation-3", started_at: 13 });
    const saved: WorkspaceLayout = {
      tabOrder: old.map(sessionRef),
      active: sessionRef(old[1]),
      split: { side: sessionRef(old[2]), ratio: 0.7, focusedPane: "side" },
      hidden: [sessionRef(old[1])],
    };
    // The user reordered and hid A while B was still respawning.
    const current: WorkspaceLayout = {
      tabOrder: [sessionRef(restoredC), sessionRef(restoredA)],
      active: sessionRef(restoredA),
      split: null,
      hidden: [sessionRef(restoredA)],
    };
    const merged = mergeWorkspaceLayout(saved, current, [restoredA, restoredC], { activeTouched: true });

    expect(merged.complete).toBe(false);
    expect(merged.layout.tabOrder.map((ref) => ref.conversationId)).toEqual([
      "conversation-2",
      "conversation-3",
      "conversation-1",
    ]);
    expect(merged.layout.active?.conversationId).toBe("conversation-1");
    expect(merged.layout.hidden.map((ref) => ref.conversationId)).toEqual([
      "conversation-1",
      "conversation-2",
    ]);
    // C was matched, so the user's unsplit choice is retained.
    expect(merged.layout.split).toBeNull();
  });

  it("uses the current layout once every saved ref has matched", () => {
    const old = [session(1), session(2), session(3)];
    const restored = old.map((item, index) =>
      session(11 + index, { conversation_id: item.conversation_id, started_at: 11 + index }),
    );
    const saved: WorkspaceLayout = {
      tabOrder: old.map(sessionRef),
      active: sessionRef(old[0]),
      split: { side: sessionRef(old[2]), ratio: 0.7, focusedPane: "side" },
      hidden: [sessionRef(old[1])],
    };
    const current: WorkspaceLayout = {
      tabOrder: [sessionRef(restored[2]), sessionRef(restored[0]), sessionRef(restored[1])],
      active: sessionRef(restored[1]),
      split: { side: sessionRef(restored[0]), ratio: 0.6, focusedPane: "main" },
      hidden: [],
    };
    const merged = mergeWorkspaceLayout(saved, current, restored);

    expect(merged.complete).toBe(true);
    expect(merged.layout).toEqual(current);
  });
});
