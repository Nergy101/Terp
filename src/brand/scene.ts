import type { SceneId } from "./terpData";

export interface WorkspaceState {
  /** An agent session went quiet / is waiting for input (Harbor already tracks this as "attention dots"). */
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
