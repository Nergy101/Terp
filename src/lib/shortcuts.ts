//! Central keyboard-shortcut registry.
//!
//! `mod` means the primary platform modifier: Cmd on macOS and Ctrl elsewhere.
//! Terminal bindings are allowed to share a combo with global bindings because
//! xterm handles the terminal binding first; all other conflicts are rejected.

import { isMacPlatform } from "@/lib/platform";

export type ShortcutScope = "global" | "sessions" | "terminal" | "plan";

export interface ShortcutBinding {
  key: string;
  /** Primary platform modifier (Cmd on macOS, Ctrl elsewhere). */
  mod?: boolean;
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export interface ShortcutDefinition {
  id: string;
  label: string;
  group: string;
  scope: ShortcutScope;
  defaultBinding: ShortcutBinding;
  /** Allow this binding while a text field has focus. */
  allowInTextField?: boolean;
  /** Set false for shortcuts that are better documented as a group. */
  cheatsheet?: boolean;
}

export type ShortcutBindings = Record<string, ShortcutBinding>;

export interface ShortcutEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export interface ShortcutConflict {
  ids: [string, string];
  binding: ShortcutBinding;
}

const MODIFIER_KEYS = new Set(["meta", "control", "ctrl", "alt", "shift", "os"]);

export function normalizeShortcutKey(key: string): string {
  const normalized = key.toLowerCase();
  if (normalized === " " || normalized === "spacebar") return "space";
  if (normalized === "esc") return "escape";
  return normalized;
}

function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(normalizeShortcutKey(key));
}

/** Convert a keyboard event into a serializable binding for the current platform. */
export function bindingFromEvent(event: ShortcutEventLike, platform?: string): ShortcutBinding | null {
  if (isModifierKey(event.key)) return null;
  const mac = isMacPlatform(platform);
  const primaryIsMeta = mac && event.metaKey;
  const primaryIsCtrl = !mac && event.ctrlKey;
  const binding: ShortcutBinding = { key: normalizeShortcutKey(event.key) };
  if (primaryIsMeta || primaryIsCtrl) binding.mod = true;
  if (event.metaKey && !primaryIsMeta) binding.meta = true;
  if (event.ctrlKey && !primaryIsCtrl) binding.ctrl = true;
  if (event.altKey) binding.alt = true;
  if (event.shiftKey) binding.shift = true;
  return binding;
}

function keyMatches(eventKey: string, bindingKey: string): boolean {
  const actual = normalizeShortcutKey(eventKey);
  const expected = normalizeShortcutKey(bindingKey);
  if (expected === "=" && actual === "+") return true;
  return actual === expected;
}

/** Match an event without allowing extra modifiers to leak through. */
export function matchesShortcut(
  event: ShortcutEventLike,
  binding: ShortcutBinding,
  platform?: string,
): boolean {
  if (!keyMatches(event.key, binding.key)) return false;
  const mac = isMacPlatform(platform);
  const expectedMeta = Boolean(binding.meta) || Boolean(binding.mod && mac);
  const expectedCtrl = Boolean(binding.ctrl) || Boolean(binding.mod && !mac);
  if (Boolean(event.metaKey) !== expectedMeta || Boolean(event.ctrlKey) !== expectedCtrl) return false;
  if (Boolean(event.altKey) !== Boolean(binding.alt)) return false;
  // ?, and + on the = key, are produced with Shift on common layouts. Their
  // printed label does not include Shift, so accept either Shift state.
  const shiftAgnostic = binding.key === "?" || binding.key === "=" || binding.key === "+";
  if (!shiftAgnostic && Boolean(event.shiftKey) !== Boolean(binding.shift)) return false;
  return true;
}

export function combosEqual(a: ShortcutBinding, b: ShortcutBinding, platform?: string): boolean {
  const mac = isMacPlatform(platform);
  const normalize = (binding: ShortcutBinding) => {
    const key = normalizeShortcutKey(binding.key);
    return {
      key: key === "+" ? "=" : key,
      meta: Boolean(binding.meta) || Boolean(binding.mod && mac),
      ctrl: Boolean(binding.ctrl) || Boolean(binding.mod && !mac),
      alt: Boolean(binding.alt),
      // Treat the printed ?, + and = combinations as equivalent for conflict
      // detection as well as for event matching.
      shift: key === "?" || key === "=" || key === "+" ? undefined : Boolean(binding.shift),
    };
  };
  const left = normalize(a);
  const right = normalize(b);
  return (
    left.key === right.key &&
    left.meta === right.meta &&
    left.ctrl === right.ctrl &&
    left.alt === right.alt &&
    left.shift === right.shift
  );
}

