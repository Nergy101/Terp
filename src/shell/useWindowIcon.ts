//! Mirrors the workspace scene in the app icon: the taskbar icon on Windows and Linux, the Dock icon on macOS.
import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { SceneId } from "@/brand";
import { api } from "@/lib/tauri";
import { isMacPlatform } from "@/lib/platform";
import { useTerp, type WindowIconStyle } from "@/store";

const SCENE_ICONS = import.meta.glob("../assets/terp/terp-*-128.png", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;
const DOCK_ICONS = import.meta.glob("../assets/terp-dock/terp-*-512.png", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

function iconUrl(scene: SceneId, style: WindowIconStyle): string | undefined {
  return SCENE_ICONS[`../assets/terp/terp-${style === "delft" ? "delft" : scene}-128.png`];
}

/** The larger icon the Dock shows; "Delft" (the bundled mark) has none, so the app falls back to its own. */
function dockIconUrl(scene: SceneId, style: WindowIconStyle): string | undefined {
  return style === "delft" ? undefined : DOCK_ICONS[`../assets/terp-dock/terp-${scene}-512.png`];
}

async function pngBytes(url: string): Promise<Uint8Array> {
  return new Uint8Array(await (await fetch(url)).arrayBuffer());
}

export function useWindowIcon(scene: SceneId) {
  const style = useTerp((s) => s.windowIcon);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const apply = async () => {
      if (isMacPlatform()) {
        const url = dockIconUrl(scene, style);
        await api.setAppIcon(url ? Array.from(await pngBytes(url)) : null);
        return;
      }
      const url = iconUrl(scene, style);
      if (url) await getCurrentWindow().setIcon(await pngBytes(url));
    };
    apply().catch(() => {
      /* the icon is decoration; keep the bundled one */
    });
  }, [scene, style]);
}
