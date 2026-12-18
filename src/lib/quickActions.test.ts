import { describe, expect, it } from "vitest";
import type { ProjectInfo } from "@/lib/tauri";
import {
  folderCommandScript,
  folderOptions,
  folderPromptContext,
  kindOf,
  promptFor,
  scopeOf,
  shellQuote,
} from "./quickActions";

const project = (name: string, root: string, extra: Partial<ProjectInfo> = {}) =>
  ({
    name,
    path: `${root}/${name}`,
    root,
    branch: "main",
    dirty: false,
    ahead: 0,
    behind: 0,
    ...extra,
  }) as ProjectInfo;

describe("quick action defaults", () => {
  it("old presets (no kind/scope) are project commands", () => {
    expect(kindOf({})).toBe("command");
    expect(scopeOf({})).toBe("project");
    expect(kindOf({ kind: "prompt" })).toBe("prompt");
    expect(scopeOf({ scope: "folder" })).toBe("folder");
  });
});

describe("folderOptions", () => {
  it("groups projects by root, sorted by label", () => {
    const list = folderOptions([
      project("b", "/Users/x/zeta"),
      project("a", "/Users/x/alpha"),
      project("c", "/Users/x/alpha"),
    ]);
    expect(list.map((f) => f.label)).toEqual(["~/alpha", "~/zeta"]);
    expect(list[0].projects.map((p) => p.name)).toEqual(["a", "c"]);
  });
});

describe("shellQuote", () => {
  it("survives single quotes", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});

describe("folderCommandScript", () => {
  it("runs the command in each project, labelled", () => {
    const script = folderCommandScript("git status -sb", [project("a", "/r"), project("b c", "/r")]);
    expect(script.split("\n")).toEqual([
      `echo '▶ a'; (cd '/r/a' && git status -sb); echo`,
      `echo '▶ b c'; (cd '/r/b c' && git status -sb); echo`,
    ]);
  });
});

describe("prompts for a folder", () => {
  const folder = {
    root: "/r",
    label: "~/r",
    projects: [project("a", "/r", { dirty: true, behind: 2 }), project("b", "/r")],
  };
  it("lists projects with their git state", () => {
    const text = folderPromptContext(folder);
    expect(text).toContain("- a (/r/a): branch main, uncommitted changes, behind 2");
    expect(text).toContain("- b (/r/b): branch main, clean");
  });
  it("only folder-scoped prompts get the context", () => {
    expect(promptFor({ command: "Do X", scope: "project" }, folder)).toBe("Do X");
    expect(promptFor({ command: "Do X", scope: "folder" }, folder).endsWith("Do X")).toBe(true);
    expect(promptFor({ command: "Do X", scope: "folder" }, folder)).toContain("/r");
  });
});
