//! Keyboard shortcuts cheatsheet (`?` to open, Esc to close).
import { useTerp } from "@/store";
import { Keyboard, X } from "@/shell/icons";

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "Navigation",
    rows: [
      ["⌘K", "Command palette"],
      ["⌘P", "Quick project switcher"],
      ["⌘F", "Quick-find a project and open it in its session"],
      ["⌘,", "Open settings"],
      ["?", "Toggle this cheatsheet"],
      ["Esc", "Go Home (closes overlays first)"],
    ],
  },
  {
    title: "Planning",
    rows: [
      ["⌘⇧N", "Open the Plan tab for the selected project"],
      ["⌘⇧L", "Pick a theme (arrow keys preview, Enter applies)"],
    ],
  },
  {
    title: "Sessions / terminals",
    rows: [
      ["⌘T", "New shell — right away in the Sessions tab, else pick a folder or project"],
      ["⌘Y", "New agent — right away in the Sessions tab, else pick a folder or project"],
      ["⌘W", "Close the active session tab"],
      ["⌘1 … ⌘9", "Jump to session tab N"],
      ["⌘F", "Find in the terminal (outside terminals: quick-find a project)"],
      ["⌘C / ⌘V", "Copy selection / paste"],
      ["⌘⌫ / ⌘⌦", "Clear line before / after the cursor"],
      ["⌥-click a tab", "Show that session beside the active one (split view)"],
      ["Split / Unsplit", "Toggle two terminals side by side (Sessions header button)"],
      ["Drag a tab", "Reorder session tabs"],
      ["Double-click a tab", "Rename the session tab"],
    ],
  },
  {
    title: "Plan tab",
    rows: [["⌘↵", "Send the free-text prompt"]],
  },
  {
    title: "Home cards",
    rows: [
      ["Fix / Merge", "Per-PR buttons on the Pull requests card — agent fix, then squash-merge"],
      ["Fix dependabot / renovate PRs", "Header buttons on the Pull requests card — one agent session per folder root"],
      ["Ask agent which to remove", "Worktrees card — reviews stale worktrees per folder"],
    ],
  },
];

export function Cheatsheet() {
  const { cheatsheetOpen, setCheatsheetOpen } = useTerp();
  if (!cheatsheetOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-center justify-center p-4"
      onClick={() => setCheatsheetOpen(false)}
    >
      <div
        className="w-[560px] max-w-full max-h-[85vh] overflow-y-auto bg-panel border border-border-strong rounded-[10px] shadow-overlay p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 mb-3">
          <Keyboard size={15} className="text-accent" />
          <span className="text-[15.5px] font-semibold text-text">Keyboard shortcuts</span>
          <button
            className="ml-auto text-faint hover:text-text"
            onClick={() => setCheatsheetOpen(false)}
            title="Close (Esc)"
          >
            <X size={14} />
          </button>
        </div>
        <div className="space-y-4">
          {GROUPS.map((g) => (
            <div key={g.title}>
              <div className="text-[12px] uppercase tracking-[0.07em] text-faint font-semibold mb-1.5">
                {g.title}
              </div>
              <div className="divide-y divide-border/60">
                {g.rows.map(([keys, label]) => (
                  <div key={keys} className="flex items-center gap-3 py-1.5 text-[14px]">
                    <kbd className="mono text-[13px] text-accent bg-panel2 border border-border rounded-sm px-1.5 py-0.5 min-w-[92px] text-center shrink-0">
                      {keys}
                    </kbd>
                    <span className="text-muted">{label}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 text-[12.5px] text-dim">
          Press <span className="mono text-text2">?</span> anywhere outside a text field, or open the
          palette and search for “shortcuts”.
        </div>
      </div>
    </div>
  );
}
