//! Whether a theme is a light or a dark one. Nine themes share two modes: Paper, Delft, 1-bit Light, Sunset and
//! Winter are light, the rest are dark. Anything that picks a foreground colour must ask this, never compare the
//! theme id with "light" (that only matches Paper and turns icons white on the other light themes).
import { THEMES, type ThemeId } from "@/brand/terpData";

export function isLightTheme(theme: ThemeId): boolean {
  return THEMES.find((t) => t.id === theme)?.mode === "light";
}
