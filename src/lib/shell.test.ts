import { describe, expect, it } from "vitest";
import { shellQuote } from "@/lib/shell";

describe("shellQuote", () => {
  it("quotes spaces and shell metacharacters", () => {
    expect(shellQuote("/tmp/a b")).toBe("'/tmp/a b'");
    expect(shellQuote("/tmp/a'; touch /tmp/pwn; '")).toBe("'/tmp/a'\"'\"'; touch /tmp/pwn; '\"'\"''");
  });
});
