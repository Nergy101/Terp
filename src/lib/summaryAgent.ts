//! Which agent writes the summaries: the one configured for the session's project.
import { agentForProject, isAgentCli, sessionBelongsTo } from "@/lib/agents";
import type { AgentSession, TerpConfig, ProjectInfo } from "@/lib/tauri";

const FALLBACK_AGENT = "claude";

export function summaryAgentFor(
  session: Pick<AgentSession, "cwd" | "cli">,
  projects: ProjectInfo[],
  cfg: TerpConfig | undefined,
): string {
  const paths = projects.map((p) => p.path);
  const project = projects.find((p) => sessionBelongsTo(session.cwd, p.path, paths));
  if (project && cfg) return agentForProject(cfg, project);
  return isAgentCli(session.cli) ? session.cli : FALLBACK_AGENT;
}
