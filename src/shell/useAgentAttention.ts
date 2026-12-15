//! Global watcher: flags a running agent as "needs attention" when it goes quiet while nobody is
//! looking at it, and raises an in-app notification (plus a system one). Runs for the whole app so
//! it works from Home as well as from the Sessions view.
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type AgentSession, type TerpConfig } from "@/lib/tauri";
import { isRunningAgent, QUIET_BEFORE_ATTENTION_MS } from "@/lib/agents";
import { useTerp } from "@/store";
import { agentSummary, quickQuestion, readScreenLines } from "@/lib/sessionScreen";
import { summaryAgentFor } from "@/lib/summaryAgent";
import { mayInterrupt } from "@/lib/alerting";
import { decideAttention } from "@/lib/attentionDecision";
import { useInputPrompts } from "@/shell/useInputPrompts";
import { playChime } from "@/lib/chime";
import { notify } from "@/shell/XTermView";

const POLL_MS = 1500;

function isBeingWatched(sessionId: number): boolean {
  const st = useTerp.getState();
  return (
    document.hasFocus() &&
    st.mode === "focus" &&
    st.focusTab === "sessions" &&
    st.watchedSessionId === sessionId
  );
}

function projectLabel(session: AgentSession): string {
  return session.cwd.split("/").filter(Boolean).pop() ?? session.cwd;
}

/** Longest the notification waits for the agent's summary; after that the on-screen text is used. */
const SUMMARY_WAIT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/** Write the question's summary first (the agent's own, else the on-screen text), then notify. */
async function raiseAttention(
  session: AgentSession,
  title: string,
  body: string,
  loud: boolean,
  soundOn: boolean,
  cfg: TerpConfig | undefined,
) {
  const { pushNotification, aiSummaries, projects } = useTerp.getState();
  const screen = await readScreenLines(session.id);
  let summary = quickQuestion(screen);
  if (aiSummaries) {
    const agent = summaryAgentFor(session, projects, cfg);
    const written = await withTimeout(agentSummary(agent, "question", screen), SUMMARY_WAIT_MS, null);
    if (written) summary = written.split("\n");
  }
  pushNotification({ sessionId: session.id, cwd: session.cwd, title, body, summary }, { silent: !loud });
  if (loud) {
    void notify(title, summary.length > 0 ? summary.join("\n") : body);
    if (soundOn) playChime();
  }
}

export function useAgentAttention() {
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: POLL_MS,
  });
  const { data: config } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const configRef = useRef<TerpConfig | undefined>(undefined);
  configRef.current = config;
  const latestSessions = useRef<AgentSession[] | undefined>(undefined);
  latestSessions.current = sessions;
  /** Per session: the `last_output_at` we already flagged or that you already saw — never re-flag the same silence. */
  const handledOutputAt = useRef(new Map<number, number>());
  /** Sessions whose current on-screen "waiting for input" prompt was already notified or seen. */
  const promptNotified = useRef(new Set<number>());
  const askingRef = useInputPrompts();

  // A timer, not an effect on `sessions`: crossing the quiet threshold changes no data.
  useEffect(() => {
    const check = () => {
      const loaded = latestSessions.current;
      if (!loaded) return; // don't mistake "not loaded yet" for "all sessions closed"
      const running = loaded.filter((s) => s.status === "running");
      useTerp.getState().discardNotificationsOfEndedSessions(new Set(running.map((s) => s.id)));
      const { setSessionAttention, pushNotification, attentionSessionIds } = useTerp.getState();
      const now = Date.now();
      for (const session of running.filter(isRunningAgent)) {
        const flagged = Boolean(attentionSessionIds[session.id]);
        const asking = askingRef.current.has(session.id);
        if (!asking) promptNotified.current.delete(session.id);
        const action = decideAttention({
          watched: isBeingWatched(session.id),
          flagged,
          quiet: now - session.last_output_at > QUIET_BEFORE_ATTENTION_MS,
          asking,
          alreadyHandled: asking
            ? promptNotified.current.has(session.id)
            : (handledOutputAt.current.get(session.id) ?? 0) >= session.last_output_at,
        });

        if (action === "clear") setSessionAttention(session.id, false);
        if (action === "mark-seen" || action === "raise") {
          handledOutputAt.current.set(session.id, session.last_output_at);
          if (asking) promptNotified.current.add(session.id);
        }
        if (action === "mark-seen" && flagged) setSessionAttention(session.id, false);
        if (action === "raise") {
          setSessionAttention(session.id, true);
          const title = `${session.cli} needs attention`;
          const body = `${projectLabel(session)} — waiting for your input`;
          const { doNotDisturb, snoozedUntil, soundOn } = useTerp.getState();
          const loud = mayInterrupt({ doNotDisturb, snoozedUntil }, session.id, now);
          void raiseAttention(session, title, body, loud, soundOn, configRef.current);
        }
      }
    };
    const timer = setInterval(check, POLL_MS);
    return () => clearInterval(timer);
  }, []);
}
