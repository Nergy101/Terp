//! The Terp scene for the current workspace — the logo doubles as a status light.
import { useIsFetching, useQuery } from "@tanstack/react-query";
import { sceneFor, type SceneId } from "@/brand";
import { isRunningAgent } from "@/lib/agents";
import { api } from "@/lib/tauri";
import { isBusyQueryKey, useCommandsBusy } from "@/lib/busy";
import { useTerp } from "@/store";

export function useWorkspaceScene(): SceneId {
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 3000,
  });
  const projects = useTerp((s) => s.projects);
  const needsInput = useTerp((s) => Object.keys(s.attentionSessionIds).length);
  const sceneOverride = useTerp((s) => s.sceneOverride);
  const fetching = useIsFetching({ predicate: (q) => isBusyQueryKey(q.queryKey) });
  const commandBusy = useCommandsBusy();

  // A scene pinned in Settings wins over the live workspace status.
  if (sceneOverride) return sceneOverride;

  return sceneFor({
    needsInput,
    attentionRepos: projects.filter((p) => p.dirty || p.ahead > 0 || p.behind > 0).length,
    runningAgents: (sessions ?? []).filter(isRunningAgent).length,
    busy: fetching > 0 || commandBusy,
  });
}
