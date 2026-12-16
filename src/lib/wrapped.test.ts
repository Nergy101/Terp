import { describe, expect, it } from "vitest";
import { exportFileName, sessionsStarted, totalEvents } from "./wrapped";

const counts = [
  { kind: "view_visit", count: 40 },
  { kind: "session_start", count: 7 },
];

describe("wrapped", () => {
  it("adds up every kind", () => expect(totalEvents(counts)).toBe(47));
  it("counts started sessions, zero when there are none", () => {
    expect(sessionsStarted(counts)).toBe(7);
    expect(sessionsStarted([])).toBe(0);
  });
  it("names the export after its year", () => expect(exportFileName(2027)).toBe("terp-wrapped-2027.json"));
});
