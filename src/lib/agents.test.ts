import { describe, expect, it } from "vitest";
import {
  AGENT_CLIS,
  isAgentCli,
  isRunningAgent,
  partitionSessions,
  rootEntryForRoot,
  trackerForRoot,
  agentForRoot,
  agentForProject,
  sessionBelongsTo,
  sessionsForProject,
  sessionsForRoot,
  sessionDotState,
} from "@/lib/agents";
import type { TerpConfig } from "@/lib/tauri";

const cfg: TerpConfig = {
  roots: {
    "~/code": { tracker: "linear", agent: "vibe", team: null, args: null },
    "/opt/repos": { tracker: null, agent: "codex", team: null, args: null },
  },
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
};

describe("isAgentCli", () => {
  it("matches known agent CLIs", () => {
    for (const cli of AGENT_CLIS) expect(isAgentCli(cli)).toBe(true);
  });
  it("matches absolute paths and version suffixes", () => {
    expect(isAgentCli("/usr/local/bin/claude")).toBe(true);
    expect(isAgentCli("claude-2")).toBe(true);
    expect(isAgentCli("/opt/homebrew/bin/vibe")).toBe(true);
  });
  it("rejects shells and unknown binaries", () => {
    expect(isAgentCli("zsh")).toBe(false);
    expect(isAgentCli("bash")).toBe(false);
    expect(isAgentCli("nvim")).toBe(false);
    expect(isAgentCli(null)).toBe(false);
    expect(isAgentCli(undefined)).toBe(false);
    expect(isAgentCli("")).toBe(false);
  });
  it("does not false-positive on prefixes", () => {
    expect(isAgentCli("claudefoo")).toBe(false);
    expect(isAgentCli("picasso")).toBe(false);
  });
});

describe("isRunningAgent / partitionSessions", () => {
  it("requires running status", () => {
    expect(isRunningAgent({ cli: "claude", status: "running" })).toBe(true);
    expect(isRunningAgent({ cli: "claude", status: "exited" })).toBe(false);
    expect(isRunningAgent({ cli: "zsh", status: "running" })).toBe(false);
  });
  it("uses session metadata for custom agents", () => {
    expect(isRunningAgent({ cli: "my-agent", status: "running", is_agent: true })).toBe(true);
    expect(isRunningAgent({ cli: "zsh", status: "running", is_agent: false })).toBe(false);
  });
  it("partitions into agents and all sessions", () => {
    const list = [
      { cli: "claude", status: "running" as const },
      { cli: "zsh", status: "running" as const },
      { cli: "codex", status: "exited" as const },
    ];
    const { agents, sessions } = partitionSessions(list);
    expect(agents.map((a) => a.cli)).toEqual(["claude"]);
    expect(sessions).toHaveLength(3);
    expect(partitionSessions(undefined).agents).toEqual([]);
  });
});

describe("sessionDotState", () => {
  const now = 1_000_000;
  const base = { id: 7, last_output_at: now - 1_000 };
  it("plain shells are just 'shell'", () => {
    expect(sessionDotState({ ...base, cli: "zsh" }, now, false)).toBe("shell");
  });
  it("shells running a watcher/polling script show 'watching'", () => {
    expect(sessionDotState({ ...base, cli: "zsh" }, now, false, { 7: true })).toBe("watching");
    expect(sessionDotState({ ...base, cli: "bash" }, now, false, { 7: true })).toBe("watching");
  });
  it("honors custom agent metadata", () => {
    expect(sessionDotState({ ...base, cli: "my-agent", is_agent: true }, now, false)).toBe("working");
    expect(sessionDotState({ ...base, cli: "zsh", is_agent: false }, now, false)).toBe("shell");
  });
  it("agents keep their cadence states, watching outranks them but not needs-attention", () => {
    expect(sessionDotState({ ...base, cli: "claude" }, now, false)).toBe("working");
    expect(sessionDotState({ ...base, cli: "claude" }, now, false, { 7: true })).toBe("watching");
    expect(sessionDotState({ ...base, cli: "claude" }, now, true, { 7: true })).toBe("needs-attention");
    expect(sessionDotState({ ...base, cli: "claude", last_output_at: now - 60_000 }, now, false)).toBe(
      "idle",
    );
  });
});

