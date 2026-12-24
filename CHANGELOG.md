# Changelog

All notable changes to Terp (formerly Harbor) are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); Terp
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.32] - 2026-12-24

### Added

- Add split shortcut and extend notification timeout
- Search bar at the top of the main page

## [0.1.31] - 2026-12-19

### Added

- Rearrange activity and worktree cards

### Fixed

- Reattach fresh full-screen terminals
- Restore alternate-screen terminals

## [0.1.30] - 2026-12-19

### Fixed

- Reattach only visible terminals

## [0.1.29] - 2026-12-19

### Fixed

- Remove the hide tab button
- Close the active session with Cmd+W
- Restore terminal rendering and gate UI regressions

## [0.1.28] - 2026-12-18

### Added

- Per-agent env vars and OpenCode wheel scrolling
- Add multi-agent workflows, races and CLI

### Fixed

- Provide git identity for the workflow e2e cherry-pick

## [0.1.27] - 2026-12-18

### Added

- Add multi-agent workflows, races and CLI

## [0.1.26] - 2026-12-18

### Changed

- Remove obsolete NEXT-SESSION.md

### Fixed

- Harden backend, upgrade xterm/CI, and fix session UX

## [0.1.25] - 2026-12-18

### Added

- Configure Open with agent menus

## [0.1.24] - 2026-12-18

### Added

- Import agent sessions and add Home tutorial

## [0.1.23] - 2026-12-18

### Added

- Add agent detection and workspace onboarding

## [0.1.22] - 2026-12-18

### Added

- Add session QoL and workspace persistence

## [0.1.21] - 2026-12-18

### Added

- ⌘F quick-find project, ⌘⇧L theme picker modal, ⌘⌫/⌘⌦ line kill in terminals
- 10 QoL improvements — ⌘P project switcher, tab drag/rename/copy, recent commands, bulk worktree cleanup, ⌘⇧L theme toggle, tab filter, notification grouping, split presets

## [0.1.20] - 2026-12-17

### Added

- Pick separate light/dark themes when following the system theme

## [0.1.19] - 2026-12-17

### Added

- Show 'Watching' status for shells running polling scripts/watchers

### Changed

- Rustfmt icons.rs line wrapping

### Fixed

- Clippy needless borrow in icons.rs project-name match

## [0.1.18] - 2026-12-17

### Fixed

- Project cards show no icon when the project has no .ico

## [0.1.17] - 2026-12-17

### Added

- Project .ico logos across session lists, icon-first agent labels

### Fixed

- Home project cards show no icon when the project has no .ico

## [0.1.16] - 2026-12-17

### Added

- Notification title names the project folder ("<agent> in <project> needs attention")

## [0.1.15] - 2026-12-17

### Added

- Project logo next to notification titles

## [0.1.14] - 2026-12-17

### Fixed

- Detect polling loops and in-flight gh run list output as watching state

## [0.1.13] - 2026-12-17

### Added

- Project logos on cards, watching-state detection, watery attention blub

## [0.1.12] - 2026-12-17

### Added

- System theme option that follows the OS light/dark setting

## [0.1.11] - 2026-12-17

### Changed

- Drop duplicated 0.1.10 entry

### Fixed

- Wrap Branch card action buttons instead of overflowing the panel

## [0.1.10] - 2026-12-17

### Added

- Home sessions grouped by project, with branch, worktree and goal on every row

### Changed

- Green dot on the Settings button when an update is available

## [0.1.9] - 2026-12-17

### Changed

- One release pipeline with build stage gating the release stage

### Fixed

- Keep Home mounted across mode switches; always start on Home

## [0.1.8] - 2026-12-17

### Added

- Colored chip on Settings button when an update is available

### Changed

- Cross-compile aarch64-darwin on macos-15-intel
- Build aarch64-darwin on the Intel macOS runner
- Pin aarch64-darwin to macos-15

## [0.1.7] - 2026-12-17

### Added

- Per-folder new-session buttons, hotkey hints, richer history menu

## [0.1.6] - 2026-12-16

### Added

- Dependencies panel, doctor dependency checks, docs install links; gh optional with git fallback

