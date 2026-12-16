import { describe, expect, it } from "vitest";
import { cliButtonLabel, cliSummary } from "@/views/CliPanel";
import type { CliStatus } from "@/lib/tauri";

const base: CliStatus = {
  bundled: "/Applications/Terp.app/Contents/MacOS/terp",
  install_dir: "/home/me/.local/bin",
  installed: false,
  up_to_date: false,
  on_path: false,
};

describe("cliSummary", () => {
  it("explains a dev build without the bundled tool", () => {
    expect(cliSummary({ ...base, bundled: null })).toMatch(/no bundled command-line tool/);
  });
  it("walks from not installed to ready", () => {
    expect(cliSummary(base)).toMatch(/Not installed.*\.local\/bin/);
    expect(cliSummary({ ...base, installed: true })).toMatch(/newer version is available/);
    expect(cliSummary({ ...base, installed: true, up_to_date: true })).toMatch(/not on your PATH/);
    expect(cliSummary({ ...base, installed: true, up_to_date: true, on_path: true })).toMatch(/Try `terp`/);
  });
});

describe("cliButtonLabel", () => {
  it("offers install, then update or reinstall", () => {
    expect(cliButtonLabel(base)).toBe("Install command-line tool");
    expect(cliButtonLabel({ ...base, installed: true })).toBe("Update CLI");
    expect(cliButtonLabel({ ...base, installed: true, up_to_date: true })).toBe("Reinstall");
  });
});
