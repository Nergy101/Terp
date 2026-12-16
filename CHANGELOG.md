# Changelog

All notable changes to Terp (formerly Harbor) are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); Terp
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-16

First release of Terp, the successor to Harbor (Harbor's history stays in the old repository).

### Added

- **`terp` command line**: `status`, `ls`, `open`, `new` (optionally in a new worktree), `attach`, `send`, `wait`, `kill`, `prompt`, `doctor` and shell completions. It ships inside the app (Settings → Command line → Install) and as a standalone download.
- Animated Terp mark, loaders and states (working, finished, storm, update, quiet) across the app; Settings → Ambient motion turns them off, and the system's reduced-motion setting always wins.
- System tray icon with a status line, and a taskbar overlay on Windows while an agent needs you.
- Installer art for the DMG, NSIS and MSI installers; web, social and README assets.
- Documentation website (`website/`, Docusaurus) with a deploy workflow for GitHub Pages.

### Changed

- "Needs you" detection now runs in the Rust core, so alerts and the tray keep working with the window hidden; the UI only listens.
- The Rust backend is a Cargo workspace: `crates/terp-core` (library and the `terp` CLI) and `src-tauri` (the `terp-app` desktop shell). Build output is in the repo-root `target/`.
- A second launch of Terp now focuses the running window instead of starting another.
