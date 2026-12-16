# Handover for the next session (written 2026-12-15)

Repo: `/Users/chris/code/Terp` (was `~/code/Harbor`) · `https://github.com/Nergy101/Terp` (public, new) · branch `brand/terp`, pushed, **not merged to `main`** (`main` on the new repo still holds the old Harbor-era code, no tags pushed).
Version is reset to **0.1.0** (package.json, package-lock, Cargo.toml/lock, tauri.conf.json). CHANGELOG has only an "Unreleased" note; `scripts/release.sh 0.1.0` replaces it. **No release made yet.**
Pronouns for the user: they/them. Commit/push/release only when asked. Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Sigrid hook can't run (no Sigrid system for this project; ask for customer/system, don't use Cito's).

## What is done on `brand/terp`
Terp brand from `~/Downloads/terp-brand-handover.zip` (PROMPT.md/HANDOVER.md): icons, `themes.css` (9 themes; Graphite/Paper unchanged), Settings theme grid + window-icon choice, xterm theme from tokens, `ThemedMark`/`EmptyState`/`Lockup`, scene-as-status (`useWorkspaceScene`, `lib/busy.ts`), `useWindowIcon` (Win/Linux only), particles, theme decorations (handheld LCD/frame, delft tile/rim, 1-bit dither + status shapes), bundled JetBrains Mono, favicon, full rename Harbor→Terp (binary `terp`, `terp_lib`, id `dev.nergy.terp`, installers `terp-*`, `TerpConfig`/`useTerp`, `terp.*` localStorage keys with fallback), `migrate.rs` copies `~/.harbor`→`~/.terp` (db `harbor.db`→`terp.db`) once, updater endpoint + links → `Nergy101/Terp`. `make check` passes (tsc, build, fmt, clippy, 60 Rust + 139 JS tests).

## TODO 1 — clean up old Harbor stuff (ask before each destructive step; user asked for this)
**Do first: run the new app once** (`npm run tauri dev` in `~/code/Terp`) and confirm `~/.terp/` was created from `~/.harbor/` and sessions/config/bookmarks look right. Only then delete old data.
GitHub (`Nergy101/Harbor`, public, 6 releases, tags v0.2.0–v0.2.2, `updater` release feed, secrets `TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]`):
- Decide: archive vs delete the old repo (archive is reversible; deleting needs `gh auth refresh -s delete_repo`). Existing Harbor installs update from `.../Harbor/releases/download/updater/latest.json`, so deleting kills their update path; archive keeps it readable. Consider a last Harbor release/README note pointing at Terp.
- On the **new** repo: upload updater signing secrets (`make release-secrets`; key files are still `~/.tauri/harbor.key*`, optionally rename to `terp.key*` and update Makefile/README). Reusing the same key keeps the pubkey in `tauri.conf.json` valid.
Mac (verified existing on 2026-12-15): `/Applications/Harbor.app`; `~/.harbor` (after migration check); `~/Library/Caches/ai.mistral.harbor`; `~/Library/WebKit/ai.mistral.harbor`; `~/Library/WebKit/harbor`; `~/Library/Application Support/ai.mistral.harbor` and `.../harbor` (listed under Support; confirm paths); `~/.tauri/harbor.key*` (only after secrets moved/renamed); old Claude project dir `~/.claude/projects/-Users-chris-code-Harbor` (transcripts + memory of the old path; this handover's memory pointer lives under `-Users-chris-code-Terp`). Also remove stray `target/` leftovers if any and `dist/`.
Local git: `git tag` still has v0.2.0–v0.2.2 (Harbor-era); delete locally (`git tag -d`) so `changelog.mjs` doesn't diff from them (it uses the last `v*` tag; with none it takes full history).

## TODO 2 — continue the brand work (not yet verified/finished)
- Merge `brand/terp` → `main` (user's call), then maybe set the new repo's default/branch protections.
- Visually verify in the running app: all 9 themes (Home, Settings, a terminal, notification panel, palette), Graphite/Paper identical to v0.2.2, icon sharpness (dock/taskbar 16/32 px), particles' idle CPU (Winter/Night only), 1-bit status readable (shape cues rely on `.rounded-full.bg-warn/.bg-danger` CSS; some dots only have `title`), Handheld LCD overlay (`::after` on `.card/.xterm/.shadow-overlay`) not blocking clicks/legibility, Delft rim on cards.
- Unused brand assets: only 128 px scene PNGs + `terp-delft-128.png` are bundled in `src/assets/terp`; docs README icon is `docs/terp-icon.png`.
- macOS: Dock icon stays the bundled icon; window icon API is skipped there. New identifier ⇒ notification permission prompt returns once; old app data (WebView localStorage: theme/layout) does not carry over in the packaged app.
- Quips in `src/lib/quips.ts` still have harbor-master jokes; consider Terp/terp (Frisian mound) flavour.
- README still mentions features by Harbor-era screenshots/names in places; skim once. Conversation memory path references `/Users/chris/code/Harbor` in `src-tauri/src/conversations.rs` tests only (hard-coded sample path, harmless).
- Then first release: `./scripts/release.sh 0.1.0` (needs secrets on new repo; triggers `.github/workflows/release.yml`), after confirming with the user.

## Useful facts
- Tauri dev: `npm run tauri dev` (log to scratchpad); stop only processes you started.
- Release script flow and checks: see `scripts/release.sh`; `make check` = tsc + vite build + cargo fmt/clippy/test.
- Brand rules: whole-number pixel scaling (`snapSize` in `src/brand/TerpMark.tsx`), clear space 1/8 (`ThemedMark`), only palettes from `ICON_PALETTES`.

## Update 2026-12-16 (done this session)
- Verified `~/.terp` migration in the running app (config identical, 65 projects in both DBs).
- Cleanup done with the user's OK: signing secrets uploaded to `Nergy101/Terp`; `Nergy101/Harbor` archived; deleted `/Applications/Harbor.app`, `~/.harbor`, Harbor/`ai.mistral.harbor` caches + WebKit dirs; local `v0.2.x` tags removed. Still there: `~/.tauri/harbor.key*` (used by `make release-secrets`), old Claude project dir `-Users-chris-code-Harbor`.
- Visual pass with headless Chromium + Tauri stub (scripts in the scratchpad, not in repo): found and fixed a regression — `--overlay` (dialog backdrop) was missing from all themes; Delft tile softened with a porcelain wash; Settings window-icon row no longer wraps. Dark/Light tokens verified identical to v0.2.2 by diffing the CSS variables.
- Still open: push the latest commit and merge `brand/terp` → `main`; real-window checks that a stubbed browser can't show (dock/taskbar icon sharpness, particles' idle CPU, terminal colours per theme, status shapes with live data); quips; first `release.sh 0.1.0`.
