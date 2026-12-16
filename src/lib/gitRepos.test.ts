import { describe, expect, it } from "vitest";
import { describeGitRepos } from "@/lib/gitRepos";

const repo = (dirty: boolean, ahead = 0, behind = 0) => ({ dirty, ahead, behind });

describe("describeGitRepos", () => {
  it("counts a repo once even when it is both dirty and out of sync", () => {
    const got = describeGitRepos([repo(true, 2), repo(true), repo(false, 0, 1), repo(false)]);
    expect(got).toEqual({ needAttention: 3, detail: "2 dirty · 2 ahead/behind" });
  });

  it("is zero when everything is clean and in sync", () => {
    expect(describeGitRepos([repo(false)]).needAttention).toBe(0);
    expect(describeGitRepos([]).detail).toBe("0 dirty · 0 ahead/behind");
  });
});
