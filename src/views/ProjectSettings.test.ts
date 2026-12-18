import { describe, expect, it } from "vitest";
import { describeInheritance } from "@/views/ProjectSettings";

const root = { tracker: "github", agent: "claude", team: null, args: "--model opus" };

describe("describeInheritance", () => {
  it("shows the root's values when the project sets nothing", () => {
    const got = describeInheritance(root, { tracker: null, agent: null, args: null });
    expect(got.tracker).toEqual({ value: "github", own: false });
    expect(got.agent).toEqual({ value: "claude", own: false });
  });

  it("marks only the deviating values as the project's own", () => {
    const got = describeInheritance(root, { tracker: "linear", agent: null, args: null });
    expect(got.tracker).toEqual({ value: "linear", own: true });
    expect(got.agent.own).toBe(false);
  });

  it("copes with a project outside every root", () => {
    expect(describeInheritance(undefined, { tracker: null, agent: "vibe", args: null }).agent.value).toBe(
      "vibe",
    );
  });
});