function keyLabel(key: string, mac: boolean): string {
  if (/^[a-z]$/.test(key)) return key.toUpperCase();
  const labels: Record<string, string> = {
    backspace: mac ? "⌫" : "Backspace",
    delete: mac ? "⌦" : "Delete",
    enter: "↵",
    escape: "Esc",
    space: "Space",
    arrowup: "↑",
    arrowdown: "↓",
    arrowleft: "←",
    arrowright: "→",
  };
  return labels[key] ?? key;
}

/** Format a binding for the current platform, using the existing cheatsheet style. */
export function formatShortcut(binding: ShortcutBinding, platform?: string): string {
  const mac = isMacPlatform(platform);
  const key = normalizeShortcutKey(binding.key);
  if (mac) {
    let prefix = "";
    if (binding.mod || binding.meta) prefix += "⌘";
    if (binding.ctrl) prefix += "⌃";
    if (binding.alt) prefix += "⌥";
    if (binding.shift && key !== "?" && key !== "=" && key !== "+") prefix += "⇧";
    return `${prefix}${keyLabel(key, true)}`;
  }
  const parts: string[] = [];
  if (binding.mod || binding.ctrl) parts.push("Ctrl");
  if (binding.meta) parts.push("Meta");
  if (binding.alt) parts.push("Alt");
  if (binding.shift && key !== "?" && key !== "=" && key !== "+") parts.push("Shift");
  parts.push(keyLabel(key, false));
  return parts.join("+");
}

const definition = (
  id: string,
  label: string,
  group: string,
  scope: ShortcutScope,
  defaultBinding: ShortcutBinding,
  options: Pick<ShortcutDefinition, "allowInTextField" | "cheatsheet"> = {},
): ShortcutDefinition => ({ id, label, group, scope, defaultBinding, ...options });

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  definition(
    "palette",
    "Command palette",
    "Navigation",
    "global",
    { key: "k", mod: true },
    { allowInTextField: true },
  ),
  definition(
    "escape",
    "Close overlay / go Home",
    "Navigation",
    "global",
    { key: "escape" },
    { allowInTextField: true },
  ),
  definition("cheatsheet", "Keyboard shortcuts", "Navigation", "global", { key: "?" }),
  definition("project-find", "Quick-find a project", "Navigation", "global", { key: "f", mod: true }),
  definition("project-switch", "Quick project switcher", "Navigation", "global", { key: "p", mod: true }),
  definition("settings", "Open settings", "Navigation", "global", { key: ",", mod: true }),
  definition("new-shell", "New shell", "Sessions", "global", { key: "t", mod: true }),
  definition("new-agent", "New agent", "Sessions", "global", { key: "y", mod: true }),
  definition("begin-work", "Begin work from Plan", "Planning", "global", {
    key: "n",
    mod: true,
    shift: true,
  }),
  definition(
    "plan-send",
    "Send the Plan prompt",
    "Planning",
    "plan",
    { key: "enter", mod: true },
    { allowInTextField: true },
  ),
  definition("theme-picker", "Pick a theme", "Planning", "global", { key: "l", mod: true, shift: true }),
  definition("attention-next", "Next session needing attention", "Attention", "global", {
    key: "]",
    mod: true,
  }),
  definition("attention-previous", "Previous session needing attention", "Attention", "global", {
    key: "[",
    mod: true,
  }),
  definition("attention-snooze", "Snooze the current attention request", "Attention", "global", {
    key: "s",
    mod: true,
    shift: true,
  }),
  definition("attention-handled", "Mark the current attention request handled", "Attention", "global", {
    key: "h",
    mod: true,
    shift: true,
  }),
  definition("session-hide", "Close the active session (stop the process)", "Sessions", "sessions", {
    key: "w",
    mod: true,
  }),
  definition("session-kill", "Kill the active session", "Sessions", "sessions", {
    key: "w",
    mod: true,
    shift: true,
  }),
  definition("session-split", "Split pane / open a tab on the right", "Sessions", "sessions", {
    key: "d",
    mod: true,
  }),
  ...Array.from({ length: 9 }, (_, index) =>
    definition(
      `session-tab-${index + 1}`,
      `Jump to session tab ${index + 1}`,
      "Sessions",
      "sessions",
      { key: String(index + 1), mod: true },
      { cheatsheet: index === 0 },
    ),
  ),
  definition("terminal-search", "Find in the terminal", "Terminals", "terminal", { key: "f", mod: true }),
  definition("terminal-clear", "Clear terminal scrollback", "Terminals", "terminal", { key: "k", mod: true }),
  definition("terminal-zoom-in", "Increase terminal font size", "Terminals", "terminal", {
    key: "=",
    mod: true,
  }),
  definition("terminal-zoom-out", "Decrease terminal font size", "Terminals", "terminal", {
    key: "-",
    mod: true,
  }),
  definition("terminal-zoom-reset", "Reset terminal font size", "Terminals", "terminal", {
    key: "0",
    mod: true,
  }),
  definition("terminal-line-kill-before", "Clear terminal line before the cursor", "Terminals", "terminal", {
    key: "backspace",
    meta: true,
  }),
  definition("terminal-line-kill-after", "Clear terminal line after the cursor", "Terminals", "terminal", {
    key: "delete",
    meta: true,
  }),
  definition("terminal-newline", "Insert a newline in the terminal", "Terminals", "terminal", {
    key: "enter",
    shift: true,
  }),
  definition("terminal-copy", "Copy the terminal selection", "Terminals", "terminal", {
    key: "c",
    mod: true,
  }),
  definition("terminal-paste", "Paste into the terminal", "Terminals", "terminal", { key: "v", mod: true }),
];

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = Object.fromEntries(
  SHORTCUT_DEFINITIONS.map((definition) => [definition.id, { ...definition.defaultBinding }]),
);

