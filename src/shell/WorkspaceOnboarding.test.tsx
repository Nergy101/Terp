import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type TerpConfig } from "@/lib/tauri";
import { WorkspaceOnboarding } from "@/shell/WorkspaceOnboarding";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@/lib/rootsRefresh", () => ({ rescanAndRefresh: vi.fn(async () => {}) }));
vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getConfig: vi.fn(),
      completeOnboarding: vi.fn(),
    },
  };
});

const freshConfig = {
  roots: {},
  onboarding_completed: false,
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
} as TerpConfig;

function renderOnboarding() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <WorkspaceOnboarding />
    </QueryClientProvider>,
  );
}

describe("WorkspaceOnboarding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getConfig).mockResolvedValue(freshConfig);
    vi.mocked(api.completeOnboarding).mockResolvedValue(undefined);
    vi.mocked(open).mockResolvedValue(null);
  });

  it("shows only for a fresh config and saves the picked folders", async () => {
    vi.mocked(open).mockResolvedValue(["/Users/chris/code", "/Users/chris/repos"]);
    renderOnboarding();

    expect(await screen.findByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose folders…" }));
    expect(await screen.findByText("/Users/chris/code")).toBeTruthy();
    expect(screen.getByText("/Users/chris/repos")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start with selected folders" }));
    await waitFor(() =>
      expect(api.completeOnboarding).toHaveBeenCalledWith([
        "/Users/chris/code",
        "/Users/chris/repos",
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("skips without saving staged folders and leaves an empty workspace", async () => {
    vi.mocked(open).mockResolvedValue(["/Users/chris/code"]);
    renderOnboarding();

    expect(await screen.findByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose folders…" }));
    expect(await screen.findByText("/Users/chris/code")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));

    await waitFor(() => expect(api.completeOnboarding).toHaveBeenCalledWith([]));
    expect(api.completeOnboarding).not.toHaveBeenCalledWith(["/Users/chris/code"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does not show onboarding for an existing config without the flag", async () => {
    vi.mocked(api.getConfig).mockResolvedValue({ ...freshConfig, onboarding_completed: undefined });
    renderOnboarding();

    await waitFor(() => expect(api.getConfig).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
