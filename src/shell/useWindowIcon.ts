//! Mirrors the workspace scene in the window/taskbar icon (Windows and Linux; the macOS dock keeps the app icon).
import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { SceneId } from "@/brand";
import { isMacPlatform } from "@/lib/platform";

const SCENE_ICONS = import.meta.glob("../assets/terp/terp-*-128.png", { query: "?url", import: "default", eager: true }) as Record<string, string>;

function sceneIconUrl(scene: SceneId): string | undefined {
  return SCENE_ICONS[`../assets/terp/terp-${scene}-128.png`];
}

export function useWindowIcon(scene: SceneId) {
  useEffect(() => {
    const url = sceneIconUrl(scene);
    if (!url || isMacPlatform() || !("__TAURI_INTERNALS__" in window)) return;
    fetch(url)
      .then((r) => r.arrayBuffer())
      .then((bytes) => getCurrentWindow().setIcon(new Uint8Array(bytes)))
      .catch(() => {
        /* the icon is decoration; keep the bundled one */
      });
  }, [scene]);
}
