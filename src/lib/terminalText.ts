//! Turn raw terminal output into the few readable lines that say what an agent is asking.

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|\x1b[()][A-Za-z0-9]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;
const BOX_DRAWING = /[─-╿▀-▟]/g;
const MAX_LINE_CHARS = 160;
const MAX_SUMMARY_LINES = 6;
const QUESTION_LOOKBACK_LINES = 14;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "").replace(CONTROL, "");
}

/** Readable lines: escapes and box borders removed, blank and decoration-only lines dropped, repeats collapsed. */
export function cleanLines(raw: string): string[] {
  const lines: string[] = [];
  for (const line of stripAnsi(raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n")).split("\n")) {
    const text = line.replace(BOX_DRAWING, " ").replace(/\s+/g, " ").trim();
    if (!/[\p{L}\p{N}]/u.test(text) || text === lines[lines.length - 1]) continue;
    lines.push(text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS - 1)}…` : text);
  }
  return lines;
}

/** What the agent is waiting on: the last question (with the line before it and any options after), else the last few lines. */
export function summarizeQuestion(raw: string): string[] {
  const lines = cleanLines(raw);
  const recent = lines.slice(-QUESTION_LOOKBACK_LINES);
  const asked = recent.map((l) => l.includes("?")).lastIndexOf(true);
  const picked = asked === -1 ? lines.slice(-4) : recent.slice(Math.max(0, asked - 1));
  return picked.slice(0, MAX_SUMMARY_LINES);
}
