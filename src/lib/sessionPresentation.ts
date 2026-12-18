//! Presentation helpers for the compact session sidebar.

import { isAgentCli } from "@/lib/agents";

export type SessionPresentationState = "needs-attention" | "working" | "watching" | "idle" | "shell";

export function cliDisplayName(cli: string): string {
  return cli.split(/[\\/]/).filter(Boolean).pop() || cli;
}

/** “claude is idle”, “vibe is working”, or “claude needs attention”. */
export function sessionStatusLabel(cli: string, state: SessionPresentationState): string {
  if (state === "shell") return "shell";
  const name = cliDisplayName(cli);
  if (state === "needs-attention") return `${name} needs attention`;
  return `${name} is ${state}`;
}

/** Never invent a model: an absent flag means the agent's default model. */
export function sessionModelLabel(cli: string, model?: string | null, isAgent?: boolean | null): string {
  if (!(isAgent ?? isAgentCli(cli))) return "local shell";
  const chosen = model?.trim();
  return chosen || "default model";
}
