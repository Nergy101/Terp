---
title: Terp
description: Local-first desktop app unifying your coding swarm — folders, projects, worktrees, sessions, git state and agents in one place
tags: [readme, overview, tauri, desktop]
---

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.png">
    <img alt="Terp: your calm spot above the swarm." src="docs/brand/banner-light.png" width="100%">
  </picture>
  <br /><br />
  <em>A local-first desktop app that unifies your coding swarm: every folder, repo, worktree, session and agent CLI in one place.</em>
  <br /><sub>formerly Harbor</sub>
  <br /><br />

  [![Build](https://github.com/Nergy101/Terp/actions/workflows/build.yml/badge.svg)](https://github.com/Nergy101/Terp/actions/workflows/build.yml)
  [![Latest Release](https://img.shields.io/github/v/release/Nergy101/Terp)](https://github.com/Nergy101/Terp/releases/latest)
  ![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
</div>

---

Terp is a **Tauri 2 desktop app** (React + TypeScript frontend, Rust backend) for people who
juggle many repositories and many AI coding agents at once. Point it at workspace folders
(`~/code`, `~/repos`, …); it finds the git projects inside them, keeps track of branches, dirty
state, worktrees and sessions, and gives you one keyboard-driven place to plan work, run agents
and clean up.

It runs on **macOS, Windows and Linux** — x86_64 and aarch64.

---

## Table of contents

- [Download & install](#-download--install)
- [Features](#-features)
- [Command line](#-command-line)
- [How it works](#-how-it-works)
- [Configuration](#%EF%B8%8F-configuration)
- [Building from source](#%EF%B8%8F-building-from-source)
- [Make targets](#-make-targets)
- [Releasing](#-releasing)
- [Repository layout](#-repository-layout)
- [License](#-license)

---

## ⬇️ Download & install

Grab the latest build for your platform from the [Releases page](https://github.com/Nergy101/Terp/releases/latest):

| Platform | Architectures | Files |
| -------- | ------------- | ----- |
| macOS | Apple Silicon (`aarch64`), Intel (`x86_64`) | `terp-*-macos-aarch64.dmg`, `terp-*-macos-x86_64.dmg` (updater bundle: `terp-*-macos-*.app.tar.gz`) |
| Windows | `x86_64`, ARM64 (`aarch64`) | `terp-*-windows-*-setup.exe` (NSIS), `terp-*-windows-*.msi` |
| Linux | `x86_64`, `aarch64` | `terp-*-linux-*.AppImage`, `terp-*-linux-*.deb` |

> **macOS note:** Releases are not signed with an Apple Developer certificate. If macOS says
> *"Terp.app is damaged and can't be opened"*, open **System Settings → Privacy & Security**,
> scroll to the Terp entry, and click **Open Anyway**. (Or run
> `xattr -dr com.apple.quarantine /Applications/Terp.app`.)

> **Linux AppImage:** `chmod +x terp-*.AppImage && ./terp-*.AppImage`

### First run

On first launch Terp creates `~/.terp/config.toml` and `~/.terp/terp.db` (SQLite cache + session
history). A short setup dialog lets you choose workspace folders and then take a guided tour of
the Home cards; you can skip setup and start empty. Open **Settings** (`⌘,` / `Ctrl+,`) to add,
remove or edit your workspace folders later.

### Agent CLIs

Terp doesn't bundle agents — it launches the CLIs you already have on your `PATH`:
[`claude`](https://claude.com/claude-code), [`vibe`](https://github.com/mistralai/vibe) and any
other coding agent CLI (`codex`, `gemini`, `opencode`, …), plus plain shells (`zsh`, `bash`).
Each workspace folder picks its own agent; each agent has a configurable default permission mode
(e.g. **vibe → `smart-approve`** out of the box) in **Settings → Agent modes**.

Ticket trackers use existing CLIs where possible: **GitHub** via `gh` when installed (plain-git
fallback otherwise: push + compare URL for PRs, remote-derived issue URLs), **Azure DevOps** via
`az boards` (PAT), **Linear** via an API key in `[trackers.linear] api_key` (or `LINEAR_API_KEY`).

All external tools Terp relies on (agents, `git`, `gh`, `az`, `wt`, `swrm`) are listed with install
links on the [docs site](https://nergy101.github.io/Terp/docs/dependencies); `terp doctor` and
**Settings → Dependencies** show which ones are installed on your machine.

---

## ✨ Features

- **Home** — bento overview: bookmarked projects & folders, folder chips (one-click shell in a
  folder root, bookmark icon to pin), per-folder tracker/agent config, running agents (compact rows,
  click to jump in), **Overview** stat tiles, **Needs attention** (dirty/ahead/behind repos grouped
  per folder, with *Let agent clean up*), **Recent activity** (reopen/fork past agent sessions),
  **Stacks** donut, **Quick actions** (pinned commands) and **Worktrees** (stale worktrees older
  than 2 weeks / 1 week / all, per folder, with *Ask agent which to remove*).
- **Focus** — three-pane workbench: a collapsible **Navigator** (roots → projects → worktrees,
  with a *Current* card showing where you are), center **Plan / Sessions / Diff / Board** tabs and
  a right **Context panel** (git branch, fetch/pull/push/PR, commit, worktrees, sessions, last
  commit).
- **Plan** — start work from a ticket number (Linear / Azure DevOps / GitHub) or a free-text
  prompt; spawns the folder's configured agent in a worktree for tickets, with a live ticket
  preview.
- **Workflows** — named multi-agent sequences and races defined in `~/.terp/config.toml`
  (Settings → Workflows edits them as a form). Sequences chain steps (e.g. claude implements,
  codex reviews, claude applies the review) in one worktree with a diff/screen handoff packet
  between steps; steps pause at a gate for your Continue unless set to auto-advance. Races run
  one prompt through several agents in twin worktrees for diff comparison, with keep /
  cherry-pick / discard per lane. Also drivable from the CLI: `terp workflow run|wait|cancel`.
- **Sessions** — interactive terminals (xterm) for shells and agent CLIs, one tab bar per
  folder/project, `⌘T`/`⌘W`/`⌘1–9`, history with **Reopen / Fork**, attention dots + system
  notifications when an agent goes quiet, root-level sessions scoped to folder roots.
- **Diff** — working-tree changes with per-file diffs.
- **Worktrees** — create/list/remove, and dangling ones are found across all projects.
- **Command palette** (`⌘K`) — fuzzy search over actions, projects, sessions, worktrees, board
  cards and project actions; **`?`** shows the keyboard cheatsheet.
- **Themes** — nine themes applied to the UI and terminals: dark *Graphite* (default), light
  *Paper*, *Delft*, *Handheld*, *1-bit light/dark*, *Sunset*, *Winter* and *Night* — with
  seasonal decorations (snow in Winter, fireflies at Night, reduced-motion aware). Settings
  previews each theme with its colors, and the header mark / app icon can follow the live
  workspace scene (calm, agent running, needs input, …) or a pinned one.
- **In-app updates** — Settings → Updates shows the current version, checks the GitHub release
  feed automatically when opened (*Check for updates*), reports *Up to date* or *New version
  available* with release notes, and downloads + installs the signed update in place with a
  progress bar and a *Restart now* button.
- **Optional swrm (swarmboard) integration** — off by default; when enabled shows kanban boards.

---

## ⌨️ Command line

Terp ships a `terp` command that checks on and steers your agents from any shell. Install it from
**Settings → CLI → Install command-line tool** (or grab a standalone archive from the
releases page), then:

```bash
terp                      # splash + one status line
terp status --watch       # who is running, who needs you
terp new claude --worktree fix-login --goal "Fix the login redirect"   # prints the session id
terp attach 3             # use it from this terminal; Ctrl-] lets go, it keeps running
terp wait 3 --timeout 600 # exit 0 finished · 10 needs you · 124 timeout
terp send 3 1 --enter     # answer a question
terp prompt               # shell-prompt segment (⛵2 ●1), read from a status file
terp doctor               # check the install
```

Add `--json` for scripts, `--no-color` (or `NO_COLOR`) for plain text, `--no-launch` to fail with
exit code 3 instead of starting the app. `terp new` only starts configured agents inside your
configured folders. The app listens on a user-only local socket (`~/.terp/terp.sock`), never on the
network. Full reference: the *Command line* page of the docs site (`website/`).

---

## 🧭 How it works

- **Folders are roots.** Each configured root (e.g. `~/code`) is scanned for git repos (any child
  directory with `.git`). The most specific project path owns a session's cwd, so a session in a
  worktree belongs to its project, while sessions in the root itself (like the worktree-cleanup
  agent) belong to the folder root.
- **Config is a file.** `~/.terp/config.toml` is the single source of truth — hand-editable and
  editable in Settings (also raw in the Settings editor).
- **Sessions are PTYs.** Terp uses `portable-pty`, streams output as base64 Tauri events and
  keeps each xterm mounted (hidden) so scrollback survives tab switches. Stopped/exited sessions
  close their tab.
- **Everything local.** Git commands are `git`; data lives in `~/.terp/terp.db`.

---

## ⚙️ Configuration

`~/.terp/config.toml`:

```toml
[roots."~/code"]
tracker = "linear"          # "linear" | "azure-devops" | "github" | omitted
agent = "vibe"              # agent CLI launched for this folder (claude, vibe, …)
team = "NER"                # ticket prefix / team for the tracker
args = "--model opus"       # optional extra CLI args for the agent

[roots."~/repos"]
tracker = "azure-devops"
agent = "claude"

[agent_modes]
vibe = "smart-approve"      # default passed to every vibe session (--approval-policy)
claude = "acceptEdits"      # --permission-mode (default = no flag)

[agent_env.opencode]
OPENCODE_CLI_CONFIG_CONTENT = '{"tabs":{"mode":"off"}}'  # extra env for every opencode session

[integrations]
swrm = false                # optional swarmboard kanban integration

[trackers.linear]
api_key = ""                # Linear personal API key (else LINEAR_API_KEY)
```

Per-agent mode choices offered in **Settings → Agent modes**:

| Agent | Modes (stored value) | CLI flag |
| ----- | ------------------- | -------- |
| `vibe` | default, `ask`, `accept-edits`, `smart-approve` *(built-in default)*, `auto-approve` | `--approval-policy <mode>` |
| `claude` | default, `acceptEdits`, `plan`, `auto`, `bypassPermissions`, `dontAsk`, `manual` | `--permission-mode <mode>` |
| `codex` | default, `on-request`, `never`, `full-auto`, `bypass` | `--ask-for-approval`, `--full-auto`, `--dangerously-bypass-approvals-and-sandbox` |
| `gemini` | default, `auto_edit`, `yolo`, `plan` | `--approval-mode <mode>` |
| `opencode` | default, `auto` | `--auto` |

Modes apply to every session Terp starts for that agent (spawn, resume, plan, agent tasks),
unless a folder's `args` already sets the same flag. The raw config is also editable as TOML in
Settings.

---

## 🛠️ Building from source

### Prerequisites

- [Node.js](https://nodejs.org/) (LTS, 20+ recommended) + npm
- [Rust](https://www.rust-lang.org/) (latest stable)
- [Tauri v2 system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS
  - macOS: Xcode command line tools
  - Windows: Microsoft C++ Build Tools + WebView2 (Windows 11 has it)
  - Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf pkg-config libssl-dev`

### Quick start

```bash
make doctor        # check node, npm, rustc, cargo, tauri-cli
make deps          # npm ci
make dev           # run the app with hot reload (Vite on :1420, Tauri window)
make check         # everything CI checks: tsc + vite build, cargo fmt, clippy, cargo test
make app           # production Tauri build + installer for the current OS
```

The headless UI regression tests use Playwright. Install Chromium once with
`npx playwright install chromium` before running `make check` or a local release.

Without `make` (e.g. on Windows without git-bash):

```bash
npm ci
npm run tauri dev          # development
npm run build              # tsc --noEmit && vite build
npx tauri build            # production installer for the current OS
```

The `npm run build` step is also Tauri's `beforeBuildCommand`; standalone it only builds the
frontend into `dist/`.

### After changing Rust code

```bash
make fmt           # cargo fmt
make lint          # cargo clippy -- -D warnings
make test          # cargo test (in src-tauri/)
```

---

## 📋 Make targets

Run `make` or `make help` to list them. Highlights:

| Target | What it does |
| ------ | ------------ |
| `make doctor` | Check the local toolchain (node, npm, rustc, cargo, tauri-cli) |
| `make deps` | `npm ci` |
| `make dev` | Run the app with hot reload (Tauri window + Vite on :1420) |
| `make dev-web` | Run only the frontend in a browser (no Tauri shell) |
| `make typecheck` | `tsc --noEmit` |
| `make build` | Type-check + build the frontend to `dist/` |
| `make lint` | `cargo clippy -- -D warnings` |
| `make fmt` / `make fmt-check` | Format Rust / check formatting without writing |
| `make test` | `cargo test` |
| `make test-headless` | Headless Playwright session-rendering regression tests |
| `make check` | Everything CI checks: frontend build, unit/headless tests, fmt, clippy, Rust tests |
| `make fix` | `cargo fmt` + `cargo clippy --fix` |
| `make cli` | Build the `terp` command line and stage it as a bundled sidecar |
| `make app` | Production Tauri build + installers for the current OS, with `terp` inside |
| `make artifacts` | List built installers under `src-tauri/target/*/release/bundle` |
| `make clean` / `make distclean` | Remove build output / also `node_modules` |
| `make version` | Print the current version |
| `make release VERSION=0.2.0` | Run the release script for `0.2.0` |
| `make release-bump BUMP=minor` | Release the next patch/minor/major automatically |
| `make release-dry VERSION=0.2.0` | Preview a release without changing anything |
| `make release-secrets` | Upload the updater signing key (`~/.tauri/harbor.key`) to GitHub Actions secrets |
| `make release-tags` | List released tags (newest first) |
| `make release-notes` | Commits since the last release tag |

---

## 🚀 Releasing

There is **one release pipeline** and **one release script**. Terp is a single desktop app, so a
release is one `v*` tag and one GitHub Release holding installers for every platform.

### The release script — `scripts/release.sh`

```bash
./scripts/release.sh 0.2.0            # explicit version
./scripts/release.sh --bump patch     # 0.1.0 → 0.1.1
./scripts/release.sh --bump minor     # 0.1.0 → 0.2.0
./scripts/release.sh --bump major     # 0.1.0 → 1.0.0
./scripts/release.sh 0.2.0 --dry-run  # show what would happen, change nothing
./scripts/release.sh 0.2.0 --no-push  # commit + tag locally, don't push
./scripts/release.sh --help
```

It is the single coherent "bump, tag, publish" command. In order, it:

1. Validates the version is semver (`x.y.z`, optional `-prerelease` / `+build`) and **newer** than
   the current version in `package.json` (override with `--allow-downgrade`).
2. Refuses to run on a dirty tree, warns (and asks) on a non-main branch, and refuses if the tag
   already exists locally or on `origin`.
3. Runs the pre-release checks (`npm run build`, Vitest, headless Playwright tests,
   `cargo clippy -- -D warnings`, `cargo test`) — skip with `--skip-checks`.
4. Bumps **every manifest** that carries the version:
   `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`,
   `src-tauri/Cargo.lock`.
5. Commits `🔖 chore(release): vX.Y.Z`, creates the annotated tag `vX.Y.Z`.
6. Pushes the branch and the tag to `origin` → triggers
   [`.github/workflows/release.yml`](.github/workflows/release.yml).

Options: `--bump <patch|minor|major>`, `--dry-run`, `--no-push`, `--allow-branch`,
`--allow-downgrade`, `--tag-current`, `--skip-checks`, `-h/--help`. Run it via
`make release VERSION=x.y.z`, `make release-bump BUMP=minor` or `make release-dry VERSION=x.y.z`.
`--tag-current` tags the current commit as `v<version>` without a bump commit — used for the
very first release (when the manifests already carry that version) or to re-tag.

### CHANGELOG.md

Every version bump keeps **[CHANGELOG.md](CHANGELOG.md)** up to date:
`scripts/release.sh` runs `scripts/changelog.mjs <version>` before committing, which collects
every commit since the previous release tag (`v*`) and prepends a [Keep a Changelog](https://keepachangelog.com/)-style
section:

```markdown
## [0.1.4] - 2026-01-02

### Added
- …
### Changed
- …
### Fixed
- …
```

Conventional commit prefixes pick the section (`feat:` → Added, `fix:` → Fixed, anything else
→ Changed); `🔖 chore(release): …` bump commits are skipped. The bumps are committed together
(`🔖 chore(release): vX.Y.Z`), so the CHANGELOG always matches the tag.

The release workflow uses the same section as the **GitHub Release body**
(`node scripts/changelog.mjs --notes <version>`), plus a link to CHANGELOG.md and a compare
link against the previous tag:

```bash
node scripts/changelog.mjs 0.1.4            # prepend the entry for 0.1.4
node scripts/changelog.mjs --notes 0.1.4    # print 0.1.4's release notes
node scripts/changelog.mjs --rev v0.1.3 --date 2026-12-14 0.1.3   # backfill an old tag
```

### The release workflow — `.github/workflows/release.yml`

On a `v*` tag (or `workflow_dispatch` with a `version` input, which publishes without tagging):

1. **version** — reads the version from the tag (or input); semver pre-release suffixes
   (`1.0.0-rc.1`) are published as a GitHub *pre-release*.
2. **desktop** — builds the Tauri bundle on a six-entry matrix:

   | Runner | Rust target | Artifact name |
   | ------ | ----------- | ------------- |
   | `macos-latest` (arm64) | `aarch64-apple-darwin` | `aarch64-darwin` |
   | `macos-15-intel` | `x86_64-apple-darwin` | `x86_64-darwin` |
   | `windows-latest` | `x86_64-pc-windows-msvc` | `x86_64-windows` |
   | `windows-11-arm` | `aarch64-pc-windows-msvc` | `aarch64-windows` |
   | `ubuntu-22.04` | `x86_64-unknown-linux-gnu` | `x86_64-linux` |
   | `ubuntu-22.04-arm` | `aarch64-unknown-linux-gnu` | `aarch64-linux` |

   Each job sets the version from the tag in the manifests before building (no dependency on a
   committed bump) and uploads its installers as `terp-<version>-<artifact>`.
3. **release** — downloads every artifact, renames files to the clean public scheme
   (`terp-<version>-<os>-<arch>.<ext>`), checks that every platform produced its installers
   **and** its signed updater bundle, and creates one GitHub Release with all files.
4. **updater feed** — from the signatures Tauri wrote (`.sig`) it generates `latest.json` (one
   entry per platform: `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`, `windows-aarch64`,
   `linux-x86_64`, `linux-aarch64`) and uploads it to the stable pre-release `updater`
   (`releases/download/updater/latest.json`), which is the endpoint the app's updater polls.

Resulting release assets for version `0.2.0`:

```
terp-0.2.0-macos-aarch64.dmg              terp-0.2.0-macos-aarch64.app.tar.gz
terp-0.2.0-macos-x86_64.dmg               terp-0.2.0-macos-x86_64.app.tar.gz
terp-0.2.0-windows-x86_64-setup.exe       terp-0.2.0-windows-x86_64.msi
terp-0.2.0-windows-aarch64-setup.exe      terp-0.2.0-windows-aarch64.msi
terp-0.2.0-linux-x86_64.AppImage          terp-0.2.0-linux-x86_64.deb
terp-0.2.0-linux-aarch64.AppImage         terp-0.2.0-linux-aarch64.deb
```

### Updater signing keys

In-app updates are signed with a [Tauri minisign key](https://v2.tauri.app/plugin/updater/). The
key pair lives in `~/.tauri/` (generated with `npx tauri signer generate -w ~/.tauri/harbor.key`):

| File | What it is |
| ---- | ---------- |
| `~/.tauri/harbor.key` | private key — goes to GitHub secret `TAURI_SIGNING_PRIVATE_KEY` |
| `~/.tauri/harbor.key.password` | its password — goes to `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |
| `~/.tauri/harbor.key.pub` | public key — committed in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey` |

Upload the secrets once (requires the repo on GitHub and `gh` logged in):

```bash
make release-secrets
# or:
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/harbor.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < ~/.tauri/harbor.key.password
```

Each release build signs its updater artifacts (`bundle.createUpdaterArtifacts: true`); the
release job then writes `latest.json` and publishes it to the `updater` pre-release. The app polls
`https://github.com/Nergy101/Terp/releases/download/updater/latest.json` (configured in
`src-tauri/tauri.conf.json` → `plugins.updater.endpoints`). The capability permissions
`updater:default` and `process:allow-restart` are enabled for the main window.

> **If you lose the private key or its password**, you can no longer sign updates for existing
> installs: rotate the key in `tauri.conf.json` and ship the new public key with a manual
> install first.

### The CI workflow — `.github/workflows/build.yml`

Runs on every push to `main`, every pull request and `workflow_dispatch`:

- **frontend** — `npm ci`, headless Chromium, `npm run build`, lint/format checks, Vitest, and
  the Playwright session-rendering regression tests.
- **rust** — `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, on Linux with the
  Tauri system dependencies.
- **build** — aggregate job that fails if any of the above failed; require this check in branch
  protection.

Locally, `make check` runs the same set.

### Typical release flow

```bash
make check                           # make sure main is green
make release-dry VERSION=0.2.0       # see what will happen
make release VERSION=0.2.0           # bump → commit → tag v0.2.0 → push
# watch the Release workflow on GitHub Actions; installers land on the Releases page
```

Or `make release-bump BUMP=patch` to cut the next patch release in one step.

---

## 📁 Repository layout

```
Terp/
├── src/                        # React + TypeScript frontend
│   ├── App.tsx                 # shell, global keybinds
│   ├── main.tsx                # entry, theme applied before first paint
│   ├── index.css               # tailwind + component classes
│   ├── theme/graphite.css      # dark (Graphite) + light (Paper) CSS variables
│   ├── store/index.ts          # zustand store (selection, toasts, focus session, …)
│   ├── lib/                    # tauri command bridge, agent helpers
│   ├── palette/                # ⌘K command palette
│   ├── shell/                  # TopStrip, Navigator, Tabs, ContextPanel, BentoCard,
│   │                           # XTermView, AgentLogo, Toasts, Cheatsheet, …
│   └── views/                  # Home, HomeOverview, HomeQuickActions, HomeWorktrees,
│                               # Focus, Plan, Sessions, Diff, Board, Settings, UpdatesPanel
├── crates/terp-core/           # the backend as a library, plus the `terp` command line
│   ├── src/lib.rs              # `Core`: db + sessions + attention, shared by app and CLI
│   ├── src/config.rs           # ~/.terp/config.toml model + agent modes
│   ├── src/git.rs              # git operations + stack detection
│   ├── src/indexer.rs          # workspace scan + root watcher
│   ├── src/procs.rs            # PTY sessions, virtual screens, output listeners
│   ├── src/attention.rs        # "needs you" detection, alert policy, snooze
│   ├── src/ipc/                # local-socket server + client, protocol v1
│   ├── src/cli/                # the `terp` commands
│   ├── src/db.rs               # SQLite cache + kv (history, bookmarks, presets)
│   ├── src/begin_work.rs       # ticket → worktree → context bundle
│   └── src/adapters/           # board (swrm), tracker, vcs, worktree adapters
├── src-tauri/                  # `terp-app`: the Tauri 2 shell (thin command wrappers)
│   ├── src/sink.rs             # forwards core events to the window, tray and notifications
│   ├── src/tray.rs             # tray icon + Windows taskbar overlay
│   ├── icons/                  # app icon (anchor) — generated with `npx tauri icon`
│   ├── tauri.conf.json         # app identifier, window, bundle config
│   └── tauri.bundle.conf.json  # adds the bundled `terp` sidecar for release builds
├── website/                    # documentation site (Docusaurus)
├── scripts/
│   ├── build-cli.sh            # builds `terp` and stages it as a bundled sidecar
│   ├── release.sh              # the release & version-tagging script
│   └── changelog.mjs           # keeps CHANGELOG.md + release notes in sync
├── .github/workflows/
│   ├── build.yml               # code checks + tests (CI)
│   └── release.yml             # v* tag → builds 6 targets → GitHub Release
├── Makefile                    # developer task runner (`make help`)
├── CHANGELOG.md                # one section per release (what changed since the last tag)
└── README.md
```

---

## 📄 License

No license file yet — all rights reserved by the author until one is added.

## Credits

- Icons: [Mage Icons](https://mageicons.com) (Apache-2.0) via `@iconify-json/mage`, plus [lucide](https://lucide.dev) where Mage has no equivalent; regenerate with `node scripts/gen-mage-icons.mjs`.
- Stack and agent logos: [svgl](https://svgl.app); git host logos: [Simple Icons](https://simpleicons.org) (CC0).
