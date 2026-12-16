//! Keeps the tray line and the Windows taskbar overlay in step with how many agents need the user.
import { useEffect } from "react";
import { api } from "@/lib/tauri";
import { useTerp } from "@/store";

export function useTrayStatus() {
  const needsYou = useTerp((s) => Object.keys(s.attentionSessionIds).length);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    api.reportAttention(needsYou).catch(() => {
      /* the tray is a convenience; ignore failures */
    });
  }, [needsYou]);
}
