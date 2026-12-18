import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ProjectInfo } from "@/lib/tauri";

vi.mock("@/lib/virtual", () => ({
  useVirtualList: (items: unknown[]) => ({
    ref: { current: null },
    rows: items.map((item, index) => ({ item, index, top: index * 40, height: 40 })),
    total: items.length * 40,
  }),
}));

vi.mock("@/shell/ProjectLogo", () => ({
  ProjectLogo: () => null,
}));

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getConfig: vi.fn(async () => ({ roots: {} })),
      listSessions: vi.fn(async () => []),
    },
  };
});

import { Navigator } from "@/shell/Navigator";
import { useTerp } from "@/store";

const project = {
  path: "/code/api",
  root: "/code",
  name: "api",
} as ProjectInfo;

function renderNavigator() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Navigator />
    </QueryClientProvider>,
  );
}

describe("Navigator folders", () => {
  beforeEach(() => {
    useTerp.setState({ projects: [project], selectedProject: null, selectedRoot: null });
  });

  it("starts roots collapsed and expands them on demand", () => {
    renderNavigator();
    expect(screen.queryByText("api")).toBeNull();
    expect(screen.getByTitle("Expand folder")).toBeTruthy();

    fireEvent.click(screen.getByTitle("Expand folder"));
    expect(screen.getByText("api")).toBeTruthy();
    expect(screen.getByTitle("Collapse folder")).toBeTruthy();
  });
});
