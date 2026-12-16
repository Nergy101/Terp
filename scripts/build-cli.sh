#!/usr/bin/env bash
# Build the `terp` command-line tool and put it where Tauri expects a bundled sidecar:
#   src-tauri/binaries/terp-<target-triple>[.exe]
#
#   scripts/build-cli.sh                    # for this machine
#   scripts/build-cli.sh aarch64-apple-darwin
#
# `make app` and the release workflow run this before `tauri build`, and bundle the result via
# src-tauri/tauri.bundle.conf.json (kept out of the normal config so `cargo check` needs no sidecar).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

triple="${1:-$(rustc -vV | sed -n 's/^host: //p')}"
ext=""
case "$triple" in *windows*) ext=".exe" ;; esac

cargo build --release -p terp-core --bin terp --target "$triple"

mkdir -p src-tauri/binaries
cp "target/$triple/release/terp$ext" "src-tauri/binaries/terp-$triple$ext"
echo "terp CLI for $triple -> src-tauri/binaries/terp-$triple$ext"
