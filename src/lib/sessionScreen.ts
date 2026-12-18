//! What a session shows on screen right now, and short agent-written summaries of it.
import { api } from "@/lib/tauri";
import { renderScreenLines } from "@/lib/screenText";
import { summarizeQuestion } from "@/lib/terminalText";

const TAIL_BYTES = 64 * 1024;
const LINES_FOR_AGENT = 40;

function decodeBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** The readable lines of the session's terminal; empty when it is gone or silent. */
export async function readScreenLines(sessionId: number): Promise<string[]> {
  try {
    const output = await api.sessionOutput(sessionId);
    if (!output) return [];
    const tail: Uint8Array[] = [];
    let bytes = 0;
    for (const chunk of [...output.chunks].reverse()) {
      const data = decodeBase64(chunk.b64);
      tail.unshift(data);
      bytes += data.length;
      if (bytes >= TAIL_BYTES) break;
    }
    return await renderScreenLines(tail);
  } catch {
    return [];
  }
}

/** Instant, offline summary of the question: the question line and its options straight from the screen. */
export function quickQuestion(screenLines: string[]): string[] {
  return summarizeQuestion(screenLines.join("\n"));
}

/** Ask `agent` (run headlessly) for a short summary of the screen; null when it can't or won't. */
export async function agentSummary(
  agent: string,
  kind: "question" | "title",
  screenLines: string[],
): Promise<string | null> {
  if (screenLines.length === 0) return null;
  try {
    return await api.summarizeTerminal(agent, kind, screenLines.slice(-LINES_FOR_AGENT).join("\n"));
  } catch {
    return null;
  }
}
