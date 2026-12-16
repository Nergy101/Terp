import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useTerp } from "@/store";
import { NoSessionsBanner } from "./NoSessionsBanner";

describe("NoSessionsBanner", () => {
  beforeEach(() => useTerp.setState({ theme: "dark" }));

  it("says that no sessions are running", () => {
    render(<NoSessionsBanner />);
    expect(screen.getByAltText("No sessions running")).toBeTruthy();
  });

  it("uses a different banner for a light theme than for a dark one", () => {
    const { rerender } = render(<NoSessionsBanner />);
    const dark = screen.getByAltText("No sessions running").getAttribute("src");
    useTerp.setState({ theme: "delft" });
    rerender(<NoSessionsBanner />);
    expect(screen.getByAltText("No sessions running").getAttribute("src")).not.toBe(dark);
  });
});
