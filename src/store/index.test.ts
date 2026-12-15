import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_NAV_WIDTH, MIN_NAV_WIDTH, useTerp } from "@/store";

beforeEach(() => {
  vi.useRealTimers();
  useTerp.setState({
    mode: "home",
    selectedProject: null,
    selectedRoot: null,
    focusSessionId: null,
    paletteOpen: false,
    bookmarks: [],
    planSessions: {},
    toasts: [],
    attentionSessionIds: {},
  });
});

describe("selection", () => {
  it("selectProject clears root and collapses nav, switches to focus", () => {
    useTerp.getState().selectRoot("/code");
    useTerp.getState().selectProject({ path: "/code/a" } as never);
    const st = useTerp.getState();
    expect(st.selectedProject?.path).toBe("/code/a");
    expect(st.selectedRoot).toBeNull();
    expect(st.mode).toBe("focus");
  });

  it("selectProject keeps focusSessionId when re-selecting the same project", () => {
    const p = { path: "/code/a" } as never;
    useTerp.getState().selectProject(p);
    useTerp.getState().setFocusSessionId(7);
    useTerp.getState().selectProject(p);
    expect(useTerp.getState().focusSessionId).toBe(7);
    useTerp.getState().selectProject({ path: "/code/b" } as never);
    expect(useTerp.getState().focusSessionId).toBeNull();
  });

  it("selectRoot(null) with a project selected only clears the root", () => {
    useTerp.getState().selectProject({ path: "/code/a" } as never);
    useTerp.getState().selectRoot(null);
    expect(useTerp.getState().selectedRoot).toBeNull();
    expect(useTerp.getState().selectedProject?.path).toBe("/code/a");
  });
});

describe("bookmarks", () => {
  it("toggle adds and removes", () => {
    useTerp.getState().toggleBookmark("/a");
    expect(useTerp.getState().bookmarks).toEqual(["/a"]);
    useTerp.getState().toggleBookmark("/a");
    expect(useTerp.getState().bookmarks).toEqual([]);
  });
});

describe("plan sessions", () => {
  it("keys by cwd and clears with null", () => {
    useTerp.getState().setPlanSession({
      sessionId: 1,
      agent: "claude",
      cwd: "/code/a",
      prompt: "p",
      title: "t",
      startedAt: 0,
    });
    expect(Object.keys(useTerp.getState().planSessions)).toEqual(["/code/a"]);
    useTerp.getState().setPlanSession(null);
    expect(useTerp.getState().planSessions).toEqual({});
  });
});

describe("toasts", () => {
  it("pushToast appends with incrementing ids and caps the list", () => {
    vi.useFakeTimers();
    for (let i = 0; i < 8; i++) useTerp.getState().pushToast(`t${i}`);
    const toasts = useTerp.getState().toasts;
    expect(toasts).toHaveLength(5);
    expect(toasts[0].text).toBe("t3");
    expect(toasts.at(-1)?.text).toBe("t7");
    useTerp.getState().dismissToast(toasts[0].id);
    expect(useTerp.getState().toasts).toHaveLength(4);
    vi.useRealTimers();
  });
});

describe("attention", () => {
  it("setSessionAttention toggles ids", () => {
    useTerp.getState().setSessionAttention(3, true);
    expect(useTerp.getState().attentionSessionIds).toEqual({ 3: true });
    useTerp.getState().setSessionAttention(3, false);
    expect(useTerp.getState().attentionSessionIds).toEqual({});
  });
});

describe("sidebar width", () => {
  it("is clamped to a sane range", () => {
    useTerp.getState().setNavWidth(10);
    expect(useTerp.getState().navWidth).toBe(MIN_NAV_WIDTH);
    useTerp.getState().setNavWidth(5000);
    expect(useTerp.getState().navWidth).toBe(MAX_NAV_WIDTH);
    useTerp.getState().setNavWidth(300.4);
    expect(useTerp.getState().navWidth).toBe(300);
  });
});
