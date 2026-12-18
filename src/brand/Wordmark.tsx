/** "Terp" wordmark: JetBrains Mono ExtraBold (800), tracking -5%, followed by a roof-orange block cursor. */
export function Wordmark({
  size = 24,
  color = "rgb(var(--text-rgb))",
  cursor = "#F97316",
}: {
  size?: number;
  color?: string;
  cursor?: string;
}) {
  return (
    <span
      aria-label="Terp"
      style={{
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        fontWeight: 800,
        fontSize: size,
        letterSpacing: "-0.05em",
        lineHeight: 1,
        color,
        display: "inline-flex",
        alignItems: "flex-end",
        gap: Math.round(size * 0.08),
      }}
    >
      Terp
      <span
        aria-hidden="true"
        style={{
          display: "inline-block",
          width: Math.round(size * 0.5),
          height: Math.round(size * 0.62),
          marginBottom: Math.round(size * 0.06),
          background: cursor,
        }}
      />
    </span>
  );
}

/** Icon + wordmark lockup: icon is 1.4 x the wordmark size. */
import { TerpMark } from "./TerpMark";
import type { IconPaletteId, SceneId } from "./terpData";
export function Lockup({
  size = 24,
  palette = "default",
  scene = "calm",
  padding = 0,
}: {
  size?: number;
  palette?: IconPaletteId;
  scene?: SceneId;
  padding?: number;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.35) }}>
      <TerpMark
        size={Math.round((size * 1.4) / 16) * 16 || 16}
        palette={palette}
        scene={scene}
        padding={padding}
      />
      <Wordmark size={size} />
    </span>
  );
}