## [0.1.5] - 2026-12-16

### Added

- Terp list is an alias for terp ls

### Fixed

- Settings offers 'Update CLI' when the installed command is not the bundled build

## [0.1.4] - 2026-12-16

### Added

- Empty Sessions card shows the pixel banner; drop the flickering fetch spinner
- Settings section to stop collecting, export a year, or wipe; log UI usage
- Keep a local, append-only event log for the yearly Wrapped
- Download widget on the home page above 'See it in action'
- Download widget uses the wordmark, pixel scenes and the hero's dark palette
- The hero's orange button downloads the right installer directly

### Changed

- MacOS-only test build workflow (manual, publishes nothing)

## [0.1.3] - 2026-12-16

### Added

- The website's Download page has an OS and architecture picker that detects your machine and links straight to the right installer.

### Changed

- Release downloads are named OS first (`terp-<version>-macos-aarch64.dmg`, `terp-<version>-macos-aarch64-cli.tar.gz`), so each OS's files sit together on the releases page.

### Fixed

- The macOS installer downloaded from a release now shows its background art and icon layout (the release build no longer skips that step).

## [0.1.2] - 2026-12-16

### Changed

- Overview: the first tile reads "projects · worktrees" with both counts, "agents" is "agents running", and dirty and ahead/behind are one "git repos" tile.
- Installing the command line (Settings → CLI) now also puts it on your PATH: it adds the folder to your zsh, bash and fish profiles (Windows already did this). Open a new terminal afterwards.
- Settings → "Window icon" is now **App icon**, and it also changes the macOS Dock icon, at once and without a restart.
- Home: the Pull requests card, notification and top-strip details, git status and project scanning, and the agent catalog were refined.

### Fixed

- The loader's water now rises by a row while its bottom row stays blue, instead of the whole water sliding up.
- The macOS installer's background art is now included at Retina resolution and fits the window, so its bottom is no longer cut off.
- The website hero's moon rises and sets like the sun, and its stars fade in only once the sky is dark.

## [0.1.1] - 2026-12-16

### Added

- Each project has a **Settings** tab (the first tab) to use its own ticket tracker, coding agent and extra CLI args instead of its folder's.
- Project and folder cards have a tall agent tile on the left; clicking a card opens its Settings tab, clicking the project name opens its Sessions.
- Bookmarks are sorted by folder (as listed in Settings), then agent, then project name.
- Folders hide git worktrees unless the **Worktrees** checkbox is on.
- Settings has its own **CLI** section under Updates, always visible; the Settings dialog is wider with the config.toml preview on the right.
- The website's hero is animated again, its screenshots follow the light/dark mode, and they zoom on click.

### Changed

- Recent activity shows 4 rows per page.

### Fixed

- Agent icons no longer turn white in light themes or after opening the agent picker.
- Adding, editing or removing a workspace root now updates the app at once.
- Windows builds compile again (the foreground-process probe is Unix-only).

## [0.1.0] - 2026-12-16

First release of Terp, the successor to Harbor (Harbor's history stays in the old repository).

### Added

- **`terp` command line**: `status`, `ls`, `open`, `new` (optionally in a new worktree), `attach`, `send`, `wait`, `kill`, `prompt`, `doctor` and shell completions. It ships inside the app (Settings → CLI → Install) and as a standalone download.
- Animated Terp mark, loaders and states (working, finished, storm, update, quiet) across the app; Settings → Ambient motion turns them off, and the system's reduced-motion setting always wins.
- System tray icon with a status line, and a taskbar overlay on Windows while an agent needs you.
- Installer art for the DMG, NSIS and MSI installers; web, social and README assets.
- Documentation website (`website/`, Docusaurus) with a deploy workflow for GitHub Pages.

### Changed

- "Needs you" detection now runs in the Rust core, so alerts and the tray keep working with the window hidden; the UI only listens.
- The Rust backend is a Cargo workspace: `crates/terp-core` (library and the `terp` CLI) and `src-tauri` (the `terp-app` desktop shell). Build output is in the repo-root `target/`.
- A second launch of Terp now focuses the running window instead of starting another.