describe("root config resolution", () => {
  it("resolves ~/ roots by suffix", () => {
    expect(trackerForRoot(cfg, "/Users/chris/code")).toBe("linear");
    expect(agentForRoot(cfg, "/Users/chris/code")).toBe("vibe");
    expect(trackerForRoot(cfg, "/Users/chris/other")).toBeNull();
  });
  it("resolves absolute roots exactly", () => {
    expect(agentForRoot(cfg, "/opt/repos")).toBe("codex");
    expect(rootEntryForRoot(cfg, "/opt/repos")).toBeDefined();
    expect(rootEntryForRoot(cfg, "/opt/repos2")).toBeUndefined();
  });
  it("the deepest matching root wins over its parent", () => {
    const nested = {
      roots: {
        "~/code": { tracker: null, agent: "vibe", team: null, args: null },
        "~/code/sub": { tracker: null, agent: "pi", team: null, args: null },
      },
    } as unknown as Parameters<typeof agentForRoot>[0];
    expect(agentForRoot(nested, "/Users/chris/code/sub")).toBe("pi");
    expect(agentForRoot(nested, "/Users/chris/code")).toBe("vibe");
  });
  it("agentForProject goes through the project root", () => {
    expect(agentForProject(cfg, { root: "/Users/chris/code" })).toBe("vibe");
    expect(agentForProject(undefined, { root: "/x" })).toBe("claude");
  });
});

describe("sessionBelongsTo", () => {
  const paths = ["/code/a", "/code/a/sub"];
  it("exact match belongs", () => {
    expect(sessionBelongsTo("/code/a", "/code/a", paths)).toBe(true);
  });
  it("subdir belongs to the longest-prefix owner only", () => {
    expect(sessionBelongsTo("/code/a/sub/deep", "/code/a/sub", paths)).toBe(true);
    expect(sessionBelongsTo("/code/a/sub/deep", "/code/a", paths)).toBe(false);
    expect(sessionBelongsTo("/code/a/wt", "/code/a", paths)).toBe(true);
  });
  it("outside paths never belong", () => {
    expect(sessionBelongsTo("/other", "/code/a", paths)).toBe(false);
    expect(sessionBelongsTo("/code/ab", "/code/a", paths)).toBe(false);
  });
});

describe("sessionsForProject / sessionsForRoot", () => {
  const paths = ["/code/a", "/code/a/sub"];
  const sessions = [
    { cwd: "/code/a" },
    { cwd: "/code/a/sub" },
    { cwd: "/code/a/sub/wt" },
    { cwd: "/code" },
    { cwd: "/code/misc" },
  ];
  it("project filter keeps only owned sessions (longest-prefix owner wins)", () => {
    const ownedA = sessionsForProject(sessions, "/code/a", paths).map((s) => s.cwd);
    expect(ownedA).toEqual(["/code/a"]);
    const ownedSub = sessionsForProject(sessions, "/code/a/sub", paths).map((s) => s.cwd);
    expect(ownedSub).toEqual(["/code/a/sub", "/code/a/sub/wt"]);
  });
  it("root filter keeps root + unowned children", () => {
    const owned = sessionsForRoot(sessions, "/code", paths).map((s) => s.cwd);
    expect(owned.sort()).toEqual(["/code", "/code/misc"]);
  });
  it("null project yields nothing", () => {
    expect(sessionsForProject(sessions, null, paths)).toEqual([]);
    expect(sessionsForRoot(undefined, "/code", paths)).toEqual([]);
  });
});
