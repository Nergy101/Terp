//! Remembers running sessions in the DB and brings them back when Terp starts again.
//! Terminals die with the app, so "restoring" means re-spawning: agents resume their last
//! conversation in that folder (`--continue`), shells reopen in the same directory.
import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AgentSession, type SavedSession } from "@/lib/tauri";
import { isAgentCli } from "@/lib/agents";
import { syncSavedWithLive } from "@/lib/savedSessions";
import { useTerp } from "@/store";

const POLL_MS = 1500;

/** Re-spawn one remembered session. Without a pinned conversation only the first agent per (cli, folder) can resume: `--continue` always picks that folder's latest conversation. */
async function respawn(saved: SavedSession, resumedAgents: Set<string>): Promise<void> {
  if (!isAgentCli(saved.cli)) {
    await api.spawnAgent(saved.cli, saved.cwd, ["-l"], saved.goal ?? undefined);
    return;
  }
  // A pinned conversation resumes exactly itself, however many agents share the folder.
  if (saved.conversation_id) {
    try {
      await api.resumeConversation(saved.cli, saved.cwd, saved.conversation_id);
      return;
    } catch {
      /* the conversation never got a message — fall through to the folder-level resume */
    }
  }
  const key = `${saved.cli}\0${saved.cwd}`;
  if (!resumedAgents.has(key)) {
    resumedAgents.add(key);
    try {
      await api.resumeSession(saved.cli, saved.cwd, false);
      return;
    } catch {
      /* no conversation to continue — start a fresh one below */
    }
  }
  await api.spawnAgent(saved.cli, saved.cwd, [], saved.goal ?? undefined);
}

async function restoreSessions(saved: SavedSession[]): Promise<number> {
  const resumedAgents = new Set<string>();
  let restored = 0;
  for (const s of saved) {
    try {
      await respawn(s, resumedAgents);
      restored += 1;
    } catch {
      /* folder is gone or the CLI is missing — forget this one */
    }
  }
  return restored;
}

function rememberSessions(next: SavedSession[]) {
  useTerp.getState().setSavedSessions(next);
  api.setSavedSessions(next).catch(() => {});
}

export function useSessionPersistence() {
  const queryClient = useQueryClient();
  const { data: live } = useQuery({ queryKey: ["sessions"], queryFn: api.listSessions, refetchInterval: POLL_MS });
  const { data: persisted } = useQuery({ queryKey: ["savedSessions"], queryFn: api.getSavedSessions });
  const startedRestore = useRef(false);
  const restoreDone = useRef(false);

  // Once per app start: bring back what was running last time.
  useEffect(() => {
    if (startedRestore.current || !live || persisted === undefined) return;
    startedRestore.current = true;
    const liveIds = new Set(live.map((s) => s.id));
    const toRestore = persisted.filter((s) => !liveIds.has(s.id));
    void (async () => {
      const count = await restoreSessions(toRestore);
      // The old records are replaced by the new sessions, which the sync below records.
      rememberSessions([]);
      restoreDone.current = true;
      if (count > 0) {
        useTerp.getState().pushToast(`Restored ${count} session${count === 1 ? "" : "s"} from last time`, "ok");
      }
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    })();
  }, [live, persisted, queryClient]);

  // Keep the remembered list identical to what is running (after the restore, so it isn't clobbered).
  useEffect(() => {
    if (!live || !restoreDone.current) return;
    const next = syncSavedWithLive(useTerp.getState().savedSessions, live);
    if (next) rememberSessions(next);
  }, [live]);
}
