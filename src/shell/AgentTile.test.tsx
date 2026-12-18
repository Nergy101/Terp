import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AgentTile } from "@/shell/AgentTile";

const agents = ["claude", "vibe", "codex"];

function renderTile(onStart = vi.fn()) {
  render(
    <AgentTile
      agent="claude"
      agents={agents}
      title="Start a session"
      onStart={onStart}
    />,
  );
  return onStart;
}

describe("AgentTile", () => {
  it("starts the configured agent on a normal click", () => {
    const onStart = renderTile();
    fireEvent.click(screen.getByRole("button", { name: "Start a session" }));
    expect(onStart).toHaveBeenCalledWith();
  });

  it("opens a menu on right-click and starts the chosen agent", () => {
    const onStart = renderTile();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Start a session" }), {
      clientX: 100,
      clientY: 120,
    });

    expect(screen.getByRole("menu", { name: "Open project with another agent" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: /Mistral Vibe/ }));

    expect(onStart).toHaveBeenCalledWith("vibe");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("dismisses the menu with Escape or an outside click", () => {
    renderTile();
    const tile = screen.getByRole("button", { name: "Start a session" });
    fireEvent.contextMenu(tile);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.contextMenu(tile);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the menu open while its own list scrolls", () => {
    renderTile();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Start a session" }));
    const menu = screen.getByRole("menu");
    fireEvent.scroll(menu);
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.scroll(window);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("explains when the configured allowlist is empty", () => {
    render(
      <AgentTile agent="claude" agents={[]} title="Start a session" onStart={vi.fn()} />,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "Start a session" }));

    expect(screen.getByText("No agents selected in Settings")).toBeTruthy();
    expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
  });
});
