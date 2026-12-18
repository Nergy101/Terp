import { describe, expect, it } from "vitest";
import { DEFAULT_AGENTS } from "@/lib/agentCatalog";
import { availableAgents, openWithAgents } from "@/lib/agentDetection";
import type { TerpConfig } from "@/lib/tauri";

const cfg = { extra_agents: ["aider"] } as TerpConfig;

describe("availableAgents", () => {
  it("keeps the known list until detection has a result", () => {
    expect(availableAgents(cfg, undefined)).toEqual([...DEFAULT_AGENTS, "aider"]);
  });

  it("uses only detected agents, including an empty detection result", () => {
    expect(availableAgents(cfg, [{ id: "vibe", executable: "/bin/vibe" }])).toEqual(["vibe"]);
    expect(availableAgents(cfg, [])).toEqual([]);
  });
});

describe("openWithAgents", () => {
  it("uses the automatic detected list until a custom list is saved", () => {
    expect(openWithAgents(cfg, [{ id: "vibe", executable: "/bin/vibe" }])).toEqual(["vibe"]);
  });

  it("treats an explicit list as authoritative and normalizes it", () => {
    const custom = {
      ...cfg,
      open_with_agents: ["/opt/vibe/bin/vibe", "codex", "vibe", ""],
    } as TerpConfig;
    expect(openWithAgents(custom, [])).toEqual(["vibe", "codex"]);
  });

  it("preserves an explicitly empty list", () => {
    expect(openWithAgents({ ...cfg, open_with_agents: [] }, undefined)).toEqual([]);
  });
});
