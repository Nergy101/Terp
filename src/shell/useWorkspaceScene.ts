//! The Terp scene for the current workspace — the logo doubles as a status light.
import { useIsFetching, useQuery } from "@tanstack/react-query";
import { sceneFor, type SceneId } from "@/brand";
import { isRunningAgent } from "@/lib/agents";
import { api } from "@/lib/tauri";
import { useHarbor } from "@/store";

/** Queries that poll on a timer; their refetches are not "work" worth a windmill. */
const POLLING_KEYS = new Set(["sessions", "boards"]);

export function useWorkspaceScene(): SceneId {
  const { data: sessions } = useQuery({ queryKey: ["sessions"], queryFn: api.listSessions, refetchInterval: 3000 });
  const projects = useHarbor((s) => s.projects);
  const needsInput = useHarbor((s) => Object.keys(s.attentionSessionIds).length);
  const fetching = useIsFetching({ predicate: (q) => !POLLING_KEYS.has(String(q.queryKey[0])) });

  return sceneFor({
    needsInput,
    attentionRepos: projects.filter((p) => p.dirty || p.ahead > 0 || p.behind > 0).length,
    runningAgents: (sessions ?? []).filter(isRunningAgent).length,
    busy: fetching > 0,
  });
}
