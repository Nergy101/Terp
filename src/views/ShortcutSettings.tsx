//! Keyboard shortcut remapping with conflict validation.
import { useState, type KeyboardEvent } from "react";
import { useTerp } from "@/store";
import {
  bindingFromEvent,
  findShortcutConflicts,
  formatShortcut,
  SHORTCUT_DEFINITIONS,
} from "@/lib/shortcuts";

function definitionLabel(id: string): string {
  return SHORTCUT_DEFINITIONS.find((definition) => definition.id === id)?.label ?? id;
}

export function ShortcutSettings() {
  const { shortcutBindings, setShortcutBinding, resetShortcutBinding, resetShortcuts } = useTerp();
  const [recording, setRecording] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const conflicts = findShortcutConflicts(shortcutBindings);

  const recordKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setRecording(null);
      setMessage(null);
      return;
    }
    const binding = bindingFromEvent(event);
    if (!binding) {
      setMessage("Press a non-modifier key, optionally with Cmd/Ctrl, Alt, or Shift.");
      return;
    }
    const candidate = { ...shortcutBindings, [recording]: binding };
    const nextConflicts = findShortcutConflicts(candidate);
    if (nextConflicts.length > 0) {
      const [first] = nextConflicts;
      setMessage(`Conflicts with ${first.ids.map(definitionLabel).join(" and ")}. Try another combination.`);
      return;
    }
    setShortcutBinding(recording, binding);
    setRecording(null);
    setMessage(null);
  };

  return (
    <details className="px-4 py-3 border-b border-border shrink-0">
      <summary className="cursor-pointer list-none flex items-center justify-between">
        <span className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
          Keyboard shortcuts
        </span>
        <span className="text-[12px] text-dim">
          {conflicts.length > 0 ? "conflicts need attention" : "click to remap"}
        </span>
      </summary>
      <div className="mt-3 space-y-1">
        <div className="flex items-center justify-between gap-2 mb-2">
          <p className="text-[12.5px] text-dim">
            Select a binding, then press a key combination. Escape cancels recording.
          </p>
          <button className="btn-ghost !py-1 !px-2 text-[12px] shrink-0" onClick={resetShortcuts}>
            Reset all
          </button>
        </div>
        {conflicts.length > 0 && (
          <p className="text-[12.5px] text-danger mb-2">
            {conflicts.map((conflict) => conflict.ids.map(definitionLabel).join(" ↔ ")).join("; ")}
          </p>
        )}
        {message && <p className="text-[12.5px] text-warn mb-2">{message}</p>}
        <div className="max-h-[420px] overflow-y-auto pr-1 space-y-1">
          {SHORTCUT_DEFINITIONS.map((definition) => {
            const binding = shortcutBindings[definition.id] ?? definition.defaultBinding;
            const isRecording = recording === definition.id;
            const hasConflict = conflicts.some((conflict) => conflict.ids.includes(definition.id));
            return (
              <div
                key={definition.id}
                className="flex items-center gap-2 py-1 border-b border-border/40 last:border-0"
              >
                <span className="min-w-0 flex-1 text-[13px] text-muted">
                  {definition.label}
                  <span className="ml-2 text-[11px] text-faint">{definition.scope}</span>
                </span>
                <button
                  className={`mono min-w-[110px] px-2 py-1 rounded-sm border text-[12px] text-left ${
                    isRecording
                      ? "border-accent bg-accent-soft text-accent"
                      : hasConflict
                        ? "border-danger text-danger"
                        : "border-border bg-panel2 text-text2 hover:border-accent/50"
                  }`}
                  title={isRecording ? "Press a key combination; Escape cancels" : "Click to remap"}
                  onClick={() => {
                    setRecording(isRecording ? null : definition.id);
                    setMessage(null);
                  }}
                  onKeyDown={recordKey}
                >
                  {isRecording ? "Press keys…" : formatShortcut(binding)}
                </button>
                <button
                  className="text-[11px] text-faint hover:text-text px-1"
                  title={`Reset ${definition.label}`}
                  onClick={() => {
                    resetShortcutBinding(definition.id);
                    setRecording(null);
                    setMessage(null);
                  }}
                >
                  Reset
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
