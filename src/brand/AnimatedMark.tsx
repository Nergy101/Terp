import type { CSSProperties, ReactElement } from "react";
import { ICON_PALETTES, type IconPalette, type IconPaletteId } from "./terpData";
import { colorFor, snapSize } from "./TerpMark";
import { EXTRA_COLORS } from "./terpStates";
import "./terp-anim.css";

export type MarkExtra = "sails" | "boat" | "lightup";

function lum(hex: string) {
  const v = [0, 2, 4]
    .map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

export interface AnimatedMarkProps {
  grid: string[];
  palette?: IconPaletteId;
  /** Override the palette background (states like "clean" use a day sky). */
  bg?: string | null;
  size?: number;
  animate?: boolean;
  extras?: MarkExtra[];
  radius?: string;
  title?: string;
}

/**
 * The Terp mark with moving parts, all in whole-pixel steps: water ripples + tide, lit window blinks,
 * stars twinkle, windmill sails turn, rain falls, lightning flashes, flag flaps, boat sails in, window lights up.
 * Animations come from terp-anim.css and stop for prefers-reduced-motion.
 */
export function AnimatedMark({
  grid,
  palette = "default",
  bg,
  size = 32,
  animate = true,
  extras = [],
  radius = "22.5%",
  title = "Terp",
}: AnimatedMarkProps) {
  size = snapSize(size);
  const base = ICON_PALETTES[palette];
  const pal: IconPalette = { ...base, bg: bg ?? base.bg, colors: { ...EXTRA_COLORS, ...base.colors } };
  // Windmill: keep it visible on light palettes (use roof, then window colour, when the wall colour is too faint).
  if (pal.mode === "color") {
    const w = pal.colors.w,
      r = pal.colors.r,
      k = pal.colors.k;
    const mill = contrast(w, pal.bg) >= 2.2 ? w : contrast(r, pal.bg) >= 2.5 ? r : k;
    pal.colors = { ...pal.colors, m: mill, x: mill };
  }
  const n = grid.length;
  const cs = 100 / n;
  const R = (x: number, y: number, c: string, key: string, cls?: string, style?: CSSProperties) => (
    <rect
      key={key}
      className={cls}
      style={style}
      x={x * cs}
      y={y * cs}
      width={cs + 0.04}
      height={cs + 0.04}
      fill={c}
    />
  );
  const stat: ReactElement[] = [],
    water: ReactElement[] = [],
    seabed: ReactElement[] = [],
    top: ReactElement[] = [];
  const rain: ReactElement[] = [],
    bolt: ReactElement[] = [],
    sailA: ReactElement[] = [],
    flag: ReactElement[] = [];
  const isWater = (row: string) => row.length > 0 && [...row].every((c) => c === "b" || c === "B");
  let star = 0;
  grid.forEach((row, y) => {
    if (isWater(row)) {
      for (let x = 0; x < n + 4; x++) {
        const c = colorFor(pal, row[x % n], x, y);
        if (c) water.push(R(x, y, c, `w${x}-${y}`));
      }
      // The lowest water row stays blue while the tide lifts the surface: a fixed copy of it sits underneath,
      // so the water rises by a row instead of the whole body sliding up and leaving a gap below.
      if (!isWater(grid[y + 1] ?? "")) {
        for (let x = 0; x < n; x++) {
          const c = colorFor(pal, row[x], x, y);
          if (c) seabed.push(R(x, y, c, `sb-${x}`));
        }
      }
      return;
    }
    [...row].forEach((ch, x) => {
      const c = colorFor(pal, ch, x, y);
      if (!c) return;
      const k = `${x}-${y}`;
      if (ch === "y" && animate) {
        stat.push(R(x, y, colorFor(pal, "k", x, y) ?? "#020617", "s" + k));
        if (!extras.includes("lightup")) top.push(R(x, y, c, "t" + k, "tk-win"));
      } else if (ch === "*" && animate)
        top.push(R(x, y, c, "t" + k, "tk-tw", { animationDelay: `${-star++ * 0.45}s` }));
      else if (ch === "R" && animate) {
        rain.push(R(x, y, c, "r" + k));
        rain.push(R(x, y - 2, c, "r2" + k));
      } else if (ch === "L" && animate) bolt.push(R(x, y, c, "l" + k));
      else if (ch === "x") sailA.push(R(x, y, c, "x" + k));
      else if (ch === "f" && animate) flag.push(R(x, y, c, "f" + k));
      else stat.push(R(x, y, c, "s" + k));
    });
  });
  const cvar = { ["--c" as string]: `${cs}px` } as CSSProperties;
  const sails = sailA.length > 0 || extras.includes("sails");
  const sailCol = pal.colors.x ?? "#f7f5ef";
  const windowCells: [number, number][] = [];
  grid.forEach((row, y) =>
    [...row].forEach((ch, x) => (ch === "y" || ch === "k") && windowCells.push([x, y])),
  );
  return (
    <span
      style={{
        display: "inline-block",
        width: size,
        height: size,
        lineHeight: 0,
        borderRadius: radius,
        overflow: "hidden",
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
        <rect width="100" height="100" fill={pal.bg} />
        {stat}
        {rain.length > 0 && (
          <g className="tk-rain" style={cvar}>
            {rain}
          </g>
        )}
        {bolt.length > 0 && <g className="tk-bolt">{bolt}</g>}
        {flag.length > 0 && (
          <g className="tk-flag" style={cvar}>
            {flag}
          </g>
        )}
        {sails && (
          <>
            <g className={animate ? "tk-sa" : undefined}>{sailA}</g>
            <g className={animate ? "tk-sb" : undefined} style={{ opacity: animate ? 1 : 0 }}>
              {(
                [
                  [3, 1],
                  [3, 2],
                  [1, 3],
                  [2, 3],
                  [4, 3],
                ] as const
              ).map(([x, y]) => R(x, y, sailCol, `sb${x}-${y}`))}
            </g>
            {R(3, 3, colorFor(pal, "o", 3, 3) ?? "#f97316", "hub")}
          </>
        )}
        {extras.includes("boat") && (
          <g className={animate ? "tk-boat" : undefined} style={cvar}>
            {(
              [
                [14, 7],
                [14, 8],
                [15, 8],
                [14, 9],
                [15, 9],
              ] as const
            ).map(([x, y]) => R(x, y, pal.colors.S ?? "#ffffff", `bs${x}-${y}`))}
            {[13, 14, 15].map((x) => R(x, 10, pal.colors.h ?? "#7c2d12", `bh${x}`))}
          </g>
        )}
        {extras.includes("lightup") && (
          <>
            <g className={animate ? "tk-lightup" : undefined}>
              {windowCells.map(([x, y]) => R(x, y, "#fde047", `lu${x}-${y}`))}
            </g>
            <g className={animate ? "tk-spark" : undefined} style={{ opacity: animate ? 0 : 1 }}>
              {(
                [
                  [5, 5],
                  [10, 5],
                  [4, 3],
                  [11, 3],
                ] as const
              ).map(([x, y]) => R(x, y, "#fef08a", `sp${x}-${y}`))}
            </g>
          </>
        )}
        {top}
        {animate && seabed}
        <g className={animate ? "tk-tide" : undefined} style={cvar}>
          <g
            className={animate ? "tk-wave" : undefined}
            style={{ ["--p" as string]: `${4 * cs}px` } as CSSProperties}
          >
            {water}
          </g>
        </g>
      </svg>
    </span>
  );
}
