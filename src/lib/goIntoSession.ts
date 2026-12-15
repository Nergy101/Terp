//! Navigate to a running session: select its project (or folder root) and open its terminal tab.
import { sessionBelongsTo } from "@/lib/agents";
import { useTerp } from "@/store";

export function goIntoSession(session: { id: number; cwd: string }) {
  const st = useTerp.getState();
  const allPaths = st.projects.map((p) => p.path);
  const project = st.projects.find((p) => sessionBelongsTo(session.cwd, p.path, allPaths)) ?? null;
  if (project) {
    st.selectProject(project);
  } else {
    // A session outside any project (e.g. root-level worktree cleanup) belongs to the
    // configured folder root it lives in. Match cwd against known roots, never by
    // stripping a path segment — that pointed at ~/code's parent.
    const root = st.projects.find(
      (p) => session.cwd === p.root || session.cwd.startsWith(`${p.root}/`),
    )?.root;
    st.selectRoot(root ?? session.cwd);
  }
  st.setFocusSessionId(session.id);
  st.setFocusTab("sessions");
  st.setMode("focus");
}
