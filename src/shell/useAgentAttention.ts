//! The UI side of "needs you". The backend (terp-core) decides which agents wait for you and raises the
//! system notification; this hook only mirrors that into the store, the in-app notification panel and the chime,
//! and tells the backend which terminal you are looking at and how you want to be interrupted.
import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/tauri";
import { playChime } from "@/lib/chime";
import { useTerp } from "@/store";

const SESSIONS_POLL_MS = 1500;

interface AttentionRaised {
  session_id: number;
  cwd: string;
  title: string;
  body: string;
  summary: string[];
  /** Why the backend flagged this session. */
  reason?: "prompt" | "permission" | "finished" | "quiet" | "hook";
  /** The backend let this alert interrupt (not do-not-disturb, not snoozed). */
  loud: boolean;
}

const inTauri = () => "__TAURI_INTERNALS__" in window;

/** Flags and notifications arrive as events; the flag set is also read once at start. */
function useAttentionEvents() {
  useEffect(() => {
    if (!inTauri()) return;
    const unlisten: Promise<() => void>[] = [
      listen<{ ids: number[] }>("attention://changed", (e) =>
        useTerp.getState().setAttentionIds(e.payload.ids),
      ),
      listen<AttentionRaised>("attention://raised", (e) => {
        const n = e.payload;
        const { pushNotification, soundOn } = useTerp.getState();
        pushNotification(
          { sessionId: n.session_id, cwd: n.cwd, title: n.title, body: n.body, summary: n.summary },
          { silent: !n.loud },
        );
        if (n.loud && soundOn) playChime();
      }),
    ];
    api
      .listAttention()
      .then((ids) => useTerp.getState().setAttentionIds(ids))
      .catch(() => {});
    return () => unlisten.forEach((p) => void p.then((off) => off()));
  }, []);
}

/** The user watches a terminal when the window has focus on the Sessions tab and that session is active. */
function watchedSession(): number | null {
  const st = useTerp.getState();
  const looking = document.hasFocus() && st.mode === "focus" && st.focusTab === "sessions";
  return looking ? st.watchedSessionId : null;
}

function useWatchedSessionSync() {
  useEffect(() => {
    if (!inTauri()) return;
    let last: number | null | undefined;
    const push = () => {
      const id = watchedSession();
      if (id === last) return;
      last = id;
      api.setWatchedSession(id, id !== null).catch(() => {});
    };
    push();
    const unsubscribe = useTerp.subscribe(push);
    window.addEventListener("focus", push);
    window.addEventListener("blur", push);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", push);
      window.removeEventListener("blur", push);
    };
  }, []);
}

/** Do-not-disturb, AI summaries and snoozes are enforced by the backend; keep it in step with the store. */
function useAlertPolicySync() {
  const doNotDisturb = useTerp((s) => s.doNotDisturb);
  const aiSummaries = useTerp((s) => s.aiSummaries);
  useEffect(() => {
    if (inTauri()) api.setAlertPolicy(doNotDisturb, aiSummaries).catch(() => {});
  }, [doNotDisturb, aiSummaries]);

  useEffect(() => {
    if (!inTauri()) return;
    let known = useTerp.getState().snoozedUntil;
    return useTerp.subscribe((st) => {
      if (st.snoozedUntil === known) return;
      for (const [id, until] of Object.entries(st.snoozedUntil)) {
        if (known[Number(id)] !== until) api.snoozeSession(Number(id), until).catch(() => {});
      }
      known = st.snoozedUntil;
    });
  }, []);
}

/** Notifications of sessions that ended are dropped from the panel. */
function useEndedSessionCleanup() {
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: SESSIONS_POLL_MS,
  });
  useEffect(() => {
    if (!sessions) return; // not loaded yet is not "all sessions closed"
    const running = new Set(sessions.filter((s) => s.status === "running").map((s) => s.id));
    useTerp.getState().discardNotificationsOfEndedSessions(running);
  }, [sessions]);
}

export function useAgentAttention() {
  useAttentionEvents();
  useWatchedSessionSync();
  useAlertPolicySync();
  useEndedSessionCleanup();
}
