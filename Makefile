# =============================================================================
# Terp — developer task runner
#
#   make                 list every target
#   make doctor          check the toolchain (node, npm, rust, cargo, tauri)
#   make deps            install JS dependencies (npm ci)
#   make dev             run the app with hot reload (Tauri + Vite)
#   make check           everything CI checks: type-check, build, fmt, clippy, tests
#   make release VERSION=0.2.0   bump, commit, tag v0.2.0, push → GitHub Release
#
# Everything is a thin wrapper around the commands the app already uses, so CI
# (.github/workflows/build.yml) and `make` stay in step. Run make from a POSIX
# shell — git-bash on Windows, which is also what the repo's scripts use.
#
# Toolchain:
#   Node 20+                 TypeScript + Vite frontend
#   Rust stable              Cargo workspace: crates/terp-core (backend + `terp` CLI), src-tauri (terp-app)
#   Tauri v2 system deps     https://v2.tauri.app/start/prerequisites/
#                            (Linux: libwebkit2gtk-4.1-dev, libappindicator3-dev,
#                             librsvg2-dev, patchelf, pkg-config, libssl-dev)
# =============================================================================

SHELL := sh

.DEFAULT_GOAL := help

# --- tools (override on the command line: make CARGO=/path/to/cargo ...) -----
NPM   ?= npm
CARGO ?= cargo
TAURI ?= npx tauri

# --- paths -------------------------------------------------------------------
TAURI_DIR := src-tauri
DIST      := dist

# Version to release: make release VERSION=0.2.0
VERSION ?=

# Current version from package.json.
CURRENT_VERSION = $(shell node -p "require('./package.json').version" 2>/dev/null)

# =============================================================================
##@ Getting started
# =============================================================================

.PHONY: help
help: ## Show this help
	@printf '\nTerp - make targets\n'
	@awk 'BEGIN { FS = ":.*## " } \
		/^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5); next } \
		/^[a-zA-Z0-9_.-]+:.*## / { printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2 }' \
		$(MAKEFILE_LIST)
	@printf '\nCurrent version: %s\n' "$(CURRENT_VERSION)"
	@printf 'Vite dev server: http://localhost:1420\n\n'

.PHONY: doctor
doctor: ## Check the local toolchain (node, npm, rustc, cargo, tauri cli)
	@for tool in node npm rustc cargo; do \
		if command -v $$tool >/dev/null 2>&1; then \
			printf '%-12s %s\n' "$$tool" "$$($$tool --version 2>&1 | head -1)"; \
		else \
			printf '%-12s %s\n' "$$tool" "MISSING"; \
		fi; \
	done
	@printf '%-12s %s\n' tauri-cli "$$(npx --no-install tauri --version 2>/dev/null || echo 'MISSING (run make deps)')"
	@printf '%-12s %s\n' platform "$$(rustc -vV 2>/dev/null | sed -n 's/^host: //p')"
	@printf '%-12s %s\n' version "$(CURRENT_VERSION)"

.PHONY: deps
deps: ## Install JS dependencies (npm ci — locked)
	$(NPM) ci

.PHONY: deps-update
deps-update: ## Install/refresh JS dependencies without the lockfile
	$(NPM) install

# =============================================================================
##@ Development
# =============================================================================

.PHONY: dev
dev: ## Run the app with hot reload (Tauri window + Vite on :1420)
	$(NPM) run tauri dev

.PHONY: dev-web
dev-web: ## Run only the frontend in a browser (no Tauri shell) on :1420
	$(NPM) run dev

.PHONY: preview
preview: build ## Serve the production frontend build locally
	$(NPM) run preview

# =============================================================================
##@ Code checks & tests
# =============================================================================

.PHONY: typecheck
typecheck: ## TypeScript type-check only (tsc --noEmit)
	npx tsc --noEmit

.PHONY: build
build: ## Type-check + build the frontend to dist/ (what CI's frontend job runs)
	$(NPM) run build

.PHONY: lint
lint: ## cargo clippy (whole workspace) with warnings denied (what CI's rust job runs)
	$(CARGO) clippy --workspace --all-targets -- -D warnings

.PHONY: fmt
fmt: ## Format Rust sources (cargo fmt)
	$(CARGO) fmt --all

.PHONY: fmt-check
fmt-check: ## Check Rust formatting without writing (what CI runs)
	$(CARGO) fmt --all --check

.PHONY: test
test: ## Run the Rust tests (terp-core + terp-app)
	$(CARGO) test --workspace

.PHONY: lint-web
lint-web: ## Run ESLint on frontend sources and scripts (what CI's frontend job runs)
	$(NPM) run lint

.PHONY: fmt-web-check
fmt-web-check: ## Check frontend formatting with Prettier (what CI's frontend job runs)
	$(NPM) run fmt:check

