import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { THEME_SWATCH } from "./swatches";

/** The swatches are a hand-kept mirror of themes.css; this fails when they drift apart. */
describe("THEME_SWATCH", () => {
  const css = readFileSync(new URL("./themes.css", import.meta.url), "utf8");
  const token = (block: string, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(block)?.[1].trim();

  for (const [theme, swatch] of Object.entries(THEME_SWATCH)) {
    it(`matches themes.css for ${theme}`, () => {
      const block = new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
      expect({ bg: token(block, "bg"), panel: token(block, "panel"), accent: token(block, "accent") }).toEqual(swatch);
    });
  }
});
