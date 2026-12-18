import { GRIDS, ICON_PALETTES, type GridId, type IconPalette, type IconPaletteId } from "./terpData";

export function colorFor(pal: IconPalette, ch: string, x: number, y: number): string | null {
  if (ch === ".") return null;
  if (pal.mode === "onebit-dark") {
    // white on black: walls/mound solid, roof + water dithered, door/window knocked out
    if ("ko".includes(ch)) return "#000000";
    if ("rbB".includes(ch)) return (x + y) % 2 === 0 ? "#ffffff" : null;
    return "#ffffff";
  }
  if (pal.mode === "onebit") {
    const ink = "#111111";
    const paper = "#ffffff";
    if ("wsMy*S".includes(ch)) return paper;
    if (ch === "b") return (x + y) % 2 === 0 ? ink : null; // dithered water
    return ink;
  }
  return pal.colors[ch] ?? null;
}

/** Pixel art only stays crisp at whole-number scales of the 16 px grid: 16, 32, 48, 64 … (never below 16). */
export function snapSize(size: number): number {
  return Math.max(16, Math.round(size / 16) * 16);
}

export interface TerpMarkProps {
  /** Which scene/grid to draw. Default "calm". */
  scene?: GridId;
  /** Icon palette (see THEME_ICON for the theme pairing). Default "default". */
  palette?: IconPaletteId;
  /** Rendered size in CSS px. Prefer multiples of the grid (16, 32, 48, 64…) so pixels stay square. */
  size?: number;
  shape?: "squircle" | "circle" | "none";
  /** Inset in % of the tile (0 = full-bleed). The Delft icon uses 12. */
  padding?: number;
  title?: string;
  className?: string;
}

/** The Terp pixel mark. Pure SVG, crisp at any integer scale. */
export function TerpMark({
  scene = "calm",
  palette = "default",
  size = 32,
  shape = "squircle",
  padding = 0,
  title = "Terp",
  className,
}: TerpMarkProps) {
  size = snapSize(size);
  const grid = GRIDS[scene];
  const pal = ICON_PALETTES[palette];
  const n = grid.length;
  const cell = (100 - 2 * padding) / n;
  const rects: JSX.Element[] = [];
  grid.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const fill = colorFor(pal, ch, x, y);
      if (fill)
        rects.push(
          <rect
            key={`${x}-${y}`}
            x={padding + x * cell}
            y={padding + y * cell}
            width={cell + 0.05}
            height={cell + 0.05}
            fill={fill}
          />,
        );
    });
  });
  const radius = shape === "squircle" ? "22.5%" : shape === "circle" ? "50%" : 0;
  return (
    <span
      className={className}
      style={{
        display: "inline-block",
        width: size,
        height: size,
        lineHeight: 0,
        borderRadius: radius,
        overflow: "hidden",
        background: shape === "none" ? "transparent" : pal.bg,
        flex: "none",
      }}
    >
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        shapeRendering="crispEdges"
        role="img"
        aria-label={title}
      >
        {rects}
      </svg>
    </span>
  );
}
