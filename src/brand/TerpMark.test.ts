import { describe, expect, it } from "vitest";
import { snapSize } from "./TerpMark";

describe("snapSize", () => {
  it("keeps whole-number scales of the 16 px grid", () => {
    expect(snapSize(16)).toBe(16);
    expect(snapSize(48)).toBe(48);
  });
  it("snaps odd sizes and never goes below 16", () => {
    expect(snapSize(21)).toBe(16);
    expect(snapSize(26)).toBe(32);
    expect(snapSize(4)).toBe(16);
  });
});
