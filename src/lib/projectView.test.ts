import { describe, expect, it } from "vitest";
import {
  sortBookmarked,
  arrangeProjects,
  DEFAULT_PROJECT_VIEW,
  isFiltering,
  matchesView,
} from "@/lib/projectView";

const p = (name: string, extra: Partial<Parameters<typeof matchesView>[0]> = {}) => ({
  name,
  branch: "main",
  stack: null,
  stacks: [],
  dirty: false,
  behind: 0,
  last_change_ts: null,
  last_commit_ts: null,
  ...extra,
});

describe("project view", () => {
  it("matches words against name, branch and every stack", () => {
    const harbor = p("harbor", { branch: "feat/icons", stacks: ["Tauri", "React"] });
    expect(matchesView(harbor, { ...DEFAULT_PROJECT_VIEW, query: "tauri react" })).toBe(true);
    expect(matchesView(harbor, { ...DEFAULT_PROJECT_VIEW, query: "ICONS" })).toBe(true);
    expect(matchesView(harbor, { ...DEFAULT_PROJECT_VIEW, query: "angular" })).toBe(false);
  });

  it("filters dirty and behind projects", () => {
    const list = [p("clean"), p("dirty", { dirty: true }), p("behind", { behind: 2 })];
    const names = (v: object) =>
      arrangeProjects(list, { ...DEFAULT_PROJECT_VIEW, sort: "name", ...v }).map((x) => x.name);
    expect(names({ dirtyOnly: true })).toEqual(["dirty"]);
    expect(names({ behindOnly: true })).toEqual(["behind"]);
    expect(names({})).toEqual(["behind", "clean", "dirty"]);
  });

  it("sorts by recent change by default", () => {
    const list = [p("old", { last_change_ts: 1 }), p("new", { last_change_ts: 9 })];
    expect(arrangeProjects(list, DEFAULT_PROJECT_VIEW).map((x) => x.name)).toEqual(["new", "old"]);
  });

  it("knows when a filter is active (sorting alone is not filtering)", () => {
    expect(isFiltering(DEFAULT_PROJECT_VIEW)).toBe(false);
    expect(isFiltering({ ...DEFAULT_PROJECT_VIEW, sort: "name" })).toBe(false);
    expect(isFiltering({ ...DEFAULT_PROJECT_VIEW, query: " x " })).toBe(true);
    expect(isFiltering({ ...DEFAULT_PROJECT_VIEW, dirtyOnly: true })).toBe(true);
  });

  it("hides linked worktrees until asked for", () => {
    const list = [p("api"), p("api-feature", { is_worktree: true })];
    const names = (v: object) =>
      arrangeProjects(list, { ...DEFAULT_PROJECT_VIEW, sort: "name", ...v }).map((x) => x.name);
    expect(names({})).toEqual(["api"]);
    expect(names({ showWorktrees: true })).toEqual(["api", "api-feature"]);
  });

  it("does not count the worktree checkbox as an active filter", () => {
    expect(isFiltering({ ...DEFAULT_PROJECT_VIEW, showWorktrees: true })).toBe(false);
  });
});

describe("sortBookmarked", () => {
  const cfg = {
    roots: {
      "~/repos": { tracker: null, agent: "vibe", team: null, args: null },
      "~/code": { tracker: null, agent: "claude", team: null, args: null },
    },
    projects: { "/h/code/zed": { tracker: null, agent: "aider", args: null } },
  } as unknown as Parameters<typeof sortBookmarked>[1];
  const b = (name: string, root: string) => ({ name, path: `${root}/${name}`, root });

  it("orders by folder as listed in Settings, then agent, then project name", () => {
    const list = [b("beta", "/h/code"), b("zed", "/h/code"), b("alpha", "/h/code"), b("omega", "/h/repos")];
    expect(sortBookmarked(list, cfg).map((x) => x.name)).toEqual(["omega", "zed", "alpha", "beta"]);
  });
});
