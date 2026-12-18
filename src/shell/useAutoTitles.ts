//! Gives untitled agent sessions a short title, written by the project's agent from what is on screen.
import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AgentSession, type TerpConfig } from "@/lib/tauri";
import { cleanTitle, MIN_SCREEN_CHARS, needsAutoTitle } from "@/lib/autoTitle";
import { agentSummary, readScreenLines } from "@/lib/sessionScreen";
import { summaryAgentFor } from "@/lib/summaryAgent";
import { useTerp } from "@/store";

const POLL_MS = 10_000;

export function useAutoTitles() {
  const queryClient = useQueryClient();
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 2000,
  });
  const { data: config } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const latest = useRef<{ sessions?: AgentSession[]; config?: TerpConfig }>({});
  latest.current = { sessions, config };
  /** Sessions already tried: one attempt each, so a failing agent is not asked again and again. */
  const attempted = useRef(new Set<number>());
  const busy = useRef(false);

  useEffect(() => {
    const tick = async () => {
      const { aiSummaries, projects } = useTerp.getState();
      if (busy.current || !aiSummaries) return;
      const candidate = latest.current.sessions?.find(
        (s) => !attempted.current.has(s.id) && needsAutoTitle(s, Date.now()),
      );
      if (!candidate) return;
      busy.current = true;
      try {
        const screen = await readScreenLines(candidate.id);
        if (screen.join("").length < MIN_SCREEN_CHARS) return; // nothing to go on yet — try again next round
        attempted.current.add(candidate.id);
        const agent = summaryAgentFor(candidate, projects, latest.current.config);
        const title = cleanTitle(await agentSummary(agent, "title", screen));
        if (!title) return;
        await api.renameSession(candidate.id, title);
        await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      } finally {
        busy.current = false;
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => clearInterval(timer);
  }, [queryClient]);
}
