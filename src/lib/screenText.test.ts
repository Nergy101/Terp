import { describe, expect, it } from "vitest";
import { renderScreenLines } from "@/lib/screenText";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("renderScreenLines", () => {
  it("keeps the spacing that cursor moves create", async () => {
    // Full-screen agents move the cursor instead of printing spaces.
    const lines = await renderScreenLines([bytes("brings\x1b[1Cin\x1b[1Cthe\x1b[1C2\x1b[1Ccommits")]);
    expect(lines).toEqual(["brings in the 2 commits"]);
  });

  it("shows only the final state of a redrawn line", async () => {
    const lines = await renderScreenLines([
      bytes("Thinking…\r\x1b[2KDo you want to proceed?\r\n1. Yes\r\n2. No"),
    ]);
    expect(lines).toEqual(["Do you want to proceed?", "1. Yes", "2. No"]);
  });

  it("handles sequences split across chunks and colours", async () => {
    const lines = await renderScreenLines([bytes("\x1b[1;3"), bytes("2mgreen\x1b[0m done")]);
    expect(lines).toEqual(["green done"]);
  });

  it("is empty for no output", async () => {
    expect(await renderScreenLines([])).toEqual([]);
  });
});
