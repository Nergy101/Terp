import { describe, expect, it } from "vitest";
import { lastChangeOf, sortByLastChange } from "@/lib/projectSort";

const p = (name: string, last_change_ts: number | null, last_commit_ts: number | null = null) => ({
  name,
  last_change_ts,
  last_commit_ts,
});

describe("sortByLastChange", () => {
  it("puts the most recently changed project first", () => {
    expect(sortByLastChange([p("old", 100), p("new", 300), p("mid", 200)]).map((x) => x.name)).toEqual([
      "new",
      "mid",
      "old",
    ]);
  });

  it("counts uncommitted work: a newer change beats an older commit", () => {
    expect(sortByLastChange([p("committed", 500, 500), p("editing", 900, 100)]).map((x) => x.name)).toEqual([
      "editing",
      "committed",
    ]);
  });

  it("falls back to the last commit for projects cached before change times existed", () => {
    expect(lastChangeOf(p("x", null, 42))).toBe(42);
    expect(sortByLastChange([p("a", null, 10), p("b", null, 20)]).map((x) => x.name)).toEqual(["b", "a"]);
  });

  it("puts unknowns last and breaks ties by name, without mutating the input", () => {
    const input = [p("zeta", null), p("alpha", null), p("known", 5)];
    expect(sortByLastChange(input).map((x) => x.name)).toEqual(["known", "alpha", "zeta"]);
    expect(input.map((x) => x.name)).toEqual(["zeta", "alpha", "known"]);
  });
});
