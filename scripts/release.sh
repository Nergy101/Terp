#!/usr/bin/env bash
#
# Terp release script — bump the version, commit, tag and push.
#
#   ./scripts/release.sh 0.2.0          # release version 0.2.0
#   ./scripts/release.sh --bump patch   # next patch version (0.1.0 → 0.1.1)
#   ./scripts/release.sh --bump minor   # next minor version (0.1.0 → 0.2.0)
#   ./scripts/release.sh --bump major   # next major version (0.1.0 → 1.0.0)
#
# What it does, in order:
#   1. Validates the version is semver (x.y.z, optional -prerelease / +build),
#      and is newer than the current version in package.json.
#   2. Bumps the version in every manifest that carries it:
#        package.json             (npm)
#        package-lock.json        (lockfile root entries)
#        src-tauri/tauri.conf.json (Tauri bundle version)
#        Cargo.toml               ([workspace.package] version, inherited by terp-core and terp-app)
#        Cargo.lock               (the terp-core and terp-app [[package]] entries)
#   3. Prepends CHANGELOG.md with the commits since the previous release tag
#      (scripts/changelog.mjs), then commits the bump + changelog:
#        🔖 chore(release): vX.Y.Z
#   4. Tags the commit:   vX.Y.Z   (annotated)
#   5. Pushes the commit and the tag to origin → triggers
#      .github/workflows/release.yml, which builds and publishes the
#      Windows/macOS/Linux (x86_64 + aarch64) installers as one GitHub Release.
#
# Options:
#   --bump <patch|minor|major>   Compute the next version from package.json
#   --dry-run                    Print what would happen; change nothing
#   --no-push                    Commit + tag locally, don't push
#   --allow-branch               Don't ask for confirmation on a non-main branch
#   --allow-downgrade            Permit a version lower than the current one
#   --tag-current                Tag the current commit as v<version> without a bump
#                                commit (for the very first release / re-tagging)
#   --skip-checks                Don't run the pre-release checks before bumping
#   -h, --help                   This help
#
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# ── helpers ────────────────────────────────────────────────────────────────
usage() {
  sed -n '2,/^set -euo pipefail/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

die() {
  echo "Error: $*" >&2
  exit 1
}

# Read the current version from package.json.
current_version() {
  node -p "require('./package.json').version"
}

# semver comparison: returns 0 when $1 > $2 (ignores build metadata, handles
# pre-release: 1.0.0-rc.1 < 1.0.0).
semver_gt() {
  node -e '
    const [a, b] = process.argv.slice(1);
    const cmp = (x, y) => {
      const [ac, ap] = x.split("+")[0].split("-", 2);
      const [bc, bp] = y.split("+")[0].split("-", 2);
      const an = ac.split(".").map(Number), bn = bc.split(".").map(Number);
      for (let i = 0; i < 3; i++) if (an[i] !== bn[i]) return an[i] - bn[i];
      if (ap === bp) return 0;
      if (ap === undefined) return 1; // release > pre-release
      if (bp === undefined) return -1;
      return ap < bp ? -1 : ap > bp ? 1 : 0;
    };
    process.exit(cmp(a, b) > 0 ? 0 : 1);
  ' "$1" "$2"
}

# ── arguments ──────────────────────────────────────────────────────────────
VERSION=""
BUMP=""
DRY_RUN=0
NO_PUSH=0
ALLOW_BRANCH=0
ALLOW_DOWNGRADE=0
TAG_CURRENT=0
SKIP_CHECKS=0

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage 0 ;;
    --bump)
      [ $# -ge 2 ] || die "--bump needs a value: patch, minor or major"
      BUMP="$2"; shift 2 ;;
    --bump=*) BUMP="${1#*=}"; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --no-push) NO_PUSH=1; shift ;;
    --allow-branch) ALLOW_BRANCH=1; shift ;;
    --allow-downgrade) ALLOW_DOWNGRADE=1; shift ;;
    --tag-current) TAG_CURRENT=1; shift ;;
    --skip-checks) SKIP_CHECKS=1; shift ;;
    -*) die "unknown option: $1 (try --help)" ;;
    *)
      [ -z "$VERSION" ] || die "more than one version given: '$VERSION' and '$1'"
      VERSION="$1"; shift ;;
  esac
