import { describe, expect, it } from "vitest";
import { AGENT_CLIS } from "@/lib/agents";
import { sessionModelLabel, sessionStatusLabel } from "@/lib/sessionPresentation";

describe("session presentation", () => {
  it("uses the CLI name and state for every known agent", () => {
    for (const cli of AGENT_CLIS) {
      expect(sessionStatusLabel(cli, "idle")).toBe(`${cli} is idle`);
      expect(sessionStatusLabel(cli, "working")).toBe(`${cli} is working`);
    }
  });

  it("uses natural attention wording and basename names", () => {
    expect(sessionStatusLabel("claude", "needs-attention")).toBe("claude needs attention");
    expect(sessionStatusLabel("/usr/local/bin/vibe", "watching")).toBe("vibe is watching");
    expect(sessionStatusLabel("zsh", "shell")).toBe("shell");
    expect(sessionStatusLabel("zsh", "watching")).toBe("zsh is watching");
  });

  it("shows the explicit model or an honest default", () => {
    expect(sessionModelLabel("vibe", "mistral-small-latest")).toBe("mistral-small-latest");
    expect(sessionModelLabel("claude", null)).toBe("default model");
    expect(sessionModelLabel("zsh", "ignored")).toBe("local shell");
  });
});
