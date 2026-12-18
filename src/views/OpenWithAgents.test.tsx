import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type AgentModesInfo, type TerpConfig } from "@/lib/tauri";
import { OpenWithAgentsSection } from "@/views/OpenWithAgents";
import { useTerp } from "@/store";

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getConfig: vi.fn(),
      agentModeChoices: vi.fn(),
      detectAgents: vi.fn(),
      setOpenWithAgents: vi.fn(),
    },
  };
});

vi.mock("@/shell/AgentLogo", () => ({ AgentLogo: () => null }));

const config = {
  roots: {},
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
  extra_agents: [],
  open_with_agents: null,
} as TerpConfig;

const modes: AgentModesInfo[] = [
  { agent: "claude", choices: [], custom: [] },
  { agent: "vibe", choices: [], custom: [] },
  { agent: "codex", choices: [], custom: [] },
];

function renderSection() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <OpenWithAgentsSection />
    </QueryClientProvider>,
  );
}

describe("OpenWithAgentsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getConfig).mockResolvedValue(config);
    vi.mocked(api.agentModeChoices).mockResolvedValue(modes);
    vi.mocked(api.detectAgents).mockResolvedValue([{ id: "vibe", executable: "/bin/vibe" }]);
    vi.mocked(api.setOpenWithAgents).mockResolvedValue(undefined);
    useTerp.setState({ pushToast: vi.fn() });
  });

  it("saves the selected agents when a checkbox changes", async () => {
    renderSection();
    const claude = await screen.findByRole("checkbox", { name: /Claude Code/ });
    await waitFor(() => expect((claude as HTMLInputElement).disabled).toBe(false));

    fireEvent.click(claude);
    await waitFor(() =>
      expect(api.setOpenWithAgents).toHaveBeenCalledWith(["claude", "vibe"]),
    );
  });

  it("can restore automatic mode from an explicitly empty list", async () => {
    vi.mocked(api.getConfig).mockResolvedValue({ ...config, open_with_agents: [] });
    renderSection();

    const reset = await screen.findByRole("button", { name: "Use automatic" });
    await waitFor(() => expect((reset as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(reset);

    await waitFor(() => expect(api.setOpenWithAgents).toHaveBeenCalledWith(null));
  });
});
