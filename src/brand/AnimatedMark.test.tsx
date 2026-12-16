import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnimatedMark } from "@/brand/AnimatedMark";
import { GRIDS } from "@/brand/terpData";

const grid = GRIDS.calm;
const lowestWaterRow = grid.map((row) => /^[bB]+$/.test(row)).lastIndexOf(true);
const cell = 100 / grid.length;

describe("AnimatedMark tide", () => {
  it("keeps a fixed copy of the lowest water row under the moving water", () => {
    const html = renderToStaticMarkup(<AnimatedMark grid={grid} size={64} />);
    const y = lowestWaterRow * cell;
    const rows = [...html.matchAll(new RegExp(`<rect[^>]*y="${y}"[^>]*>`, "g"))];
    expect(lowestWaterRow).toBeGreaterThan(0);
    expect(rows.length).toBeGreaterThanOrEqual(grid[0].length * 2); // the water's own row plus the fixed copy
  });

  it("adds no seabed when not animating", () => {
    const still = renderToStaticMarkup(<AnimatedMark grid={grid} size={64} animate={false} />);
    const moving = renderToStaticMarkup(<AnimatedMark grid={grid} size={64} />);
    expect(moving.length).toBeGreaterThan(still.length);
  });
});
