import { describe, expect, it } from "vitest";
import { currentView, usageEvents, type UsageSnapshot } from "./usageTracking";

const base: UsageSnapshot = {
  view: "home",
  theme: "graphite" as UsageSnapshot["theme"],
  paletteOpen: false,
  cheatsheetOpen: false,
};

describe("usageEvents", () => {
  it("logs nothing when nothing changed", () => {
    expect(usageEvents(base, { ...base })).toEqual([]);
  });

  it("logs a visit to the new view", () => {
    expect(usageEvents(base, { ...base, view: "diff" })).toEqual([
      { kind: "view_visit", meta: { view: "diff" } },
    ]);
  });

  it("logs a theme change", () => {
    const theme = "other" as UsageSnapshot["theme"];
    expect(usageEvents(base, { ...base, theme })).toEqual([{ kind: "theme_change", meta: { theme } }]);
  });

  it("logs opening the palette and cheatsheet, but not closing them", () => {
    expect(usageEvents(base, { ...base, paletteOpen: true })).toEqual([{ kind: "palette_opened" }]);
    expect(usageEvents({ ...base, paletteOpen: true }, base)).toEqual([]);
    expect(usageEvents(base, { ...base, cheatsheetOpen: true })).toEqual([{ kind: "cheatsheet_opened" }]);
  });
});

describe("currentView", () => {
  it("is home in home mode and the focus tab otherwise", () => {
    expect(currentView({ mode: "home", focusTab: "diff" })).toBe("home");
    expect(currentView({ mode: "focus", focusTab: "diff" })).toBe("diff");
  });
});
