import { describe, expect, it } from "vitest";
import { isBusyQueryKey, trackBusy } from "./busy";

describe("isBusyQueryKey", () => {
  it("counts git and scan queries, not timer polls", () => {
    expect(isBusyQueryKey(["scan"])).toBe(true);
    expect(isBusyQueryKey(["worktrees", "/repo"])).toBe(true);
    expect(isBusyQueryKey(["sessions"])).toBe(false);
    expect(isBusyQueryKey(["boards"])).toBe(false);
  });
});

describe("trackBusy", () => {
  it("passes the result through and settles on failure too", async () => {
    await expect(trackBusy(Promise.resolve(3))).resolves.toBe(3);
    await expect(trackBusy(Promise.reject(new Error("x")))).rejects.toThrow("x");
  });
});
