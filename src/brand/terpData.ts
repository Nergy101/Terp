// Generated from the Terp brand guide. Do not hand-edit pixel rows; regenerate instead.
// Grid chars: . empty · r roof · w wall · k window · o door/roof accent · g/G grass · s sheep
//             b/B water · * star · M moon · y lit window · S sail · h hull · m mill body · x mill sails

export type SceneId = "calm" | "night" | "boat" | "windmill" | "hightide" | "village";
export type GridId = SceneId | "favicon" | "detail";
export type IconPaletteId = "default" | "graphite" | "delft" | "handheld" | "onebit-light" | "onebit-dark" | "sunset" | "winter" | "night";
export type ThemeId = "dark" | "light" | "delft" | "handheld" | "onebit-light" | "onebit-dark" | "sunset" | "winter" | "night";

export interface IconPalette { bg: string; mode: "color" | "onebit" | "onebit-dark"; colors: Record<string, string>; }

export const GRIDS: Record<GridId, string[]> = {
  "calm": [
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
    ".gggggggggggggg.",
    "gGggggggggggggGg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "night": [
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
  "boat": [
    "................",
    ".......rr.......",
    "......rrrr......",
    ".....rrrrrr.....",
    "......wwww......",
    "......wkww......",
    "......wwow......",
    "....ggwwowgg.S..",
    "...ggggggggggSS.",
    "..gssggggggggSSS",
    "bbbgggggggggbhhh",
    "bBbbggggggggbbBb",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "windmill": [
    "................",
    ".x...x.rr.......",
    "..x.x.rrrr......",
    "...o.rrrrrr.....",
    "..xmx.wwww......",
    ".x.m.xwkww......",
    "...m..wwow......",
    "...mggwwowgg....",
    "...gggggggggg...",
    "..gssggggggggg..",
    ".gggggggggggggg.",
    "gGggggggggggggGg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "hightide": [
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
  "village": [
    "................",
    "................",
    "................",
    ".......rr.......",
    "..rr..rrrr..rr..",
    ".rrrr.wwww.rrrr.",
    ".wwww.wkow.wwww.",
    ".wkow.wwow.wwow.",
    ".gggggggggggggg.",
    "gggggggggggggggg",
    "gsggggggggggsggg",
    "gggggggggggggggg",
    "bbbbbbbbbbbbbbbb",
    "bBbbbBbbbBbbbBbb",
    "bbbbbbbbbbbbbbbb",
    "................"
  ],
  "favicon": [
    "........",
    "...rr...",
    "..rrrr..",
    "..wwow..",
    ".gggggg.",
    "gggggggg",
    "bbbbbbbb",
    "bBbbbBbb"
  ],
  "detail": [
    "........................",
    "........................",
    "................k.......",
    "..........rrrr..k.......",
    ".........rrrrrr.........",
    "........rrrrrrrr........",
    ".......rrrrrrrrrr.......",
    "......rrrrrrrrrrrr......",
    "........wwwwwwww........",
    "........wkkwwwww........",
    "........wkkwwoow........",
    "........wwwwwoow........",
    "........wwwwwoow........",
    ".......gwwwwwoowg.......",
    ".....ggGggggggGgggg.....",
    "...gssGggggggGggggggG...",
    ".gggssggggggGggggssGggg.",
    "ggggGggggggGgggggssggggg",
    "gggGggggggGggggggGgggggg",
    "bbbbBbbbbbBbbbbbBbbbbbBb",
    "bbBbbbbbBbbbbbBbbbbbBbbb",
    "BbbbbbBbbbbbBbbbbbBbbbbb",
    "bbbbBbbbbbBbbbbbBbbbbbBb",
    "........................"
  ]
};

export const ICON_PALETTES: Record<IconPaletteId, IconPalette> = {
  "default": {
    "bg": "#0b1f2a",
    "mode": "color",
    "colors": {
      "r": "#f97316",
      "w": "#f7f5ef",
      "k": "#0b1f2a",
      "o": "#f97316",
      "g": "#4ade80",
      "G": "#22a35a",
      "s": "#ffffff",
      "b": "#3b82f6",
      "B": "#93c5fd",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  },
  "graphite": {
    "bg": "#09090b",
    "mode": "color",
    "colors": {
      "r": "#22d3ee",
      "w": "#f4f4f5",
      "k": "#09090b",
      "o": "#22d3ee",
      "g": "#52525b",
      "G": "#3f3f46",
      "s": "#e4e4e7",
      "b": "#06b6d4",
      "B": "#67e8f9",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  },
  "delft": {
    "bg": "#f7f5ef",
    "mode": "color",
    "colors": {
      "r": "#1e3a8a",
      "w": "#c7d0ea",
      "k": "#1e3a8a",
      "o": "#1e3a8a",
      "g": "#1e3a8a",
      "G": "#16296a",
      "s": "#93a5d6",
      "b": "#93a5d6",
      "B": "#1e3a8a",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  },
  "handheld": {
    "bg": "#9bbc0f",
    "mode": "color",
    "colors": {
      "r": "#0f380f",
      "w": "#8bac0f",
      "k": "#0f380f",
      "o": "#0f380f",
      "g": "#306230",
      "G": "#0f380f",
      "s": "#9bbc0f",
      "b": "#0f380f",
      "B": "#306230",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  },
  "onebit-light": {
    "bg": "#e7e5dd",
    "mode": "onebit",
    "colors": {}
  },
  "onebit-dark": {
    "bg": "#000000",
    "mode": "onebit-dark",
    "colors": {}
  },
  "sunset": {
    "bg": "#ffcf99",
    "mode": "color",
    "colors": {
      "r": "#e63946",
      "w": "#fff1dc",
      "k": "#3d2352",
      "o": "#e63946",
      "g": "#6b8e4e",
      "G": "#4a6b35",
      "s": "#ffffff",
      "b": "#5b4b8a",
      "B": "#ff9e7a",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  },
  "winter": {
    "bg": "#cfe3f3",
    "mode": "color",
    "colors": {
      "r": "#f97316",
      "w": "#f7f5ef",
      "k": "#0c1e2e",
      "o": "#f97316",
      "g": "#f8fafc",
      "G": "#cbd5e1",
      "s": "#94a3b8",
      "b": "#7fb8e0",
      "B": "#e0f2fe",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  },
  "night": {
    "bg": "#020617",
    "mode": "color",
    "colors": {
      "r": "#c2410c",
      "w": "#cbd5e1",
      "k": "#020617",
      "o": "#c2410c",
      "g": "#166534",
      "G": "#14532d",
      "s": "#e2e8f0",
      "b": "#1e3a8a",
      "B": "#3b82f6",
      "*": "#fde047",
      "M": "#fef3c7",
      "y": "#fde047",
      "S": "#ffffff",
      "h": "#7c2d12",
      "m": "#f7f5ef",
      "x": "#f7f5ef"
    }
  }
};

/** Which icon each theme pairs with. dark/light = the Default theme = primary full-bleed icon. */
export const THEME_ICON: Record<ThemeId, { palette: IconPaletteId; scene: SceneId; padding: number }> = {
  "dark": {
    "palette": "default",
    "scene": "calm",
    "padding": 0
  },
  "light": {
    "palette": "default",
    "scene": "calm",
    "padding": 0
  },
  "delft": {
    "palette": "delft",
    "scene": "calm",
    "padding": 12
  },
  "handheld": {
    "palette": "handheld",
    "scene": "calm",
    "padding": 0
  },
  "onebit-light": {
    "palette": "onebit-light",
    "scene": "calm",
    "padding": 0
  },
  "onebit-dark": {
    "palette": "onebit-dark",
    "scene": "calm",
    "padding": 0
  },
  "sunset": {
    "palette": "sunset",
    "scene": "calm",
    "padding": 0
  },
  "winter": {
    "palette": "winter",
    "scene": "calm",
    "padding": 0
  },
  "night": {
    "palette": "night",
    "scene": "night",
    "padding": 0
  }
};

export const THEMES: { id: ThemeId; name: string; mode: "dark" | "light"; note: string }[] = [
  {
    "id": "dark",
    "name": "Graphite",
    "mode": "dark",
    "note": "Default dark. Exactly the tokens in src/theme/graphite.css today."
  },
  {
    "id": "light",
    "name": "Paper",
    "mode": "light",
    "note": "Default light. Exactly the tokens in src/theme/graphite.css today."
  },
  {
    "id": "delft",
    "name": "Delft",
    "mode": "light",
    "note": "Blue on porcelain, with tiled backgrounds, a double plate rim and little tulips. Pairs with the Delft squircle icon."
  },
  {
    "id": "handheld",
    "name": "Handheld",
    "mode": "dark",
    "note": "Four greens on a dot-matrix LCD, with RPG text boxes, pixel hearts and an A button."
  },
  {
    "id": "onebit-light",
    "name": "1-bit Light",
    "mode": "light",
    "note": "Black ink on white paper. Greys are faked with dither patterns, as on a classic 1-bit Mac."
  },
  {
    "id": "onebit-dark",
    "name": "1-bit Dark",
    "mode": "dark",
    "note": "White phosphor on black. The same dither tricks, inverted."
  },
  {
    "id": "sunset",
    "name": "Sunset",
    "mode": "light",
    "note": "Warm peach light with a red roof accent."
  },
  {
    "id": "winter",
    "name": "Winter",
    "mode": "light",
    "note": "Frost: icy white surfaces with a cold blue accent and snow drifting down the window."
  },
  {
    "id": "night",
    "name": "Night",
    "mode": "dark",
    "note": "Deep night with one lit window and fireflies drifting about. Yellow means \"needs you\"."
  }
];

export const BRAND = { roof: "#F97316", navy: "#0B1F2A", cream: "#F7F5EF", delft: "#1E3A8A" } as const;
