//! Shared session lifecycle actions. Killing is always explicit and confirmed.

import { reportError } from "@/lib/errors";
import { api, type AgentSession } from "@/lib/tauri";

export type SessionIdentity = Pick<AgentSession, "id" | "cli" | "cwd">;

export interface KillSessionOptions {
  /** Override confirmation for an already-confirmed bulk action. */
  confirm?: (message: string) => boolean | Promise<boolean>;
  onKilled?: () => void;
}

async function defaultConfirmation(message: string): Promise<boolean> {
  if (typeof window === "undefined" || typeof window.confirm !== "function") return true;
  // Tauri's dialog plugin replaces window.confirm with an async function returning Promise<boolean>.
  return (await window.confirm(message)) === true;
}

/**
 * Kill a PTY only after confirmation. Failures remain retryable and do not
 * trigger the caller's success callback.
 */
export async function killSessionWithConfirmation(
  session: SessionIdentity,
  options: KillSessionOptions = {},
): Promise<boolean> {
  const run = async (ask: boolean): Promise<boolean> => {
    if (ask) {
      const ok = await (options.confirm ?? defaultConfirmation)(
        `Kill ${session.cli} in ${session.cwd}? This stops the process and cannot be undone.`,
      );
      if (ok !== true) return false;
    }
    try {
      await api.killSession(session.id);
    } catch (error) {
      reportError(error, `Could not kill ${session.cli}`, [
        { label: "Retry", onClick: () => void run(false) },
      ]);
      return false;
    }
    try {
      options.onKilled?.();
    } catch (error) {
      // The PTY is already gone; do not offer to kill it a second time.
      reportError(error, "Could not update session state");
    }
    return true;
  };
  return run(true);
}
