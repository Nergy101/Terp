import { describe, expect, it } from "vitest";
import { formatEnvText, parseEnvText } from "./agentEnv";

describe("parseEnvText", () => {
  it("parses KEY=value lines, skipping blanks and comments", () => {
    expect(parseEnvText("A=1\n\n# comment\nB=two=2\n  C = padded  \nno-equals\n=orphan\n")).toEqual({
      A: "1",
      B: "two=2",
      C: "padded",
    });
  });

  it("round-trips through formatEnvText", () => {
    const env = { ZED: "1", ALPHA: '{"tabs":{"mode":"off"}}' };
    expect(parseEnvText(formatEnvText(env))).toEqual(env);
    expect(formatEnvText(env)).toBe('ALPHA={"tabs":{"mode":"off"}}\nZED=1');
    expect(formatEnvText(undefined)).toBe("");
    expect(formatEnvText(null)).toBe("");
  });
});
