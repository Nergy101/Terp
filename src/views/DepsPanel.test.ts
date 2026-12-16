import { describe, expect, it } from "vitest";
import { depBadge } from "@/views/DepsPanel";

describe("depBadge", () => {
  it("says installed when the tool is found", () => {
    expect(depBadge({ installed: true, required: true })).toBe("installed");
    expect(depBadge({ installed: true, required: false })).toBe("installed");
  });
  it("distinguishes required from optional when missing", () => {
    expect(depBadge({ installed: false, required: true })).toBe("not installed");
    expect(depBadge({ installed: false, required: false })).toBe("not installed (optional)");
  });
});
