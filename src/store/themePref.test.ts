import { describe, expect, it, vi } from "vitest";
import { resolveTheme, systemTheme, pickForMode } from "@/store";
import { THEMES } from "@/brand/terpData";

describe("system theme preference", () => {
  it("resolves a concrete theme unchanged", () => {
    expect(resolveTheme("delft")).toBe("delft");
    expect(resolveTheme("dark")).toBe("dark");
  });

  it("maps the OS dark setting to the Graphite theme and light to Paper", () => {
    const mq = vi.fn();
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q.includes("dark") }) });
    expect(systemTheme()).toBe("dark");
    expect(resolveTheme("system")).toBe("dark");
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(systemTheme()).toBe("light");
    expect(resolveTheme("system")).toBe("light");
    vi.unstubAllGlobals();
    expect(mq).not.toHaveBeenCalled();
  });

  it("resolves 'system' through the per-mode picks", () => {
    const picks = { light: "winter" as const, dark: "night" as const };
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(resolveTheme("system", picks)).toBe("winter");
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q.includes("dark") }) });
    expect(resolveTheme("system", picks)).toBe("night");
    // A concrete preference ignores the picks.
    expect(resolveTheme("delft", picks)).toBe("delft");
    vi.unstubAllGlobals();
  });
});

describe("pickForMode", () => {
  it("accepts a theme only for its own mode, so no theme can be picked for both sides", () => {
    for (const t of THEMES) {
      expect(pickForMode(t.mode, t.id)).toBe(t.id);
      expect(pickForMode(t.mode === "light" ? "dark" : "light", t.id)).toBeNull();
    }
  });
  it("rejects unknown ids", () => {
    expect(pickForMode("light", "nope" as never)).toBeNull();
  });
});
