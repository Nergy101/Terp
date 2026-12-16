// Generated from the Terp brand guide (Assets → States). Don't hand-edit pixel rows.
// Extra grid chars: U sun · C/c cloud · R rain · L lightning · p pole · f flag · q ghost house · V sparkle
import type { IconPaletteId } from "./terpData";

export type StateId = "clean" | "storm" | "update" | "finished" | "empty" | "quiet";

export const STATE_GRIDS: Record<StateId, string[]> = {
  "clean": [
    "................",
    ".UU....rr.......",
    "UUUU..rrrr......",
    "UUUU.rrrrrr.....",
    ".UU...wwww..pff.",
    "......wkww..pf..",
    "......wwow..p...",
    "....ggwwowggp...",
    "...gggggggggg...",
    "..gssggggggggg..",
    ".gggggggggggggg.",
    "gGggggggggggggGg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "storm": [
    "CCCcCCC..CCCCcCC",
    ".CCCCC.rr.CCCC..",
    "R..L..rrrr..R..R",
    "...L.rrrrrr..R..",
    "R.L...wwww.R....",
    "..L.R.wkww....R.",
    ".R....wwow..R...",
    "...BggwwowggB...",
    "bbbbgggggggggbbb",
    "bBbbbggggggggbBb",
    "bbbbbbbbbbbbbbbb",
    "bBbbBbbbBbbbBbbB",
    "bbbbbbbbbbbbbbbb",
    "bbbbbbbbbbbbbbbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "update": [
    "................",
    ".......rr.......",
    "......rrrr......",
    ".....rrrrrr.....",
    "......wwww......",
    "......wkww......",
    "......wwow......",
    "....ggwwowgg....",
    "...gggggggggg...",
    "..gssggggggggg..",
    "bbbggggggggggbbb",
    "bBbbggggggggbbBb",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "finished": [
    "..........*.....",
    ".......rr...MM..",
    "..*...rrrr..MM..",
    ".....rrrrrr.....",
    "......wwww......",
    "......wyww....*.",
    "...*..wwow......",
    "....ggwwowgg....",
    "...gggggggggg...",
    ".*gssggggggggg..",
    ".gggggggggggggg.",
    "gGggggggggggggGg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "empty": [
    "................",
    ".......qq.......",
    "......qqqq......",
    ".....qqqqqq.....",
    "......qqqq......",
    "......qqqq..pff.",
    "......qqqq..pf..",
    "....ggqqqqggp...",
    "...gggggggggg...",
    "..gssggggggggg..",
    ".gggggggggggggg.",
    "gGggggggggggggGg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "quiet": [
    "..........*.....",
    ".......rr...MM..",
    "..*...rrrr..MM..",
    ".....rrrrrr.....",
    "......wwww......",
    "......wkww....*.",
    "...*..wwow......",
    "....ggwwowgg....",
    "...gggggggggg...",
    ".*gssggggggggg..",
    ".gggggggggggggg.",
    "gGggggggggggggGg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ]
};

/** Background override per state (null = the palette's own background). */
export const STATE_BG: Record<StateId, string | null> = {
  "clean": "#7cc8f0",
  "storm": "#1e293b",
  "update": "#0b1f2a",
  "finished": null,
  "empty": "#0b1f2a",
  "quiet": null
};

export const STATE_PALETTE: Record<StateId, IconPaletteId> = {
  "clean": "default",
  "storm": "default",
  "update": "default",
  "finished": "night",
  "empty": "default",
  "quiet": "night"
};

/** Extra moving parts per state (see AnimatedMark). */
export const STATE_EXTRAS: Record<StateId, ("boat" | "lightup")[]> = { clean: [], storm: [], update: ["boat"], finished: ["lightup"], empty: [], quiet: [] };

/** Colours for the extra chars, merged under every palette. */
export const EXTRA_COLORS: Record<string, string> = {
  "U": "#fde047",
  "C": "#94a3b8",
  "c": "#cbd5e1",
  "q": "#1f3a4d",
  "R": "#93c5fd",
  "L": "#fde047",
  "p": "#a1a1aa",
  "f": "#f97316",
  "V": "#fef08a",
  "d": "#2563eb",
  "n": "#1e3a8a"
};

export const STATE_META: Record<StateId, { title: string; description: string; where: string }> = {
  "clean": {
    "title": "All clean",
    "description": "Every repo committed and pushed, no agent waiting. The sun's out and the flag's up.",
    "where": "Empty 'Needs attention' card, Home header"
  },
  "storm": {
    "title": "Error",
    "description": "A push failed, a merge conflicted, an agent crashed. Rain, lightning, and the water's over the mound.",
    "where": "Error toasts, failed-action dialogs, crash screen"
  },
  "update": {
    "title": "Update available",
    "description": "A boat sails in carrying the new version.",
    "where": "Updates panel, update notification"
  },
  "finished": {
    "title": "Agent finished",
    "description": "The lantern in the window lights up with a little sparkle: your agent is done.",
    "where": "'Agent finished' toast and notification"
  },
  "empty": {
    "title": "No repos yet",
    "description": "An empty mound with the ghost of a house still to be built, and a little flag staked out: add your first root.",
    "where": "First run, empty Folders card"
  },
  "quiet": {
    "title": "No sessions",
    "description": "A quiet night: stars, moon, nobody working.",
    "where": "Empty Sessions list"
  }
};
