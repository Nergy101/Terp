//! Remembers running sessions in the DB and brings them back when Terp starts again.
//! Terminals die with the app, so "restoring" means re-spawning: agents resume their last
//! conversation in that folder (`--continue`), shells reopen in the same directory.
import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SavedSession } from "@/lib/tauri";
import { isAgentCli } from "@/lib/agents";
import { syncSavedWithLive } from "@/lib/savedSessions";
import { useTerp } from "@/store";

const POLL_MS = 1500;

/** Restore a custom tab title after resuming a conversation when the saved goal isn't an auto label. */
async function restoreGoal(id: number, goal: string | null): Promise<void> {
  const trimmed = goal?.trim();
  if (!trimmed || /^(resumed |fork of last )/.test(trimmed)) return;
  await api.renameSession(id, trimmed).catch(() => {});
}

/** Re-spawn one remembered session. Without a pinned conversation only the first agent per (cli, folder) can resume: `--continue` always picks that folder's latest conversation. */
async function respawn(saved: SavedSession, resumedAgents: Set<string>): Promise<void> {
  if (!(saved.is_agent ?? isAgentCli(saved.cli))) {
    await api.spawnAgent(saved.cli, saved.cwd, ["-l"], saved.goal ?? undefined);
    return;
  }
  // A pinned conversation resumes exactly itself, however many agents share the folder.
  if (saved.conversation_id) {
    try {
      const id = await api.resumeConversation(saved.cli, saved.cwd, saved.conversation_id, saved.model);
      await restoreGoal(id, saved.goal);
      return;
    } catch {
      /* the conversation never got a message — fall through to the folder-level resume */
    }
  }
  const key = `${saved.cli}\0${saved.cwd}`;
  if (!resumedAgents.has(key)) {
    resumedAgents.add(key);
    try {
      const id = await api.resumeSession(saved.cli, saved.cwd, false, saved.model);
      await restoreGoal(id, saved.goal);
      return;
    } catch {
      /* no conversation to continue — start a fresh one below */
    }
  }
  await api.spawnAgent(
    saved.cli,
    saved.cwd,
    saved.model ? ["--model", saved.model] : [],
    saved.goal ?? undefined,
  );
}

async function restoreSessions(saved: SavedSession[]): Promise<{ restored: number; failed: SavedSession[] }> {
  const resumedAgents = new Set<string>();
  const failed: SavedSession[] = [];
  let restored = 0;
  for (const s of saved) {
    try {
      await respawn(s, resumedAgents);
      restored += 1;
    } catch {
      // Keep failed entries so a later launch can retry instead of losing them.
      failed.push(s);
    }
  }
  return { restored, failed };
}

function rememberSessions(next: SavedSession[]) {
  useTerp.getState().setSavedSessions(next);
  api.setSavedSessions(next).catch(() => {});
}

export function useSessionPersistence() {
  const queryClient = useQueryClient();
  const { data: live } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: POLL_MS,
  });
  const { data: persisted } = useQuery({ queryKey: ["savedSessions"], queryFn: api.getSavedSessions });
  const startedRestore = useRef(false);
  const restoreDone = useRef(false);
  const failedRestore = useRef<SavedSession[]>([]);

  // Once per app start: bring back what was running last time.
  useEffect(() => {
    if (startedRestore.current || !live || persisted === undefined) return;
    startedRestore.current = true;
    const liveIds = new Set(live.map((s) => s.id));
    const toRestore = persisted.filter((s) => !liveIds.has(s.id));
    void (async () => {
      const result = await restoreSessions(toRestore);
      failedRestore.current = result.failed;
      // Live sessions are recorded by the sync below; failed entries remain
      // saved so the next launch can try them again.
      rememberSessions(result.failed);
      restoreDone.current = true;
      if (result.restored > 0) {
        useTerp
          .getState()
          .pushToast(
            `Restored ${result.restored} session${result.restored === 1 ? "" : "s"} from last time`,
            "ok",
          );
      }
      if (result.failed.length > 0) {
        useTerp
          .getState()
          .pushToast(
            `Could not restore ${result.failed.length} session${result.failed.length === 1 ? "" : "s"}; kept for the next launch`,
            "error",
          );
      }
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    })();
  }, [live, persisted, queryClient]);

  // Keep live sessions and any failed restores in the remembered list. The
  // failed entries are intentionally retained for a later launch.
  useEffect(() => {
    if (!live || !restoreDone.current) return;
    const liveIds = new Set(live.map((session) => session.id));
    const next = [
      ...(syncSavedWithLive([], live) ?? []),
      ...failedRestore.current.filter((session) => !liveIds.has(session.id)),
    ];
    const current = useTerp.getState().savedSessions;
    if (JSON.stringify(next) !== JSON.stringify(current)) rememberSessions(next);
  }, [live]);
}
