//! User actions for attention requests, shared by shortcuts and notification UI.

import { SNOOZE_MS } from "@/lib/alerting";
import { reportError } from "@/lib/errors";
import { api } from "@/lib/tauri";
import { useTerp } from "@/store";

function discardSessionNotifications(sessionId: number): void {
  const state = useTerp.getState();
  for (const notification of state.notifications.filter((item) => item.sessionId === sessionId)) {
    state.discardNotification(notification.id);
  }
}

/** Clear both the backend attention flag and the corresponding UI entries. */
export async function markAttentionHandled(sessionId: number): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    try {
      await api.dismissAttention(sessionId);
      const state = useTerp.getState();
      state.setSessionAttention(sessionId, false);
      discardSessionNotifications(sessionId);
      return true;
    } catch (error) {
      reportError(error, "Could not mark the attention request handled", [
        { label: "Retry", onClick: () => void run() },
      ]);
      return false;
    }
  };
  return run();
}

/** Snooze future interruptions and remove current popups without marking the request handled. */
export function snoozeAttention(sessionId: number): void {
  const until = Date.now() + SNOOZE_MS;
  useTerp.getState().snoozeSession(sessionId, until);
  const send = (): Promise<void> =>
    api.snoozeSession(sessionId, until).catch((error) => {
      reportError(error, "Could not snooze the attention request", [
        { label: "Retry", onClick: () => void send() },
      ]);
    });
  void send();
}