.PHONY: test-web
test-web: ## Run the frontend unit tests (vitest)
	$(NPM) run test

.PHONY: test-headless
test-headless: ## Run the headless browser regression tests
	$(NPM) run test:headless

.PHONY: check
check: ## Everything CI checks: frontend build/lint/fmt/tests, fmt, clippy, Rust tests
	$(MAKE) --no-print-directory typecheck
	$(MAKE) --no-print-directory build
	$(MAKE) --no-print-directory lint-web
	$(MAKE) --no-print-directory fmt-web-check
	$(MAKE) --no-print-directory test-web
	$(MAKE) --no-print-directory test-headless
	$(MAKE) --no-print-directory fmt-check
	$(MAKE) --no-print-directory lint
	$(MAKE) --no-print-directory test
	@echo "All checks passed, including headless UI regression tests."

.PHONY: fix
fix: ## Auto-fix what can be fixed: cargo fmt + clippy --fix
	$(CARGO) fmt --all
	$(CARGO) clippy --workspace --fix --allow-dirty --allow-no-vcs

# =============================================================================
##@ Building
# =============================================================================

.PHONY: cli
cli: ## Build the terp command-line tool and stage it as a bundled sidecar
	./scripts/build-cli.sh

.PHONY: app
app: cli ## Production Tauri build + installers for the current OS, with the terp CLI inside (slow)
	$(NPM) run tauri build -- --config src-tauri/tauri.bundle.conf.json

.PHONY: artifacts
artifacts: ## List built installers under target/*/release/bundle
	@find target -maxdepth 4 \
		\( -name '*.msi' -o -name '*.exe' -o -name '*.dmg' -o -name '*.AppImage' -o -name '*.deb' -o -name '*.rpm' \) \
		-print 2>/dev/null | grep -v '/debug/' || echo "No installers yet - run 'make app'."

.PHONY: clean
clean: ## Remove build output (dist, Rust target)
	rm -rf $(DIST) target
	find . -maxdepth 1 -name '*.tsbuildinfo' -delete

.PHONY: distclean
distclean: clean ## clean + remove node_modules
	rm -rf node_modules

# =============================================================================
##@ Releasing
# =============================================================================

.PHONY: version
version: ## Print the current version (from package.json)
	@echo "$(CURRENT_VERSION)"

.PHONY: release
release: ## Cut a release: make release VERSION=0.2.0
	@if [ -z "$(VERSION)" ]; then \
		echo "Usage: make release VERSION=0.2.0   (or: make release-bump BUMP=patch|minor|major)" >&2; \
		exit 1; \
	fi
	./scripts/release.sh "$(VERSION)"

.PHONY: release-bump
release-bump: ## Release the next patch/minor/major: make release-bump BUMP=minor
	@test -n "$(BUMP)" || { echo "Usage: make release-bump BUMP=patch|minor|major" >&2; exit 1; }
	./scripts/release.sh --bump "$(BUMP)"

.PHONY: release-dry
release-dry: ## Preview a release without changing anything: make release-dry VERSION=0.2.0
	@test -n "$(VERSION)" || { echo "Usage: make release-dry VERSION=0.2.0" >&2; exit 1; }
	./scripts/release.sh "$(VERSION)" --dry-run

.PHONY: release-secrets
release-secrets: ## Upload the updater signing key (~/.tauri/harbor.key) to GitHub Actions secrets
	@test -f $(HOME)/.tauri/harbor.key || { echo "Missing $(HOME)/.tauri/harbor.key - see README -> Updater signing keys" >&2; exit 1; }
	@test -f $(HOME)/.tauri/harbor.key.password || { echo "Missing $(HOME)/.tauri/harbor.key.password" >&2; exit 1; }
	gh secret set TAURI_SIGNING_PRIVATE_KEY < $(HOME)/.tauri/harbor.key
	gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < $(HOME)/.tauri/harbor.key.password
	@echo "Updater signing secrets uploaded to GitHub Actions."

.PHONY: changelog
changelog: ## Preview the CHANGELOG.md entry for a release: make changelog VERSION=0.1.4
	@test -n "$(VERSION)" || { echo "Usage: make changelog VERSION=0.1.4" >&2; exit 1; }
	@node scripts/changelog.mjs --print "$(VERSION)"

.PHONY: release-tags
release-tags: ## List released tags (newest first)
	@git tag --sort=-v:refname | grep '^v' | sed -n '1,20p' || echo "No release tags yet."

.PHONY: release-notes
release-notes: ## Show commits since the last release tag
	@prev="$$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)"; \
	if [ -n "$$prev" ]; then git log --oneline "$$prev..HEAD" | sed -n '1,40p'; else git log --oneline | sed -n '1,40p'; fi
