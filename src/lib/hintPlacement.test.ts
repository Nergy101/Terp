import { describe, expect, it } from "vitest";
import { placeTooltip } from "@/lib/hintPlacement";

const viewport = { width: 1000, height: 700 };
const box = (left: number, top: number, w = 30, h = 30) => ({ left, top, right: left + w, bottom: top + h });

describe("placeTooltip", () => {
  it("goes above the target when it fits", () => {
    expect(placeTooltip(box(500, 300), { width: 200, height: 40 }, viewport).top).toBe(300 - 8 - 40);
  });

  it("flips below when a tall tooltip would be cut off at the top", () => {
    // 150px tall tooltip, target 60px from the top: the old fixed threshold put it above and clipped it.
    const placed = placeTooltip(box(500, 60), { width: 200, height: 150 }, viewport);
    expect(placed.top).toBe(60 + 30 + 8);
  });

  it("stays inside the window sideways", () => {
    expect(placeTooltip(box(2, 300), { width: 200, height: 40 }, viewport).left).toBe(6);
    expect(placeTooltip(box(990, 300), { width: 200, height: 40 }, viewport).left).toBe(1000 - 200 - 6);
  });

  it("is clamped on screen when neither side has room", () => {
    const placed = placeTooltip(
      box(500, 100, 30, 500),
      { width: 200, height: 400 },
      { width: 1000, height: 700 },
    );
    expect(placed.top).toBeGreaterThanOrEqual(6);
    expect(placed.top + 400).toBeLessThanOrEqual(700 - 6);
  });
});
