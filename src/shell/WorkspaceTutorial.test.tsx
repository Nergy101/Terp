import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, type TerpConfig } from "@/lib/tauri";
import { TUTORIAL_STEPS, WorkspaceTutorial } from "@/shell/WorkspaceTutorial";
import { useTerp } from "@/store";

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getConfig: vi.fn(),
      completeTutorial: vi.fn(),
    },
  };
});

const config = {
  roots: {},
  onboarding_completed: true,
  tutorial_completed: false,
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
} as TerpConfig;

function renderTutorial() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <div>
        {TUTORIAL_STEPS.map((step) => (
          <div key={step.target} data-tutorial={step.target} />
        ))}
        <WorkspaceTutorial />
      </div>
    </QueryClientProvider>,
  );
}

describe("WorkspaceTutorial", () => {
  beforeAll(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          top: 100,
          left: 100,
          width: 300,
          height: 200,
          right: 400,
          bottom: 300,
          x: 100,
          y: 100,
          toJSON: () => ({}),
        }) as DOMRect,
    );
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getConfig).mockResolvedValue(config);
    vi.mocked(api.completeTutorial).mockResolvedValue(undefined);
    useTerp.setState({ mode: "home" });
  });

  it("navigates the cards and persists completion on Finish", async () => {
    renderTutorial();

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Overview" })).toBeTruthy();
    expect(document.querySelector("[aria-hidden='true'].border-accent")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Sessions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeTruthy();

    for (let index = 1; index < TUTORIAL_STEPS.length; index += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    }
    expect(screen.getByRole("heading", { name: "Needs attention" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));

    await waitFor(() => expect(api.completeTutorial).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("can skip the tour and still persists completion", async () => {
    renderTutorial();

    expect(await screen.findByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Skip tutorial" }));
    await waitFor(() => expect(api.completeTutorial).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does not show the tour for configs that predate it", async () => {
    vi.mocked(api.getConfig).mockResolvedValue({ ...config, tutorial_completed: undefined });
    renderTutorial();

    await waitFor(() => expect(api.getConfig).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
