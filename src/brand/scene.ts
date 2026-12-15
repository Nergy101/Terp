import type { SceneId } from "./terpData";

export interface WorkspaceState {
  /** An agent session went quiet / is waiting for input (Terp already tracks this as "attention dots"). */
  needsInput: number;
  /** Repos that are dirty, ahead or behind ("Needs attention" on Home). */
  attentionRepos: number;
  /** Running agent sessions. */
  runningAgents: number;
  /** Scanning roots, fetching, indexing, creating worktrees… */
  busy: boolean;
}

/** Threshold for "high tide": tune to taste. */
export const HIGH_TIDE_AT = 5;

/** Scenes the user can pin in Settings (null / "auto" = follow workspace status). */
export const SCENE_CHOICES: { id: SceneId; name: string; note: string }[] = [
  { id: "calm", name: "Calm", note: "Idle — nothing needs you" },
  { id: "night", name: "Night", note: "An agent is waiting for input" },
  { id: "boat", name: "Boat", note: "An agent is running" },
  { id: "windmill", name: "Windmill", note: "Working — scanning, fetching, …" },
  { id: "hightide", name: "High tide", note: "Many repos need attention" },
  { id: "village", name: "Village", note: "The Home header scene" },
];

/**
 * One scene at a time, most urgent first:
 * night (needs you) > high tide (repos piling up) > boat (agent running) > windmill (working) > calm.
 * "village" is not a state: use it for the Home header / onboarding / About.
 */
export function sceneFor(s: WorkspaceState): SceneId {
  if (s.needsInput > 0) return "night";
  if (s.attentionRepos >= HIGH_TIDE_AT) return "hightide";
  if (s.runningAgents > 0) return "boat";
  if (s.busy) return "windmill";
  return "calm";
}