done

CURRENT="$(current_version)"

if [ -n "$BUMP" ] && [ -n "$VERSION" ]; then
  die "give either a version or --bump, not both"
fi

if [ -n "$BUMP" ]; then
  case "$BUMP" in
    patch|minor|major)
      VERSION="$(node -e '
        const [maj, min, pat] = process.argv[1].split("+")[0].split("-")[0].split(".").map(Number);
        const b = process.argv[2];
        const next = b === "major" ? [maj + 1, 0, 0] : b === "minor" ? [maj, min + 1, 0] : [maj, min, pat + 1];
        console.log(next.join("."));
      ' "$CURRENT" "$BUMP")" ;;
    *) die "--bump must be patch, minor or major (got '$BUMP')" ;;
  esac
fi

VERSION="${VERSION#v}"   # tolerate a leading v

if [ -z "$VERSION" ]; then
  echo "Error: no version given." >&2
  echo "Usage: $0 <version> | --bump <patch|minor|major>  (see --help)" >&2
  exit 1
fi

# x.y.z with optional -prerelease and +build metadata
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$ ]]; then
  die "version must be semver, e.g. 0.2.0 or 1.0.0-rc.1 (got '$VERSION')"
fi

SAME_VERSION=0
if [ "$VERSION" = "$CURRENT" ]; then
  if [ "$TAG_CURRENT" -eq 1 ]; then
    SAME_VERSION=1
  else
    die "version is already $CURRENT (pass --tag-current to tag this commit as v$VERSION without a bump)"
  fi
fi

if [ "$SAME_VERSION" -eq 0 ] && [ "$ALLOW_DOWNGRADE" -eq 0 ]   && ! semver_gt "$VERSION" "$CURRENT"; then
  die "version $VERSION is not newer than the current $CURRENT (pass --allow-downgrade to override)"
fi

TAG="v${VERSION}"

# ── preconditions ───────────────────────────────────────────────────────────
if [ -n "$(git status --porcelain)" ]; then
  die "working tree is not clean. Commit or stash changes first."
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "main" ] && [ "$BRANCH" != "master" ] && [ "$ALLOW_BRANCH" -eq 0 ]; then
  if [ ! -t 0 ]; then
    die "not on main (currently '$BRANCH'); pass --allow-branch to proceed"
  fi
  echo "Warning: not on main branch (currently on '$BRANCH'). Continue? [y/N]" >&2
  read -r answer
  [[ "$answer" =~ ^[Yy]$ ]] || exit 1
fi

if git rev-parse -q --verify "refs/tags/${TAG}" >/dev/null; then
  die "tag $TAG already exists"
fi

if git ls-remote --exit-code --tags origin "$TAG" >/dev/null 2>&1; then
  die "tag $TAG already exists on origin"
fi

echo "Terp release: ${CURRENT} → ${VERSION}  (tag ${TAG})"

# ── pre-release checks ───────────────────────────────────────────────────────
if [ "$SKIP_CHECKS" -eq 0 ] && [ "$DRY_RUN" -eq 0 ]; then
  echo "Running pre-release checks (type-check + build + frontend tests)..."
  npm run build
  npm run test
  echo "Running headless UI regression tests..."
  npx playwright install chromium
  npm run test:headless
  echo "Checking the Rust backend..."
  cargo clippy --quiet --workspace --all-targets -- -D warnings && cargo test --quiet --workspace
fi

