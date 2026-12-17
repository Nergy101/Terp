import { describe, expect, it } from "vitest";
import { logoChoiceFor, owningProjectPath, resolveLogoDataUrl } from "@/lib/projectLogos";
import type { IconCandidate, TerpConfig } from "@/lib/tauri";

const cand = (path: string, rel: string): IconCandidate => ({
  path,
  rel,
  bytes: 100,
  score: 1,
  data_url: `data:image/png;base64,${rel}`,
});

describe("owningProjectPath", () => {
  const paths = ["/code/api", "/code/api/sub", "/code/web"];
  it("picks the longest matching project prefix", () => {
    expect(owningProjectPath("/code/api/src/x", paths)).toBe("/code/api");
    expect(owningProjectPath("/code/api/sub/deep", paths)).toBe("/code/api/sub");
    expect(owningProjectPath("/code/web", paths)).toBe("/code/web");
  });
  it("does not match partial folder names", () => {
    expect(owningProjectPath("/code/api-docs", paths)).toBeNull();
    expect(owningProjectPath("/elsewhere", paths)).toBeNull();
    expect(owningProjectPath(null, paths)).toBeNull();
  });
});

describe("logoChoiceFor", () => {
  const cfg = {
    projects: { "/code/api": { tracker: null, agent: null, args: null, logo: "" } },
  } as unknown as TerpConfig;
  it("reads the override, treating missing as auto", () => {
    expect(logoChoiceFor(cfg, "/code/api")).toBe(""); // explicit "none"
    expect(logoChoiceFor(cfg, "/code/web")).toBeNull(); // no override → auto
    expect(logoChoiceFor(undefined, "/code/web")).toBeNull();
    expect(logoChoiceFor(cfg, null)).toBeNull();
  });
});

describe("resolveLogoDataUrl", () => {
  const list = [cand("/p/favicon.ico", "FAV"), cand("/p/logo.ico", "LOGO")];
  it("auto-picks the first (best) candidate without an override", () => {
    expect(resolveLogoDataUrl(null, list)).toBe("data:image/png;base64,FAV");
    expect(resolveLogoDataUrl(undefined, list)).toBe("data:image/png;base64,FAV");
  });
  it("returns null for the explicit none choice", () => {
    expect(resolveLogoDataUrl("", list)).toBeNull();
  });
  it("picks the chosen path, falling back to the best when it is gone", () => {
    expect(resolveLogoDataUrl("/p/logo.ico", list)).toBe("data:image/png;base64,LOGO");
    expect(resolveLogoDataUrl("/p/deleted.ico", list)).toBe("data:image/png;base64,FAV");
  });
  it("returns null with no candidates", () => {
    expect(resolveLogoDataUrl(null, [])).toBeNull();
    expect(resolveLogoDataUrl(null, undefined)).toBeNull();
  });
});
