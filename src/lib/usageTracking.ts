//! Logs how Terp is used (views, theme, palette, cheatsheet) for the yearly Wrapped.
//! Watches the UI store from the outside, so no component has to know about it.
import { trackEvent } from "@/lib/tauri";
import { useTerp, type Theme } from "@/store";

export interface UsageSnapshot {
  view: string;
  theme: Theme;
  paletteOpen: boolean;
  cheatsheetOpen: boolean;
}

export interface UsageEvent {
  kind: "view_visit" | "theme_change" | "palette_opened" | "cheatsheet_opened";
  meta?: Record<string, string>;
}

/** The view you are looking at: Home, or the Focus tab that is open. */
export function currentView(state: { mode: string; focusTab: string }): string {
  return state.mode === "home" ? "home" : state.focusTab;
}

/** What to log when the UI goes from `before` to `after`. */
export function usageEvents(before: UsageSnapshot, after: UsageSnapshot): UsageEvent[] {
  const events: UsageEvent[] = [];
  if (after.view !== before.view) events.push({ kind: "view_visit", meta: { view: after.view } });
  if (after.theme !== before.theme) events.push({ kind: "theme_change", meta: { theme: after.theme } });
  if (after.paletteOpen && !before.paletteOpen) events.push({ kind: "palette_opened" });
  if (after.cheatsheetOpen && !before.cheatsheetOpen) events.push({ kind: "cheatsheet_opened" });
  return events;
}

function snapshot(): UsageSnapshot {
  const st = useTerp.getState();
  return {
    view: currentView(st),
    theme: st.theme,
    paletteOpen: st.paletteOpen,
    cheatsheetOpen: st.cheatsheetOpen,
  };
}

/** Log the starting view and theme, then every change after that. */
export function startUsageTracking(): void {
  let last = snapshot();
  trackEvent("view_visit", { view: last.view });
  trackEvent("theme_change", { theme: last.theme });
  useTerp.subscribe(() => {
    const next = snapshot();
    usageEvents(last, next).forEach((e) => trackEvent(e.kind, e.meta));
    last = next;
  });
}
