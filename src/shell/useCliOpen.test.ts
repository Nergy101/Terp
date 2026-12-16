import { describe, expect, it } from "vitest";
import { projectForPath } from "@/shell/useCliOpen";

const projects = [{ path: "/code/app" }, { path: "/code/app/packages/ui" }, { path: "/code/other" }];

describe("projectForPath", () => {
  it("finds the project that contains the path, deepest first", () => {
    expect(projectForPath(projects, "/code/app")?.path).toBe("/code/app");
    expect(projectForPath(projects, "/code/app/src")?.path).toBe("/code/app");
    expect(projectForPath(projects, "/code/app/packages/ui/src")?.path).toBe("/code/app/packages/ui");
  });
  it("does not match a sibling that merely shares a prefix", () => {
    expect(projectForPath(projects, "/code/application")).toBeUndefined();
    expect(projectForPath(projects, "/elsewhere")).toBeUndefined();
  });
});
