import { describe, expect, it } from "vitest";
import { shiftEnterNewline, cmdLineKill, type KeyEventLike } from "@/lib/keys";

const key = (over: Partial<KeyEventLike> = {}): KeyEventLike => ({
  type: "keydown",
  key: "Enter",
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...over,
});

describe("shiftEnterNewline", () => {
  it("maps Shift+Enter to a line feed (next line, not send)", () => {
    expect(shiftEnterNewline(key({ shiftKey: true }))).toBe("\n");
  });

  it("lets a plain Enter through to the default handling", () => {
    expect(shiftEnterNewline(key())).toBeNull();
  });

  it("ignores keyup and non-Enter keys", () => {
    expect(shiftEnterNewline(key({ shiftKey: true, type: "keyup" }))).toBeNull();
    expect(shiftEnterNewline(key({ key: "a", shiftKey: true }))).toBeNull();
  });

  it("leaves modified Shift+Enter combos to their normal shortcuts", () => {
    expect(shiftEnterNewline(key({ shiftKey: true, metaKey: true }))).toBeNull();
    expect(shiftEnterNewline(key({ shiftKey: true, ctrlKey: true }))).toBeNull();
    expect(shiftEnterNewline(key({ shiftKey: true, altKey: true }))).toBeNull();
  });
});

describe("cmdLineKill", () => {
  it("maps ⌘Backspace (macOS delete) to Ctrl+U — clear to start of line", () => {
    expect(cmdLineKill(key({ key: "Backspace", metaKey: true }))).toBe("\x15");
  });

  it("maps ⌘Forward-Delete to Ctrl+K — clear to end of line", () => {
    expect(cmdLineKill(key({ key: "Delete", metaKey: true }))).toBe("\x0b");
  });

  it("ignores unmodified or otherwise-modified keys", () => {
    expect(cmdLineKill(key({ key: "Backspace" }))).toBeNull();
    expect(cmdLineKill(key({ key: "Backspace", metaKey: true, shiftKey: true }))).toBeNull();
    expect(cmdLineKill(key({ key: "Backspace", metaKey: true, ctrlKey: true }))).toBeNull();
    expect(cmdLineKill(key({ key: "Backspace", metaKey: true, altKey: true }))).toBeNull();
    expect(cmdLineKill(key({ key: "a", metaKey: true }))).toBeNull();
  });

  it("ignores keyup", () => {
    expect(cmdLineKill(key({ key: "Backspace", metaKey: true, type: "keyup" }))).toBeNull();
  });
});
