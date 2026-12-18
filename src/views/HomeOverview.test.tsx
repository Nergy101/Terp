import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type HistoryEntry, type TerpConfig } from "@/lib/tauri";
import { HomeOverview } from "@/views/HomeOverview";
import { useTerp } from "@/store";

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getConfig: vi.fn(),
      listSessions: vi.fn(),
      allHistory: vi.fn(),
      importAgentSessions: vi.fn(),
      clearHistory: vi.fn(),
      resumeSession: vi.fn(),
    },
  };
});

vi.mock("@/shell/ProjectLogo", () => ({ ProjectLogo: () => null }));
vi.mock("@/shell/AgentLogo", () => ({ AgentLogo: () => null }));
vi.mock("@/shell/EmptyState", () => ({
  EmptyState: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const config = {
  roots: {},
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
} as TerpConfig;

const importedEntry: HistoryEntry = {
  cli: "vibe",
  is_agent: true,
  cwd: "/repo/old",
  goal: "Old Vibe task",
  started_at: 1_700_000_000,
  model: null,
  external_id: "vibe-old",
  imported_from: "vibe",
};

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <HomeOverview projects={[]} />
    </QueryClientProvider>,
  );
}

describe("Home recent activity imports", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getConfig).mockResolvedValue(config);
    vi.mocked(api.listSessions).mockResolvedValue([]);
    vi.mocked(api.allHistory).mockResolvedValue([]);
    vi.mocked(api.importAgentSessions).mockResolvedValue({ found: 0, imported: 0, duplicates: 0 });
    vi.mocked(api.clearHistory).mockResolvedValue(undefined);
    vi.mocked(api.resumeSession).mockResolvedValue(1);
    useTerp.setState({ pushToast: vi.fn() });
  });

  it("shows imported sessions as display-only and invokes the import command", async () => {
    vi.mocked(api.allHistory).mockResolvedValue([importedEntry]);
    vi.mocked(api.importAgentSessions).mockResolvedValue({ found: 1, imported: 1, duplicates: 0 });
    renderHome();

    expect(await screen.findByText(/Old Vibe task/)).toBeTruthy();
    expect(screen.getByText("imported")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reopen/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Import old" }));
    await waitFor(() => expect(api.importAgentSessions).toHaveBeenCalled());
    await waitFor(() =>
      expect(useTerp.getState().pushToast).toHaveBeenCalledWith(
        "Imported 1 old session.",
        "ok",
      ),
    );
  });

  it("keeps reopen available for ordinary Terp history", async () => {
    vi.mocked(api.allHistory).mockResolvedValue([{ ...importedEntry, imported_from: null, external_id: null }]);
    renderHome();

    expect(await screen.findByRole("button", { name: /Reopen/ })).toBeTruthy();
    expect(screen.queryByText("imported")).toBeNull();
  });

  it("offers import when there is no history yet", async () => {
    renderHome();

    expect(await screen.findByRole("button", { name: "Import old" })).toBeTruthy();
    expect(await screen.findByText(/No agent sessions yet/)).toBeTruthy();
  });
});
