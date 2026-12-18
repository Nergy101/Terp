import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const boards = [
  {
    path: "/tmp/b1",
    name: "Board One",
    cards: [
      {
        id: "1",
        column: "todo",
        title: "Fix login bug",
        actor: "chris",
        labels: ["bug"],
        parent: null,
        links: [],
      },
      {
        id: "2",
        column: "in_progress",
        title: "Refactor auth",
        actor: null,
        labels: [],
        parent: null,
        links: [],
      },
      { id: "3", column: "done", title: "Add tests", actor: null, labels: ["qa"], parent: null, links: [] },
    ],
  },
];

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listBoards: vi.fn(async () => boards),
      getConfig: vi.fn(async () => ({ integrations: { swrm: true } })),
    },
  };
});

import { Board } from "@/views/Board";

function renderBoard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Board />
    </QueryClientProvider>,
  );
}

describe("Board view", () => {
  it("renders columns and cards from the board", async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText("Fix login bug")).toBeTruthy());
    expect(screen.getByText("Refactor auth")).toBeTruthy();
    expect(screen.getByText("Add tests")).toBeTruthy();
    expect(screen.getByText("Todo")).toBeTruthy();
    expect(screen.getByText("In Progress")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.getByText("3 cards")).toBeTruthy();
  });

  it("filters cards by title with the debounced filter input", async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText("Fix login bug")).toBeTruthy());
    const input = screen.getByPlaceholderText("filter cards…");
    await userEvent.type(input, "login");
    await waitFor(() => expect(screen.getByText("Fix login bug")).toBeTruthy());
    await waitFor(() => expect(screen.queryByText("Refactor auth")).toBeNull());
    expect(screen.queryByText("Add tests")).toBeNull();
  });
});