# ── dry run ──────────────────────────────────────────────────────────────────
if [ "$DRY_RUN" -eq 1 ]; then
  if [ "$SAME_VERSION" -eq 1 ]; then
    echo "Dry run — --tag-current: tag the current commit ${CURRENT} as ${TAG} (no bump commit)"
    echo "Then: git tag -a ${TAG}, git push origin ${BRANCH} ${TAG}"
  else
    echo "Dry run — would bump:"
    echo "  package.json              ${CURRENT} → ${VERSION}"
    echo "  package-lock.json         ${CURRENT} → ${VERSION}"
    echo "  src-tauri/tauri.conf.json ${CURRENT} → ${VERSION}"
    echo "  Cargo.toml                ${CURRENT} → ${VERSION}"
    echo "  Cargo.lock                ${CURRENT} → ${VERSION}"
    echo "  CHANGELOG.md              prepend entry (commits since previous release tag)"
    echo "Then: git commit -m '🔖 chore(release): v${VERSION}', git tag -a ${TAG}, git push origin ${BRANCH} ${TAG}"
  fi
  exit 0
fi

# ── bump manifests + commit (skipped for --tag-current) ──────────────────────
if [ "$SAME_VERSION" -eq 1 ]; then
  echo "Tagging the current commit as ${TAG} (--tag-current, no bump)..."
else
  echo "Bumping manifests to $VERSION..."

  VERSION="$VERSION" node -e '
    const fs = require("fs");
    const v = process.env.VERSION;

    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    pkg.version = v;
    fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");

    const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
    lock.version = v;
    if (lock.packages && lock.packages[""]) lock.packages[""].version = v;
    fs.writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n");

    const tauri = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
    tauri.version = v;
    fs.writeFileSync("src-tauri/tauri.conf.json", JSON.stringify(tauri, null, 2) + "\n");

    // Cargo.toml: the first `version = "..."` is [workspace.package]; terp-core and terp-app inherit it.
    const cargoPath = "Cargo.toml";
    const cargo = fs.readFileSync(cargoPath, "utf8");
    const bumped = cargo.replace(/^version = ".*"$/m, `version = "${v}"`);
    if (bumped === cargo) throw new Error("could not find the workspace version in Cargo.toml");
    fs.writeFileSync(cargoPath, bumped);

    // Cargo.lock: the [[package]] blocks of the two workspace members.
    const lockPath = "Cargo.lock";
    let cl = fs.readFileSync(lockPath, "utf8");
    for (const name of ["terp-core", "terp-app"]) {
      const bumpedLock = cl.replace(
        new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = )"[^"]+"`),
        `$1"${v}"`
      );
      if (bumpedLock === cl) throw new Error(`could not find the ${name} package in Cargo.lock`);
      cl = bumpedLock;
    }
    fs.writeFileSync(lockPath, cl);
  '

  # Sanity check: all manifests agree.
  for f in package.json src-tauri/tauri.conf.json Cargo.toml; do
    grep -q "$VERSION" "$f" || die "version bump did not land in $f"
  done

  # CHANGELOG.md: prepend the entry for this release, documenting every commit
  # since the previous release tag (release-bump commits are skipped).
  echo "Updating CHANGELOG.md..."
  node scripts/changelog.mjs "$VERSION"

  git add package.json package-lock.json src-tauri/tauri.conf.json Cargo.toml Cargo.lock CHANGELOG.md
  git commit -m "🔖 chore(release): v${VERSION}"
fi

# ── tag + push ───────────────────────────────────────────────────────────────
git tag -a "$TAG" -m "Terp ${TAG}"

if [ "$NO_PUSH" -eq 1 ]; then
  echo "Tagged ${TAG} locally (--no-push). Push with: git push origin ${BRANCH} ${TAG}"
  exit 0
fi

echo "Pushing commit and tag ${TAG} to origin..."
git push origin "$BRANCH" "$TAG"

echo "Done. Release ${TAG} triggered — .github/workflows/release.yml is building Windows/macOS/Linux installers."
echo "Watch progress: $(git remote get-url origin 2>/dev/null | sed -E 's#(git@github.com:|https://github.com/)([^/]+/[^/.]+)(\.git)?#https://github.com/\2#')/actions"
