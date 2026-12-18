//! Keyboard-shortcut labels for the current platform: "⌘K" on macOS, "Ctrl+K" elsewhere.
import {
  formatShortcut,
  normalizeShortcutKey,
  shortcutDefinition,
  type ShortcutBindings,
} from "@/lib/shortcuts";

export function shortcutLabel(key: string, platform?: string): string {
  return formatShortcut({ key: normalizeShortcutKey(key), mod: true }, platform);
}

export function shortcutLabelFor(id: string, bindings: ShortcutBindings): string {
  const definition = shortcutDefinition(id);
  return definition ? formatShortcut(bindings[id] ?? definition.defaultBinding) : id;
}
