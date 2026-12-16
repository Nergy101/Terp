//! Themed loaders: the splash (theme icon + per-theme progress) and the 16/32 px windmill for actions.
import { AnimatedMark, GRIDS, THEME_ICON, type ThemeId } from "@/brand";
import { useAnimate } from "@/shell/useAnimate";
import { useTerp } from "@/store";

/** Three dots that appear one by one. */
export function LoadingDots() {
  return (
    <span aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className="ld-dot" style={{ animationDelay: `${i * 0.25}s` }}>
          .
        </span>
      ))}
    </span>
  );
}

/** Per-theme indeterminate progress. */
export function ThemeProgress({ theme }: { theme: ThemeId }) {
  if (theme === "delft")
    return (
      <div className="ld-tiles" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className="ld-flip ld-tile" style={{ animationDelay: `${i * 0.18}s` }} />
        ))}
      </div>
    );
  if (theme === "onebit-light" || theme === "onebit-dark")
    return (
      <div className="ld-bar ld-bar--onebit" aria-hidden="true">
        <div className="ld-pole" />
      </div>
    );
  if (theme === "handheld")
    return (
      <div className="ld-handheld" aria-hidden="true">
        <span className="ld-blink">NOW LOADING</span>
        <div className="ld-bar ld-bar--handheld">
          <div className="ld-fill" />
        </div>
      </div>
    );
  return (
    <div className="ld-bar" aria-hidden="true">
      <div className="ld-fill" />
    </div>
  );
}

/**
 * variant="splash": the theme's own icon (bobbing, rippling) + label + progress. Mount it after a 400 ms delay.
 * variant="action": the windmill with turning sails, for buttons (16 px) and toasts (32 px).
 */
export function TerpLoader({
  variant = "action",
  size,
  label,
}: {
  variant?: "splash" | "action";
  size?: number;
  label?: string;
}) {
  const theme = useTerp((s) => s.theme);
  const animate = useAnimate();
  const icon = THEME_ICON[theme];
  if (variant === "action")
    return (
      <AnimatedMark
        grid={GRIDS.windmill}
        palette={icon.palette}
        size={size ?? 16}
        animate={animate}
        title={label ?? "Working"}
      />
    );
  return (
    <div className="ld-splash" role="status" aria-live="polite">
      <div className={animate ? "ld-bob" : undefined}>
        <AnimatedMark
          grid={GRIDS[icon.scene]}
          palette={icon.palette}
          size={size ?? 128}
          animate={animate}
          title="Terp is loading"
        />
      </div>
      {label && (
        <span className="ld-label">
          {label}
          <LoadingDots />
        </span>
      )}
      <ThemeProgress theme={theme} />
    </div>
  );
}
