//! Replay raw terminal output into a headless terminal and read back what is on screen: cursor moves,
//! redraws and colours are resolved exactly as the real terminal shows them, spacing included.
import { Terminal } from "@xterm/xterm";

const COLS = 120;
const ROWS = 50;
const SCROLLBACK = 300;

function write(term: Terminal, data: Uint8Array): Promise<void> {
  return new Promise((resolve) => term.write(data, resolve));
}

/** The non-empty lines of the rendered screen (scrollback included), top to bottom. */
export async function renderScreenLines(chunks: Uint8Array[]): Promise<string[]> {
  const term = new Terminal({ cols: COLS, rows: ROWS, scrollback: SCROLLBACK, allowProposedApi: true });
  try {
    for (const chunk of chunks) await write(term, chunk);
    const buffer = term.buffer.active;
    const lines: string[] = [];
    for (let y = 0; y < buffer.length; y++) {
      const text = buffer.getLine(y)?.translateToString(true).trim();
      if (text) lines.push(text);
    }
    return lines;
  } finally {
    term.dispose();
  }
}
