import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentSession } from "@/lib/tauri";

vi.mock("@/shell/ProjectLogo", () => ({
  ProjectLogo: () => null,
}));

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listSessions: vi.fn(),
    },
  };
});

import { api } from "@/lib/tauri";
import { SessionsSidebar } from "@/shell/SessionsSidebar";
import { useTerp } from "@/store";

function session(id: number, cwd: string): AgentSession {
  return {
    id,
    cli: "claude",
    cwd,
    status: "running",
    is_agent: true,
    goal: null,
    started_at: 1000 + id,
    last_output_at: 2000 + id,
    exit_code: null,
    ended_at: null,
  } as unknown as AgentSession;
}

function renderSidebar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SessionsSidebar />
    </QueryClientProvider>,
  );
}

describe("SessionsSidebar", () => {
  beforeEach(() => {
    vi.mocked(api.listSessions).mockResolvedValue([session(1, "/code/alpha"), session(2, "/code/beta")]);
    useTerp.setState({
      attentionSessionIds: { 1: true },
      watchingSessionIds: {},
      watchedSessionId: null,
      focusSessionId: null,
    });
  });

  it("highlights watchedSessionId in blue even when focusSessionId is null or needs attention", async () => {
    useTerp.setState({ watchedSessionId: 1, focusSessionId: null });
    renderSidebar();

    await waitFor(() => expect(screen.getByText("alpha")).toBeTruthy());
    const alphaItem = screen.getByText("alpha").closest("li")!;
    const betaItem = screen.getByText("beta").closest("li")!;

    expect(alphaItem.getAttribute("aria-current")).toBe("true");
    expect(alphaItem.className).toContain("bg-blue-500/20");
    expect(alphaItem.className).toContain("border-blue-500/80");
    expect(alphaItem.className).not.toContain("border-warn");
    expect(betaItem.getAttribute("aria-current")).toBeNull();
  });

  it("falls back to focusSessionId when watchedSessionId is null", async () => {
    useTerp.setState({ watchedSessionId: null, focusSessionId: 2 });
    renderSidebar();

    await waitFor(() => expect(screen.getByText("beta")).toBeTruthy());
    const alphaItem = screen.getByText("alpha").closest("li")!;
    const betaItem = screen.getByText("beta").closest("li")!;

    expect(betaItem.getAttribute("aria-current")).toBe("true");
    expect(betaItem.className).toContain("bg-blue-500/20");
    expect(alphaItem.getAttribute("aria-current")).toBeNull();
    expect(alphaItem.className).toContain("border-warn/60");
  });
});
