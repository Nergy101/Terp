//! Marks running sessions as "watching" when their terminal tail shows a watcher or
//! monitor (cargo watch, vitest --watch, tail -f, kubectl --watch, "waiting for changes", …)
//! instead of active work. Polls the screen tail of every running session — shells included,
//! so a polling script in a plain shell is flagged too.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/tauri";
import { readScreenLines } from "@/lib/sessionScreen";
import { screenLooksLikeWatcher } from "@/lib/watchDetect";
import { useTerp } from "@/store";

const POLL_MS = 8_000;

export function useWatchDetection() {
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 2000,
  });

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const running = (sessions ?? []).filter((s) => s.status === "running");
      if (running.length === 0) {
        useTerp.getState().setWatchingIds([]);
        return;
      }
      const watching: number[] = [];
      // Screens are read one at a time so a big scrollback never blocks the others.
      for (const s of running) {
        if (cancelled) return;
        try {
          if (screenLooksLikeWatcher(await readScreenLines(s.id))) watching.push(s.id);
        } catch {
          /* session may have exited mid-read */
        }
      }
      if (!cancelled) useTerp.getState().setWatchingIds(watching);
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessions]);
}
