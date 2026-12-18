import { describe, expect, it } from "vitest";
import {
  AGENT_CATALOG,
  DEFAULT_AGENTS,
  agentDisplayName,
  agentsWithExtras,
  catalogAddable,
} from "@/lib/agentCatalog";

describe("agent catalog", () => {
  it("defaults are a prefix of the catalog", () => {
    for (const d of DEFAULT_AGENTS) {
      expect(AGENT_CATALOG.some((c) => c.id === d)).toBe(true);
    }
  });
  it("catalog ids are unique", () => {
    const ids = AGENT_CATALOG.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("display name falls back to id", () => {
    expect(agentDisplayName("claude")).toBe("Claude Code");
    expect(agentDisplayName("nope")).toBe("nope");
  });
  it("agentsWithExtras appends unique extras after defaults", () => {
    const out = agentsWithExtras(["aider", "claude", ""]);
    expect(out.slice(0, DEFAULT_AGENTS.length)).toEqual([...DEFAULT_AGENTS]);
    expect(out).toContain("aider");
    expect(out.filter((a) => a === "claude")).toHaveLength(1);
    expect(out).not.toContain("");
    expect(agentsWithExtras(null)).toEqual([...DEFAULT_AGENTS]);
  });
  it("uses only detected agents when detection has a result", () => {
    expect(agentsWithExtras(["aider"], ["vibe", "codex"])).toEqual(["vibe", "codex"]);
    expect(agentsWithExtras(["aider"], [])).toEqual([]);
  });
  it("catalogAddable excludes current agents", () => {
    const addable = catalogAddable([...DEFAULT_AGENTS]);
    expect(addable.every((c) => !DEFAULT_AGENTS.includes(c.id as never))).toBe(true);
    expect(catalogAddable(AGENT_CATALOG.map((c) => c.id))).toEqual([]);
  });
});

describe("agentsLabel", () => {
  it("names a single agent and says 'agents' for a mix", async () => {
    const { agentsLabel } = await import("./agentCatalog");
    expect(agentsLabel(["claude", "claude"])).toBe("Claude Code");
    expect(agentsLabel(["claude", "codex"])).toBe("agents");
  });
});
