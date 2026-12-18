//! ⌘⇧L theme picker — small modal listing "system" plus all themes. Arrow keys
//! move the highlight and live-apply that choice; Enter commits, Esc restores
//! the preference that was active when the picker opened.
import { useEffect, useState } from "react";
import { useTerp, systemTheme, type ThemePreference } from "@/store";
import { THEMES, THEME_ICON, TerpMark } from "@/brand";
import { SunMoon, X } from "@/shell/icons";

interface Row {
  id: ThemePreference;
  name: string;
  mode: string;
  theme?: (typeof THEMES)[number];
}

// "System" (follow the OS light/dark setting) first, then every concrete theme.
const ROWS: Row[] = [
  { id: "system", name: "System", mode: "auto" },
  ...THEMES.map((t) => ({ id: t.id, name: t.name, mode: t.mode, theme: t })),
];

export function ThemePicker() {
  const { themePickerOpen, theme, themePref, setTheme, closeThemePicker } = useTerp();
  const [index, setIndex] = useState(0);

  // Start on the current preference whenever the picker opens.
  useEffect(() => {
    if (themePickerOpen) {
      const st = useTerp.getState();
      const i = st.themePref === "system" ? 0 : ROWS.findIndex((r) => r.id === st.theme);
      setIndex(i >= 0 ? i : 0);
    }
  }, [themePickerOpen]);

  // Arrow keys preview live, Enter commits, Esc reverts. Capture phase on
  // window so the keys are handled before a focused terminal (xterm) can
  // consume and stop them.
  useEffect(() => {
    if (!themePickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const next = (index + (e.key === "ArrowDown" ? 1 : -1) + ROWS.length) % ROWS.length;
        setIndex(next);
        setTheme(ROWS[next].id);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        setTheme(ROWS[index].id);
        closeThemePicker(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeThemePicker(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [themePickerOpen, index, setTheme, closeThemePicker]);

  if (!themePickerOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-start justify-center pt-[10vh] px-3"
      onClick={() => closeThemePicker(false)}
    >
      <div
        className="w-[400px] max-w-full bg-panel border border-border-strong rounded-[10px] shadow-overlay overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <span className="text-[15.5px] font-semibold text-text">Theme</span>
          <span className="text-[12.5px] text-dim">↑↓ preview · ↵ apply · esc revert</span>
          <button
            className="ml-auto text-faint hover:text-text"
            onClick={() => closeThemePicker(false)}
            title="Close (Esc)"
          >
            <X size={14} />
          </button>
        </div>
        <div className="p-1.5 max-h-[55vh] overflow-y-auto">
          {ROWS.map((r, i) => {
            const highlighted = i === index;
            const current = r.id === "system" ? themePref === "system" : theme === r.id;
            return (
              <button
                key={r.id}
                className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-sm text-left transition-colors ${
                  highlighted ? "bg-panel2 text-text" : "text-muted hover:text-text"
                }`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => {
                  setTheme(r.id);
                  closeThemePicker(true);
                }}
              >
                {r.theme ? (
                  <TerpMark
                    palette={THEME_ICON[r.theme.id].palette}
                    scene={THEME_ICON[r.theme.id].scene}
                    padding={THEME_ICON[r.theme.id].padding}
                    size={26}
                    title={r.name}
                  />
                ) : (
                  <span className="w-[26px] h-[26px] flex items-center justify-center text-faint shrink-0">
                    <SunMoon size={15} />
                  </span>
                )}
                <span className="text-[14px] font-medium">{r.name}</span>
                {r.id === "system" && (
                  <span className="text-[12px] text-dim">follows OS · {systemTheme()}</span>
                )}
                <span className="ml-auto text-[12px] uppercase tracking-wide text-faint">{r.mode}</span>
                {current && <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
