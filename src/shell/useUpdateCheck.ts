//! Polls the updater feed (tauri-plugin-updater) so the top strip can flag a new
//! release on the Settings button. The Settings → Updates panel does its own
//! check when opened; this only mirrors "a newer release exists" into the store.
import { useEffect } from "react";
import { check } from "@tauri-apps/plugin-updater";
import { useTerp } from "@/store";

const RECHECK_MS = 30 * 60 * 1000;

const inTauri = () => "__TAURI_INTERNALS__" in window;

export function useUpdateCheck() {
  useEffect(() => {
    if (!inTauri()) return;
    let cancelled = false;
    const run = async () => {
      try {
        const update = await check();
        if (cancelled) {
          update?.close().catch(() => {});
          return;
        }
        if (update) {
          useTerp.getState().setUpdateAvailable(update.version);
          // Release the resource — the Updates panel re-checks and holds its own.
          update.close().catch(() => {});
        } else {
          useTerp.getState().setUpdateAvailable(null);
        }
      } catch {
        // Feed unreachable / offline — leave the flag as it was.
      }
    };
    void run();
    const timer = setInterval(() => void run(), RECHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
}
