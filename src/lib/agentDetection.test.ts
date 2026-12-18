import { describe, expect, it } from "vitest";
import { DEFAULT_AGENTS } from "@/lib/agentCatalog";
import { availableAgents } from "@/lib/agentDetection";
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
