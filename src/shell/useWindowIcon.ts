//! Mirrors the workspace scene in the window/taskbar icon (Windows and Linux; the macOS dock keeps the app icon).
import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { SceneId } from "@/brand";
import { isMacPlatform } from "@/lib/platform";
import { useTerp, type WindowIconStyle } from "@/store";

const SCENE_ICONS = import.meta.glob("../assets/terp/terp-*-128.png", { query: "?url", import: "default", eager: true }) as Record<string, string>;

function iconUrl(scene: SceneId, style: WindowIconStyle): string | undefined {
  return SCENE_ICONS[`../assets/terp/terp-${style === "delft" ? "delft" : scene}-128.png`];
}

export function useWindowIcon(scene: SceneId) {
  const style = useTerp((s) => s.windowIcon);
  useEffect(() => {
    const url = iconUrl(scene, style);
    if (!url || isMacPlatform() || !("__TAURI_INTERNALS__" in window)) return;
    fetch(url)
      .then((r) => r.arrayBuffer())
      .then((bytes) => getCurrentWindow().setIcon(new Uint8Array(bytes)))
      .catch(() => {
        /* the icon is decoration; keep the bundled one */
      });
  }, [scene, style]);
}
