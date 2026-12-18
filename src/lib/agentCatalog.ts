//! Catalog of CLI coding agents Terp knows about.
//!
//! The 8 default agents (always shown in Settings → Agent modes and in the
//! folder/root agent dropdowns) are compact on purpose. The rest comes from
//! the [awesome-cli-coding-agents](https://github.com/bradAGI/awesome-cli-coding-agents)
//! list — only terminal-native CLI tools, no harnesses/orchestrators. They are
//! added on demand: a `+` in Settings → Agent modes picks from this catalog.

export interface AgentCatalogEntry {
  /** CLI binary name (what Terp `spawn`s). */
  id: string;
  /** Human-friendly name. */
  name: string;
  /** Short "where it comes from" hint for the picker. */
  hint?: string;
}

/** The default list shown in Settings → Agent modes (2 columns × 4 rows). */
export const DEFAULT_AGENTS = [
  "claude",
  "vibe",
  "codex",
  "gemini",
  "opencode",
  "hermes",
  "copilot",
  "pi",
] as const;

/**
 * Every CLI coding agent Terp has a logo / knows about. Default agents first
 * (the order of DEFAULT_AGENTS), then the extended catalog roughly by
 * popularity from awesome-cli-coding-agents.
 */
export const AGENT_CATALOG: AgentCatalogEntry[] = [
  // ── defaults ───────────────────────────────────────────────────────────────
  { id: "claude", name: "Claude Code", hint: "Anthropic" },
  { id: "vibe", name: "Mistral Vibe", hint: "Mistral" },
  { id: "codex", name: "Codex CLI", hint: "OpenAI" },
  { id: "gemini", name: "Gemini CLI", hint: "Google" },
  { id: "opencode", name: "OpenCode", hint: "opencode.ai" },
  { id: "hermes", name: "Hermes Agent", hint: "Nous Research" },
  { id: "copilot", name: "GitHub Copilot CLI", hint: "GitHub" },
  { id: "pi", name: "Pi", hint: "pi-mono" },
  // ── extended (add via +) ───────────────────────────────────────────────────
  { id: "qwen", name: "Qwen Code", hint: "Alibaba" },
  { id: "kilocode", name: "Kilo Code CLI", hint: "Kilo Code" },
  { id: "grok", name: "Grok Build", hint: "xAI" },
  { id: "jcode", name: "jcode", hint: "jcode" },
  { id: "cursor-agent", name: "Cursor CLI", hint: "Cursor" },
  { id: "kimi", name: "Kimi CLI", hint: "Moonshot AI" },
  { id: "amazon-q", name: "Amazon Q Developer CLI", hint: "AWS" },
  { id: "devin", name: "Devin", hint: "Cognition" },
  { id: "cline", name: "Cline CLI", hint: "Cline" },
  { id: "aider", name: "Aider", hint: "Aider" },
  { id: "cn", name: "Continue CLI", hint: "Continue" },
  { id: "goose", name: "Goose", hint: "Block" },
  { id: "roo", name: "Roo Code CLI", hint: "Roo Code" },
  { id: "gptme", name: "gptme", hint: "gptme" },
  { id: "letta", name: "Letta Code", hint: "Letta" },
  { id: "auggie", name: "Auggie", hint: "Augment Code" },
];

/** Display name for an agent id (falls back to the id itself). */
export function agentDisplayName(id: string): string {
  return AGENT_CATALOG.find((a) => a.id === id)?.name ?? id;
}

/** "Claude Code" for one agent, "agents" when several different ones are involved (for "Let … fix"). */
export function agentsLabel(agents: string[]): string {
  const distinct = [...new Set(agents)];
  return distinct.length === 1 ? agentDisplayName(distinct[0]) : "agents";
}

/** All agents to show: the 8 defaults plus extras, or only detected agents
 *  when a detection result is supplied (including an empty result). */
export function agentsWithExtras(
  extra: string[] | undefined | null,
  detected?: readonly string[] | null,
): string[] {
  const out: string[] = detected ? [...new Set(detected)] : [...DEFAULT_AGENTS];
  if (!detected) {
    for (const e of extra ?? []) if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

/** Catalog entries not yet in the list (for the "+ add agent" picker). */
export function catalogAddable(current: string[]): AgentCatalogEntry[] {
  return AGENT_CATALOG.filter((c) => !current.includes(c.id));
}
