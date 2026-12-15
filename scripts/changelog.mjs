#!/usr/bin/env node
//! Update CHANGELOG.md for a Terp release.
//!
//!   node scripts/changelog.mjs <version>       # prepend the entry for <version>
//!   node scripts/changelog.mjs --notes <version>  # print a release's notes (for GitHub)
//!
//! Collects every commit since the previous release tag (`v*`) and writes a
//! Keep-a-Changelog style section at the top of CHANGELOG.md:
//!
//!   ## [0.1.4] - 2026-01-02
//!
//!   ### Added
//!   - ...
//!   ### Changed
//!   - ...
//!   ### Fixed
//!   - ...
//!
//! Conventional prefixes (`feat:`, `fix:`, …) pick the section; anything else
//! lands under "Changed". Release-bump commits are skipped.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHANGELOG = path.join(ROOT, "CHANGELOG.md");

const HEADER = `# Changelog

All notable changes to Terp (formerly Harbor) are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); Terp
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
`;

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

/** Previous release tag before `rev` (v*), or null for the first release.
 *  Uses `rev^` so that when `rev` is itself a release tag / release commit we
 *  find the tag *before* it, not the same tag. */
function previousTag(rev = "HEAD") {
  try {
    return git(["describe", "--tags", "--abbrev=0", "--match", "v*", `${rev}^`]) || null;
  } catch {
    return null;
  }
}

/** Commits (subject lines) since the previous tag, newest last, release bumps skipped. */
function commitsSincePrev(rev = "HEAD") {
  const prev = previousTag(rev);
  const range = prev ? [`${prev}..${rev}`] : [rev];
  const out = git(["log", "--no-merges", "--pretty=format:%s", ...range]);
  return out
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !/^🔖/.test(s) && !/^chore\(release\)/i.test(s));
}

function classify(subject) {
  const m = subject.match(/^(\w+)(\([^)]*\))?(!)?:\s*(.*)$/);
  if (m) {
    const [, type, , , rest] = m;
    const t = type.toLowerCase();
    if (t === "feat") return { section: "Added", text: rest };
    if (t === "fix") return { section: "Fixed", text: rest };
    if (t === "perf") return { section: "Changed", text: `Performance: ${rest}` };
    if (["docs", "chore", "ci", "build", "refactor", "style", "test"].includes(t)) {
      return { section: "Changed", text: rest };
    }
    return { section: "Changed", text: subject };
  }
  // No conventional prefix: look for a "fix" keyword, otherwise Changed.
  if (/\bfix(es|ed)?\b/i.test(subject)) return { section: "Fixed", text: subject };
  if (/\badd(s|ed)?\b/i.test(subject) && !/\bfix/i.test(subject)) return { section: "Added", text: subject };
  return { section: "Changed", text: subject };
}

function capitalize(s) {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}

function buildEntry(version, date, rev = "HEAD") {
  const bySection = { Added: [], Changed: [], Fixed: [] };
  for (const subject of commitsSincePrev(rev)) {
    const { section, text } = classify(subject);
    bySection[section].push(`- ${capitalize(text)}`);
  }
  let body = `## [${version}] - ${date}\n`;
  for (const section of ["Added", "Changed", "Fixed"]) {
    if (bySection[section].length === 0) continue;
    body += `\n### ${section}\n\n${bySection[section].join("\n")}\n`;
  }
  if (bySection.Added.length + bySection.Changed.length + bySection.Fixed.length === 0) {
    body += "\n- (no user-facing changes)\n";
  }
  return body;
}

function spliceIntoChangelog(entry, version) {
  let existing = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, "utf8") : HEADER + "\n";
  // Ensure the header is there (first-time creation or a bare file).
  if (!/^# Changelog/m.test(existing)) existing = HEADER + "\n" + existing;
  // Drop the header + anything before the first "## [" entry.
  const firstEntry = existing.search(/^## \[/m);
  let rest = firstEntry >= 0 ? existing.slice(firstEntry) : "";
  // Remove an [Unreleased] placeholder if present.
  rest = rest.replace(/^## \[Unreleased\][^\n]*\n(?:(?!^## \[)[\s\S])*?(?=^## \[|$)/m, "");
  // Remove an existing entry for this same version (idempotent re-run).
  rest = rest.replace(
    new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\][^\\n]*\\n(?:(?!^## \\[)[\\s\\S])*?(?=^## \\[|$)`, "m"),
    "",
  );
  const headerEnd = existing.slice(0, firstEntry >= 0 ? firstEntry : existing.length).replace(/\s*$/, "");
  const header = headerEnd.length ? headerEnd : HEADER;
  const out = `${header}\n\n${entry}\n${rest.trimStart()}`.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
  fs.writeFileSync(CHANGELOG, out);
}

/** Extract the section for `version` from CHANGELOG.md (for GitHub release notes). */
function notesFor(version) {
  if (!fs.existsSync(CHANGELOG)) return "";
  const text = fs.readFileSync(CHANGELOG, "utf8");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return "";
  let end = lines.findIndex((l, i) => i > start && l.startsWith("## ["));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join("\n").trim();
}

// Arguments: [--notes] [--rev <git-ref>] [--date YYYY-MM-DD] <version>
const argv = process.argv.slice(2);
let notes = false;
let printOnly = false;
let rev = "HEAD";
let dateArg = null;
let version = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--notes") notes = true;
  else if (a === "--print") printOnly = true;
  else if (a === "--rev") rev = argv[++i];
  else if (a === "--date") dateArg = argv[++i];
  else if (a.startsWith("--")) {
    console.error(`Unknown argument: ${a}`);
    process.exit(1);
  } else version = a.replace(/^v/, "");
}
if (!version) {
  console.error("Usage: node scripts/changelog.mjs [--notes] [--rev <ref>] [--date YYYY-MM-DD] <version>");
  process.exit(1);
}

if (notes) {
  process.stdout.write(notesFor(version) + "\n");
} else if (printOnly) {
  const date = dateArg || new Date().toISOString().slice(0, 10);
  process.stdout.write(buildEntry(version, date, rev));
} else {
  const date = dateArg || new Date().toISOString().slice(0, 10);
  const entry = buildEntry(version, date, rev);
  spliceIntoChangelog(entry, version);
  console.log(`CHANGELOG.md updated: ${entry.split("\n")[0]}`);
}
