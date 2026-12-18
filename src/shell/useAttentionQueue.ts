//! Keyboard navigation across sessions that currently need the user.

import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { isSnoozed } from "@/lib/alerting";
import { adjacentAttention, orderAttention, type AttentionDirection } from "@/lib/attentionQueue";
import { markAttentionHandled, snoozeAttention } from "@/lib/attentionActions";
import { goIntoSession } from "@/lib/goIntoSession";
import { api } from "@/lib/tauri";
import { useTerp } from "@/store";

export function useAttentionQueue() {
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 3000,
  });
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const navigate = useCallback((direction: AttentionDirection) => {
    const state = useTerp.getState();
    const now = Date.now();
    const ids = Object.keys(state.attentionSessionIds)
      .map(Number)
      .filter(
        (id) => !isSnoozed({ doNotDisturb: state.doNotDisturb, snoozedUntil: state.snoozedUntil }, id, now),
      );
    const ordered = orderAttention(ids, state.notifications, state.attentionRaisedAt);
    const current = state.watchedSessionId ?? state.focusSessionId;
    const id = adjacentAttention(ordered, current, direction);
    if (id == null) {
      state.pushToast("No sessions need your attention right now", "info");
      return;
    }
    const session = sessionsRef.current?.find((item) => item.id === id);
    const notification = state.notifications.find((item) => item.sessionId === id);
    const cwd = session?.cwd ?? notification?.cwd;
    if (!cwd) {
      state.pushToast("Could not find that session; try refreshing Terp", "error");
      return;
    }
    goIntoSession({ id, cwd });
  }, []);

  const snoozeCurrent = useCallback(() => {
    const state = useTerp.getState();
    const id = state.watchedSessionId ?? state.focusSessionId;
    if (id == null) {
      state.pushToast("Open a session that needs attention first", "info");
      return;
    }
    snoozeAttention(id);
    navigate("next");
  }, [navigate]);

  const markCurrentHandled = useCallback(() => {
    const state = useTerp.getState();
    const id = state.watchedSessionId ?? state.focusSessionId;
    if (id == null) {
      state.pushToast("Open a session that needs attention first", "info");
      return;
    }
    void markAttentionHandled(id).then((handled) => {
      if (handled) navigate("next");
    });
  }, [navigate]);

  const next = useCallback(() => navigate("next"), [navigate]);
  const previous = useCallback(() => navigate("previous"), [navigate]);
  return { next, previous, snoozeCurrent, markCurrentHandled };
}
