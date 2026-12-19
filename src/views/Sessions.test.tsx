import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type AgentSession, type ProjectInfo, type TerpConfig } from "@/lib/tauri";
import { killSessionWithConfirmation } from "@/lib/sessionActions";
import { useTerp } from "@/store";
import { Sessions } from "@/views/Sessions";

vi.mock("@/shell/XTermView", () => ({
  XTermView: ({ sessionId, active }: { sessionId: number; active: boolean }) => (
    <div data-testid={`xterm-${sessionId}`} data-active={String(active)} />
  ),
}));

vi.mock("@/lib/agentDetection", () => ({
  useAgentDetection: () => ({ data: [] }),
  openWithAgents: () => [],
}));

vi.mock("@/lib/sessionActions", () => ({
  killSessionWithConfirmation: vi.fn(async (_session: AgentSession, opts?: { onKilled?: () => void }) => {
    opts?.onKilled?.();
  }),
}));

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listSessions: vi.fn(),
      getConfig: vi.fn(),
      sessionHistory: vi.fn(),
      setSavedSessions: vi.fn(async () => {}),
    },
  };
});

const project = {
  name: "terp",
  path: "/work/terp",
  root: "/work",
  branch: "main",
  dirty: false,
  ahead: 0,
  behind: 0,
} as ProjectInfo;

const config = {
  roots: { work: "/work" },
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
  extra_agents: [],
  open_with_agents: null,
} as unknown as TerpConfig;

function session(id: number, goal: string): AgentSession {
  return {
    id,
    cli: "claude",
    cwd: "/work/terp",
    status: "running",
    is_agent: true,
    goal,
    started_at: 1000 + id,
    last_output_at: 2000 + id,
    exit_code: null,
    ended_at: null,
  } as unknown as AgentSession;
}

function renderSessions() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Sessions />
    </QueryClientProvider>,
  );
}

function isActive(id: number): string | null {
  return screen.getByTestId(`xterm-${id}`).getAttribute("data-active");
}

function isUnmounted(id: number): boolean {
  return screen.queryByTestId(`xterm-${id}`) === null;
}

describe("Sessions close, hide, and kill behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage?.clear();
    useTerp.setState({
      projects: [project],
      selectedProject: project,
      selectedRoot: null,
      focusSessionId: 1,
      savedSessions: [],
      workspaceLayouts: {},
      planSessions: {},
      sessionActions: {},
      attentionSessionIds: {},
      watchingSessionIds: {},
      toasts: [],
    });
    vi.mocked(api.getConfig).mockResolvedValue(config);
    vi.mocked(api.sessionHistory).mockResolvedValue([]);
    vi.mocked(api.listSessions).mockResolvedValue([session(1, "alpha"), session(2, "beta")]);
  });

  it("shows the CLI name for an untitled session tab", async () => {
    vi.mocked(api.listSessions).mockResolvedValue([session(1, "")]);
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    expect(screen.getByText("claude", { selector: "span" })).toBeTruthy();
  });

  it("does not render a hide-tab button on session tabs", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    expect(screen.queryByTitle("Hide tab (keep process running)")).toBeNull();
  });

  it("closeActive kills the active session instead of only hiding it", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    await act(async () => {
      useTerp.getState().sessionActions.closeActive?.();
    });

    await waitFor(() => {
      expect(killSessionWithConfirmation).toHaveBeenCalledTimes(1);
      expect(vi.mocked(killSessionWithConfirmation).mock.calls[0][0].id).toBe(1);
      expect(useTerp.getState().focusSessionId).toBeNull();
      expect(isActive(2)).toBe("true");
    });
  });

  it("hideActive hides the active tab and clears focusSessionId", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    act(() => {
      useTerp.getState().sessionActions.hideActive?.();
    });

    await waitFor(() => {
      expect(useTerp.getState().focusSessionId).toBeNull();
      expect(isActive(2)).toBe("true");
    });
    expect(isUnmounted(1)).toBe(true);
  });

  it("unmounts inactive terminals and reattaches a hidden session without killing it", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));
    expect(isUnmounted(2)).toBe(true);

    act(() => {
      useTerp.getState().sessionActions.hideActive?.();
    });
    await waitFor(() => expect(isUnmounted(1)).toBe(true));

    act(() => {
      useTerp.getState().setFocusSessionId(1);
    });
    await waitFor(() => expect(isActive(1)).toBe("true"));
    expect(isUnmounted(2)).toBe(true);
    expect(killSessionWithConfirmation).not.toHaveBeenCalled();
  });

  it("hideActive hides the focused side split pane and keeps the main pane", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    await waitFor(() => {
      expect(isActive(2)).toBe("true");
      expect(isActive(1)).toBe("false");
    });

    act(() => {
      useTerp.getState().sessionActions.hideActive?.();
    });

    await waitFor(() => {
      expect(isActive(1)).toBe("true");
      expect(isUnmounted(2)).toBe(true);
    });
  });

  it("hideActive hides the focused main split pane and promotes the surviving side pane", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    await waitFor(() => expect(isActive(2)).toBe("true"));

    fireEvent.mouseDown(screen.getByTestId("xterm-1").parentElement!);
    await waitFor(() => expect(isActive(1)).toBe("true"));

    act(() => {
      useTerp.getState().sessionActions.hideActive?.();
    });

    await waitFor(() => {
      expect(useTerp.getState().focusSessionId).toBeNull();
      expect(isActive(2)).toBe("true");
      expect(isUnmounted(1)).toBe(true);
    });
  });

  it("killActive confirms and kills the focused split pane", async () => {
    renderSessions();
    await waitFor(() => expect(isActive(1)).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    await waitFor(() => expect(isActive(2)).toBe("true"));

    await act(async () => {
      useTerp.getState().sessionActions.killActive?.();
    });

    expect(killSessionWithConfirmation).toHaveBeenCalledTimes(1);
    expect(vi.mocked(killSessionWithConfirmation).mock.calls[0][0].id).toBe(2);
    await waitFor(() => expect(isActive(1)).toBe("true"));
  });
});
