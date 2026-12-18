import { useQuery } from "@tanstack/react-query";
import { AGENT_CATALOG, agentsWithExtras } from "@/lib/agentCatalog";
import { api, type DetectedAgent, type TerpConfig } from "@/lib/tauri";

export const AGENT_DETECTION_KEY = ["agentDetection"] as const;

/** Runtime detection is shared by every agent picker. It is deliberately not
 *  persisted in config.toml: installing or removing a CLI should not require a
 *  config migration, and Settings can explicitly refresh it. */
export function useAgentDetection() {
  return useQuery({
    queryKey: AGENT_DETECTION_KEY,
    queryFn: () => api.detectAgents(AGENT_CATALOG.map((entry) => entry.id)),
    staleTime: 30_000,
  });
}

/** Before detection finishes (or if it fails), retain the existing known list.
 *  Once a result arrives, including an empty one, only those agents are offered. */
export function availableAgents(
  cfg: TerpConfig | undefined,
  detected: DetectedAgent[] | null | undefined,
): string[] {
  return agentsWithExtras(
    cfg?.extra_agents,
    detected?.map((agent) => agent.id),
  );
}

/** Agents offered by “Open with…” menus. An explicit config list is
 *  authoritative; without one, use the same detected/known list as other
 *  agent pickers. Empty arrays are intentional and produce an empty menu. */
export function openWithAgents(
  cfg: TerpConfig | undefined,
  detected: DetectedAgent[] | null | undefined,
): string[] {
  const selected = cfg?.open_with_agents;
  if (selected == null) return availableAgents(cfg, detected);

  const out: string[] = [];
  for (const agent of selected) {
    const id = agent.trim().split(/[\\/]/).pop()?.toLowerCase() ?? "";
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
