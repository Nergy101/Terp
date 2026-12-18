import { describe, expect, it } from "vitest";
import { screenLooksLikeWatcher } from "@/lib/watchDetect";

describe("screenLooksLikeWatcher", () => {
  it("detects common watch commands in the tail", () => {
    expect(screenLooksLikeWatcher(["$ cargo watch -x test", "   Compiling…"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ npm run dev", "VITE ready", "watching for changes…"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ vitest --watch", "Test Suites: 1 passed"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ tail -f app.log", "line 1"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ kubectl get pods --watch", "NAME  READY"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ watch -n 2 ls", "every 2s"])).toBe(true);
    expect(screenLooksLikeWatcher(["Waiting for file changes…"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ gh run watch 12345", "Refreshing"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ gh pr checks 42 --watch", "some checks pending"])).toBe(true);
    expect(
      screenLooksLikeWatcher([
        "$ cd /Users/chris/code/apps/Muorg-projects/Muorg && for i in $(seq 1 3); do sleep 35; gh run list --repo Nergy101/Muorg --limit 5",
      ]),
    ).toBe(true);
    expect(screenLooksLikeWatcher(["$ while true; do sleep 10; curl -s ci.example.com/status; done"])).toBe(
      true,
    );
  });

  it("detects gh run list output with runs still in flight", () => {
    expect(screenLooksLikeWatcher(["completed success build main", "in_progress - test main", "---"])).toBe(
      true,
    );
    expect(screenLooksLikeWatcher(["queued - deploy main", "---"])).toBe(true);
  });

  it("detects waiting-on-CI / monitor status lines", () => {
    expect(screenLooksLikeWatcher(["Waiting for CI to pass…"])).toBe(true);
    expect(screenLooksLikeWatcher(["● Waiting for checks"])).toBe(true);
    expect(screenLooksLikeWatcher(["Checks are still pending"])).toBe(true);
    expect(screenLooksLikeWatcher(["workflow run queued"])).toBe(true);
    expect(screenLooksLikeWatcher(["Waiting for workflow to finish"])).toBe(true);
    expect(screenLooksLikeWatcher(["Monitoring deploy rollout…"])).toBe(true);
    expect(screenLooksLikeWatcher(["polling CI every 5s…"])).toBe(true);
    expect(screenLooksLikeWatcher(["$ ./poll.sh --interval 5"])).toBe(true);
  });

  it("ignores normal work output", () => {
    expect(screenLooksLikeWatcher(["$ claude", "✻ Thinking…", "editing src/lib/agents.ts"])).toBe(false);
    expect(screenLooksLikeWatcher(["$ npm test", "Tests: 42 passed"])).toBe(false);
    expect(screenLooksLikeWatcher(["All checks have passed", "✓ CI green"])).toBe(false);
    expect(screenLooksLikeWatcher([])).toBe(false);
  });

  it("ignores watcher mentions outside the screen tail", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `output line ${i}`);
    lines[0] = "$ tail -f old.log";
    expect(screenLooksLikeWatcher(lines)).toBe(false);
  });
});
