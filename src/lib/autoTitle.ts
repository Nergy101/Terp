//! Deciding which sessions get an automatic title, and tidying what the agent answers.
import { isRunningAgent } from "@/lib/agents";
import type { AgentSession } from "@/lib/tauri";

/** A session must have run this long, and be quiet this long, so its screen says what it is about. */
export const MIN_AGE_MS = 20_000;
export const MIN_QUIET_MS = 6_000;
/** Less text than this on screen says nothing yet. */
export const MIN_SCREEN_CHARS = 80;
const MAX_TITLE_CHARS = 48;
/** Goals Terp writes itself — safe to replace; anything else was chosen by you or by the prompt. */
const AUTO_GOAL = /^(resumed|fork of last) /;

export function needsAutoTitle(
  session: Pick<AgentSession, "cli" | "status" | "goal" | "started_at" | "last_output_at">,
  nowMs: number,
): boolean {
  const untitled = !session.goal?.trim() || AUTO_GOAL.test(session.goal);
  return (
    isRunningAgent(session) &&
    untitled &&
    nowMs - session.started_at * 1000 >= MIN_AGE_MS &&
    nowMs - session.last_output_at >= MIN_QUIET_MS
  );
}

/** One short line: no quotes, markdown or trailing punctuation; null when nothing usable is left. */
export function cleanTitle(answer: string | null): string | null {
  const line =
    (answer ?? "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  const title = line.replace(/^[#>*\-\s"'`]+|[\s"'`.*:;,]+$/g, "");
  if (!title) return null;
  return title.length > MAX_TITLE_CHARS ? `${title.slice(0, MAX_TITLE_CHARS - 1)}…` : title;
}
