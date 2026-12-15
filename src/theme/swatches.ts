//! Per-theme swatch colors (bg / panel / accent) for the Settings theme picker,
//! mirrored from src/theme/themes.css so each theme can be previewed without
//! switching to it. Keep in sync with themes.css when themes change.
import type { ThemeId } from "@/brand/terpData";

export const THEME_SWATCH: Record<ThemeId, { bg: string; panel: string; accent: string }> = {
  dark: { bg: "#09090b", panel: "#18181b", accent: "#22d3ee" },
  light: { bg: "#f6f6f7", panel: "#ffffff", accent: "#0891b2" },
  delft: { bg: "#f7f5ef", panel: "#ffffff", accent: "#1e3a8a" },
  handheld: { bg: "#0f380f", panel: "#174417", accent: "#d4e157" },
  "onebit-light": { bg: "#ffffff", panel: "#ffffff", accent: "#000000" },
  "onebit-dark": { bg: "#000000", panel: "#000000", accent: "#ffffff" },
  sunset: { bg: "#fff6ea", panel: "#ffffff", accent: "#e63946" },
  winter: { bg: "#f3f8fc", panel: "#ffffff", accent: "#0369a1" },
  night: { bg: "#020617", panel: "#0b1225", accent: "#fde047" },
};
