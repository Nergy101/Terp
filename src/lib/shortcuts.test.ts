import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTCUT_BINDINGS,
  bindingFromEvent,
  extractShortcutOverrides,
  findShortcutConflicts,
  formatShortcut,
  hasShortcutModifier,
  matchesShortcut,
  resolveShortcutBindings,
  type ShortcutEventLike,
} from "@/lib/shortcuts";

const event = (over: Partial<ShortcutEventLike> = {}): ShortcutEventLike => ({
  key: "k",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});

describe("shortcut registry", () => {
  it("has no conflicts in the default bindings", () => {
    expect(findShortcutConflicts(DEFAULT_SHORTCUT_BINDINGS)).toEqual([]);
  });

  it("uses the primary modifier per platform", () => {
    expect(matchesShortcut(event({ metaKey: true }), { key: "k", mod: true }, "MacIntel")).toBe(true);
    expect(matchesShortcut(event({ ctrlKey: true }), { key: "k", mod: true }, "MacIntel")).toBe(false);
    expect(matchesShortcut(event({ ctrlKey: true }), { key: "k", mod: true }, "Win32")).toBe(true);
    expect(matchesShortcut(event({ metaKey: true }), { key: "k", mod: true }, "Win32")).toBe(false);
  });

  it("binds pane splitting to Cmd/Ctrl+D", () => {
    const binding = DEFAULT_SHORTCUT_BINDINGS["session-split"];
    expect(matchesShortcut(event({ key: "d", metaKey: true }), binding, "MacIntel")).toBe(true);
    expect(matchesShortcut(event({ key: "d", ctrlKey: true }), binding, "Win32")).toBe(true);
  });

  it("accepts the printed question-mark combination with Shift", () => {
    expect(matchesShortcut(event({ key: "?", shiftKey: true }), { key: "?" }, "MacIntel")).toBe(true);
  });

  it("distinguishes plain terminal text keys from modified app shortcuts", () => {
    expect(hasShortcutModifier(event({ key: "Escape" }))).toBe(false);
    expect(hasShortcutModifier(event({ key: "?", shiftKey: true }))).toBe(false);
    expect(hasShortcutModifier(event({ key: "w", metaKey: true }))).toBe(true);
  });

  it("captures and formats platform-aware bindings", () => {
    expect(bindingFromEvent(event({ metaKey: true }), "MacIntel")).toEqual({ key: "k", mod: true });
    expect(bindingFromEvent(event({ ctrlKey: true }), "Win32")).toEqual({ key: "k", mod: true });
    expect(formatShortcut({ key: "l", mod: true, shift: true }, "MacIntel")).toBe("⌘⇧L");
    expect(formatShortcut({ key: "l", mod: true, shift: true }, "Win32")).toBe("Ctrl+Shift+L");
  });

  it("preserves secondary modifiers and shifted equals layouts", () => {
    const binding = bindingFromEvent(event({ metaKey: true, ctrlKey: true }), "MacIntel");
    expect(binding).toEqual({ key: "k", mod: true, ctrl: true });
    expect(matchesShortcut(event({ metaKey: true, ctrlKey: true }), binding!, "MacIntel")).toBe(true);
    expect(
      matchesShortcut(
        event({ key: "=", metaKey: true, shiftKey: true }),
        { key: "=", mod: true },
        "MacIntel",
      ),
    ).toBe(true);
  });

  it("persists only actual overrides", () => {
    const overrides = extractShortcutOverrides({
      ...DEFAULT_SHORTCUT_BINDINGS,
      palette: { key: "x", mod: true },
    });
    expect(Object.keys(overrides)).toEqual(["palette"]);
  });

  it("rejects duplicate app bindings but allows terminal context overrides", () => {
    const conflict = resolveShortcutBindings({ palette: { key: "p", mod: true } });
    expect(conflict.conflicts.some((item) => item.ids.includes("project-switch"))).toBe(true);
    const terminalOverride = resolveShortcutBindings({ "terminal-search": { key: "t", mod: true } });
    expect(terminalOverride.conflicts).toEqual([]);
  });
});
