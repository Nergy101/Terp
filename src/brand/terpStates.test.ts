import { describe, expect, it } from "vitest";
import { ICON_PALETTES } from "./terpData";
import {
  EXTRA_COLORS,
  STATE_BG,
  STATE_EXTRAS,
  STATE_GRIDS,
  STATE_META,
  STATE_PALETTE,
  type StateId,
} from "./terpStates";

const STATES = Object.keys(STATE_GRIDS) as StateId[];

describe("terp states", () => {
  it.each(STATES)("%s is a 16×16 grid", (state) => {
    const grid = STATE_GRIDS[state];
    expect(grid).toHaveLength(16);
    grid.forEach((row) => expect(row).toHaveLength(16));
  });

  it.each(STATES)("%s only uses characters its palette or the extras can colour", (state) => {
    const known = new Set([
      ".",
      ...Object.keys(ICON_PALETTES[STATE_PALETTE[state]].colors),
      ...Object.keys(EXTRA_COLORS),
    ]);
    const unknown = [...new Set(STATE_GRIDS[state].join(""))].filter((ch) => !known.has(ch));
    expect(unknown).toEqual([]);
  });

  it("describes every state", () => {
    for (const state of STATES) {
      expect(STATE_META[state].title).not.toBe("");
      expect(STATE_BG).toHaveProperty(state);
      expect(STATE_EXTRAS).toHaveProperty(state);
    }
  });
});
