import { useMemo } from "react";

/**
 * Snow (theme "winter") and fireflies (theme "night"). Styles + keyframes live in themes.css
 * (.terp-snow / .terp-firefly); they hide themselves in other themes and stop for prefers-reduced-motion.
 * Mount once, near the root, inside a positioned container.
 */
export function Particles({
  theme,
  count = 15,
  enabled = true,
}: {
  theme: string;
  count?: number;
  enabled?: boolean;
}) {
  const kind = theme === "winter" ? "terp-snow" : theme === "night" ? "terp-firefly" : null;
  const items = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: `${(i * 37 + 11) % 97}%`,
        top: kind === "terp-firefly" ? `${(i * 53 + 7) % 90}%` : undefined,
        animationDuration: `${5 + ((i * 7) % 6) + (kind === "terp-snow" ? 4 : 0)}s`,
        animationDelay: `${-((i * 13) % 9)}s`,
        width: kind === "terp-snow" ? 3 + (i % 4) : undefined,
        height: kind === "terp-snow" ? 3 + (i % 4) : undefined,
      })),
    [count, kind],
  );
  if (!kind || !enabled) return null;
  return (
    <div
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 0 }}
    >
      {items.map((style, i) => (
        <span key={i} className={kind} style={style} />
      ))}
    </div>
  );
}
