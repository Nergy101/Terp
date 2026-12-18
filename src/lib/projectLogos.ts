//! Per-project logos: which `.ico` a project shows in the session lists.
//!
//! The backend scans a project for `.ico` files (`list_project_icons`, best
//! candidate first). The project's `logo` override picks one explicitly —
//! `""` means "none — use the agent icon" — and with no override the
//! best-scoring candidate is auto-picked.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type IconCandidate, type TerpConfig } from "@/lib/tauri";
import { useTerp } from "@/store";

/** The project that owns a session cwd: the longest project path that is a
 *  prefix of it (a session in `A/sub` belongs to `A`, never to a sibling). */
export function owningProjectPath(cwd: string | null | undefined, projectPaths: string[]): string | null {
  if (!cwd) return null;
  const owners = projectPaths.filter((p) => cwd === p || cwd.startsWith(`${p}/`));
  return owners.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** The project's logo choice: "auto" (no override), "none" (`""`), or a specific path. */
export function logoChoiceFor(cfg: TerpConfig | undefined, projectPath: string | null): string | null {
  if (!projectPath) return null;
  const logo = cfg?.projects?.[projectPath]?.logo;
  return logo === "" ? "" : (logo ?? null); // null/undefined → auto-pick
}

/** Resolve a choice + the scanned candidates to a PNG data URL (null = use the agent icon). */
export function resolveLogoDataUrl(
  choice: string | null | undefined,
  candidates: IconCandidate[] | undefined,
): string | null {
  if (choice === "") return null; // explicit "none — use the agent icon"
  if (!candidates?.length) return null;
  if (choice) {
    const picked = candidates.find((c) => c.path === choice);
    return (picked ?? candidates[0]).data_url;
  }
  return candidates[0].data_url; // auto-pick the best candidate
}

/** PNG data URL of the project logo for a session's cwd, or null when the
 *  session has no project, the project has no `.ico`, or the override is "none". */
export function useProjectLogo(cwd: string | null | undefined): string | null {
  const projects = useTerp((s) => s.projects);
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const owner = useMemo(
    () =>
      owningProjectPath(
        cwd,
        projects.map((p) => p.path),
      ),
    [cwd, projects],
  );
  const { data: icons } = useQuery({
    queryKey: ["projectIcons", owner],
    queryFn: () => api.listProjectIcons(owner!),
    enabled: !!owner,
    staleTime: 60_000,
  });
  return resolveLogoDataUrl(logoChoiceFor(cfg, owner), icons);
}
