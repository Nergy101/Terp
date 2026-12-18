//! Open a project in Focus on a given tab: Settings when the project card is clicked, Sessions when its name is.
import { useTerp } from "@/store";

export type ProjectTab = "settings" | "sessions";

export function openProject(
  project: Parameters<ReturnType<typeof useTerp.getState>["selectProject"]>[0],
  tab: ProjectTab,
) {
  const st = useTerp.getState();
  st.selectProject(project);
  st.setFocusTab(tab);
}
