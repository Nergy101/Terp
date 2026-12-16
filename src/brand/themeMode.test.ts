import { describe, expect, it } from "vitest";
import { THEMES } from "@/brand/terpData";
import { isLightTheme } from "@/brand/themeMode";

describe("isLightTheme", () => {
  it("is true for every light theme, not only Paper", () => {
    for (const id of ["light", "delft", "onebit-light", "sunset", "winter"] as const) {
      expect(isLightTheme(id), id).toBe(true);
    }
  });

  it("is false for every dark theme", () => {
    for (const id of ["dark", "handheld", "onebit-dark", "night"] as const) {
      expect(isLightTheme(id), id).toBe(false);
    }
  });

  it("agrees with the theme table", () => {
    for (const t of THEMES) expect(isLightTheme(t.id)).toBe(t.mode === "light");
  });
});
