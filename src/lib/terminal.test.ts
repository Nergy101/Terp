import { describe, expect, it } from "vitest";
import {
  DEFAULT_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  clampTerminalFontSize,
  nextTerminalFontSize,
} from "@/lib/terminal";

describe("terminal font sizing", () => {
  it("clamps invalid and out-of-range sizes", () => {
    expect(clampTerminalFontSize(Number.NaN)).toBe(DEFAULT_TERMINAL_FONT_SIZE);
    expect(clampTerminalFontSize(1)).toBe(MIN_TERMINAL_FONT_SIZE);
    expect(clampTerminalFontSize(100)).toBe(MAX_TERMINAL_FONT_SIZE);
  });

  it("zooms by one step and resets to the default", () => {
    expect(nextTerminalFontSize(12, 1)).toBe(13);
    expect(nextTerminalFontSize(12, -1)).toBe(11);
    expect(nextTerminalFontSize(12, 0)).toBe(DEFAULT_TERMINAL_FONT_SIZE);
  });
});