export function shortcutDefinition(id: string): ShortcutDefinition | undefined {
  return SHORTCUT_DEFINITIONS.find((definition) => definition.id === id);
}

/**
 * Global and session shortcuts share the app dispatcher, so they conflict with
 * one another. Terminal shortcuts are context-specific and may reuse a global
 * combo (for example, Cmd+F means find in a terminal and quick-find elsewhere).
 */
export function findShortcutConflicts(bindings: ShortcutBindings): ShortcutConflict[] {
  const conflicts: ShortcutConflict[] = [];
  for (let i = 0; i < SHORTCUT_DEFINITIONS.length; i++) {
    const left = SHORTCUT_DEFINITIONS[i];
    for (let j = i + 1; j < SHORTCUT_DEFINITIONS.length; j++) {
      const right = SHORTCUT_DEFINITIONS[j];
      const leftTerminal = left.scope === "terminal";
      const rightTerminal = right.scope === "terminal";
      if (leftTerminal !== rightTerminal) continue;
      const leftBinding = bindings[left.id] ?? left.defaultBinding;
      const rightBinding = bindings[right.id] ?? right.defaultBinding;
      if (combosEqual(leftBinding, rightBinding))
        conflicts.push({ ids: [left.id, right.id], binding: leftBinding });
    }
  }
  return conflicts;
}

export function resolveShortcutBindings(overrides: ShortcutBindings = {}): {
  bindings: ShortcutBindings;
  conflicts: ShortcutConflict[];
} {
  const bindings: ShortcutBindings = Object.fromEntries(
    SHORTCUT_DEFINITIONS.map((definition) => [
      definition.id,
      { ...(overrides[definition.id] ?? definition.defaultBinding) },
    ]),
  );
  return { bindings, conflicts: findShortcutConflicts(bindings) };
}

export function extractShortcutOverrides(bindings: ShortcutBindings): ShortcutBindings {
  const overrides: ShortcutBindings = {};
  for (const definition of SHORTCUT_DEFINITIONS) {
    const binding = bindings[definition.id];
    if (binding && !combosEqual(binding, definition.defaultBinding)) {
      overrides[definition.id] = { ...binding };
    }
  }
  return overrides;
}

const SHORTCUTS_KEY = "terp.shortcuts";

export function loadShortcutOverrides(): ShortcutBindings {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(SHORTCUTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const overrides: ShortcutBindings = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (!shortcutDefinition(id) || !value || typeof value !== "object") continue;
      const candidate = value as Partial<ShortcutBinding>;
      if (typeof candidate.key !== "string" || !candidate.key) continue;
      overrides[id] = {
        key: normalizeShortcutKey(candidate.key),
        ...(candidate.mod ? { mod: true } : {}),
        ...(candidate.meta ? { meta: true } : {}),
        ...(candidate.ctrl ? { ctrl: true } : {}),
        ...(candidate.alt ? { alt: true } : {}),
        ...(candidate.shift ? { shift: true } : {}),
      };
    }
    return overrides;
  } catch {
    return {};
  }
}

export function saveShortcutOverrides(overrides: ShortcutBindings): void {
  try {
    localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(overrides));
  } catch {
    // Shortcut preferences are optional; storage can be unavailable in private contexts.
  }
}

/** Whether an event carries a modifier that can belong to an app shortcut. */
export function hasShortcutModifier(event: ShortcutEventLike): boolean {
  return event.metaKey || event.ctrlKey || event.altKey;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName?.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || Boolean(element.isContentEditable);
}

export function isTerminalTarget(target: EventTarget | null): boolean {
  return Boolean((target as HTMLElement | null)?.closest?.(".xterm, .xterm-search"));
}
