import { describe, expect, it, vi } from "vitest";
import { resolveTheme, systemTheme } from "@/store";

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
});
