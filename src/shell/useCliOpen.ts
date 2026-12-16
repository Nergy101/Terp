//! `terp open`: the CLI asks the app to show a repo; open it in Focus.
import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTerp } from "@/store";

/** The project whose folder contains `path`; the deepest one wins, so a nested repo beats its parent. */
export function projectForPath<T extends { path: string }>(projects: T[], path: string): T | undefined {
  return projects
    .filter((p) => path === p.path || path.startsWith(`${p.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

export function useCliOpen() {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const unlisten = listen<{ path: string }>("cli://open", (e) => {
      const { projects, selectProject, pushToast } = useTerp.getState();
      const project = projectForPath(projects, e.payload.path);
      if (project) selectProject(project);
      else pushToast(`${e.payload.path} isn't one of your projects yet. Add its folder in Settings.`, "info");
    });
    return () => void unlisten.then((off) => off());
  }, []);
}
