//! Keyboard shortcuts cheatsheet, generated from the central registry (`?` to open).
import { useTerp } from "@/store";
import { Keyboard, X } from "@/shell/icons";
import { formatShortcut, SHORTCUT_DEFINITIONS } from "@/lib/shortcuts";

const GROUP_ORDER = ["Navigation", "Planning", "Sessions", "Attention", "Terminals"];

const HOME_CARD_ROWS: [string, string][] = [
  ["Fix / Merge", "Per-PR buttons on the Pull requests card — agent fix, then squash-merge"],
  [
    "Fix dependabot / renovate PRs",
    "Header buttons on the Pull requests card — one agent session per folder root",
  ],
  ["Ask agent which to remove", "Worktrees card — reviews stale worktrees per folder"],
];

export function Cheatsheet() {
  const { cheatsheetOpen, setCheatsheetOpen, shortcutBindings } = useTerp();
  if (!cheatsheetOpen) return null;

  const bindingFor = (id: string) =>
    shortcutBindings[id] ?? SHORTCUT_DEFINITIONS.find((definition) => definition.id === id)!.defaultBinding;
  const groups = GROUP_ORDER.map((group) => ({
    group,
    definitions: SHORTCUT_DEFINITIONS.filter(
      (definition) => definition.group === group && definition.cheatsheet !== false,
    ),
  })).filter((group) => group.definitions.length > 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-center justify-center p-4"
      onClick={() => setCheatsheetOpen(false)}
    >
      <div
        className="w-[650px] max-w-full max-h-[85vh] overflow-y-auto bg-panel border border-border-strong rounded-[10px] shadow-overlay p-4"
        onClick={(event) => event.stopPropagation()}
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
          {groups.map(({ group, definitions }) => (
            <div key={group}>
              <div className="text-[12px] uppercase tracking-[0.07em] text-faint font-semibold mb-1.5">
                {group}
              </div>
              <div className="divide-y divide-border/60">
                {definitions.map((definition) => {
                  const isTabRange = definition.id === "session-tab-1";
                  const keys = isTabRange
                    ? `${formatShortcut(bindingFor("session-tab-1"))} … ${formatShortcut(bindingFor("session-tab-9"))}`
                    : formatShortcut(bindingFor(definition.id));
                  const label = isTabRange ? "Jump to session tab N" : definition.label;
                  return (
                    <div key={definition.id} className="flex items-center gap-3 py-1.5 text-[14px]">
                      <kbd className="mono text-[13px] text-accent bg-panel2 border border-border rounded-sm px-1.5 py-0.5 min-w-[92px] text-center shrink-0">
                        {keys}
                      </kbd>
                      <span className="text-muted">{label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <div>
            <div className="text-[12px] uppercase tracking-[0.07em] text-faint font-semibold mb-1.5">
              Home cards
            </div>
            <div className="divide-y divide-border/60">
              {HOME_CARD_ROWS.map(([keys, label]) => (
                <div key={keys} className="flex items-center gap-3 py-1.5 text-[14px]">
                  <kbd className="mono text-[13px] text-accent bg-panel2 border border-border rounded-sm px-1.5 py-0.5 min-w-[92px] text-center shrink-0">
                    {keys}
                  </kbd>
                  <span className="text-muted">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-4 text-[12.5px] text-dim">
          Press <span className="mono text-text2">?</span> outside a text field, or change bindings in
          Settings → Keyboard.
        </div>
      </div>
    </div>
  );
}
