//! Git operations — branch, status, ahead/behind, log, remote, worktrees, diffs.
pub mod delta;
mod diff;
mod stack_detect;

use anyhow::{Context, Result};
use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

pub use diff::{file_diff, repo_diff, DiffFile, DiffHunk, FileDiff, RepoDiff};
pub(crate) use stack_detect::csproj_files;
pub use stack_detect::detect_stack;

#[derive(Debug, Clone, Serialize)]
pub struct ProjectInfo {
    pub path: String,
    /// A linked git worktree (its `.git` is a file pointing into the main repo), not a main checkout.
    #[serde(default)]
    pub is_worktree: bool,
    pub name: String,
    pub root: String,
    pub remote: Option<String>,
    pub branch: Option<String>,
    pub dirty: bool,
    pub ahead: i64,
    pub behind: i64,
    pub last_commit: Option<String>,
    pub last_commit_ts: Option<i64>,
    /// Unix seconds of the latest change: the last commit or the newest uncommitted file, whichever is later.
    pub last_change_ts: Option<i64>,
    /// Primary (headline) stack.
    pub stack: Option<String>,
    /// Every technology found, primary first (Tauri, React, Vite, Rust, …).
    pub stacks: Vec<String>,
}

fn git_raw(dir: &Path, args: &[&str]) -> Result<String> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .context("spawn git")?;
    if !out.status.success() {
        anyhow::bail!(
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

pub(super) fn git(dir: &Path, args: &[&str]) -> Result<String> {
    Ok(git_raw(dir, args)?.trim().to_string())
}

/// Most files whose modification time is looked at when a project has uncommitted changes.
const MAX_CHANGED_FILES_STATED: usize = 300;

/// Parsed result of a single `git status --porcelain=v2 --branch -z` call.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct ParsedStatus {
    pub branch: Option<String>,
    pub ahead: i64,
    pub behind: i64,
    pub dirty: bool,
    pub changed_paths: Vec<String>,
}

/// Parse `git status --porcelain=v2 --branch -z`.
/// Handles branch header lines, ahead/behind, tracked changes (`1`/`2`/`u`),
/// untracked entries (`?`), and rename/copy entries (`2`) which emit an extra
/// NUL-separated `origPath` token that must be skipped.
pub(super) fn parse_porcelain_v2_status(raw: &str) -> ParsedStatus {
    let mut parsed = ParsedStatus::default();
    let mut it = raw.split('\0');
    while let Some(entry) = it.next() {
        if entry.is_empty() {
            continue;
        }
        if let Some(rest) = entry.strip_prefix("# branch.head ") {
            parsed.branch = Some(if rest == "(detached)" {
                "HEAD".to_string()
            } else {
                rest.to_string()
            });
        } else if let Some(rest) = entry.strip_prefix("# branch.ab ") {
            for token in rest.split_whitespace() {
                if let Some(v) = token.strip_prefix('+') {
                    parsed.ahead = v.parse().unwrap_or(0);
                } else if let Some(v) = token.strip_prefix('-') {
                    parsed.behind = v.parse().unwrap_or(0);
                }
            }
        } else if entry.starts_with("1 ") {
            parsed.dirty = true;
            // Format: 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
            if let Some(path) = entry.splitn(9, ' ').nth(8) {
                if !path.is_empty() {
                    parsed.changed_paths.push(path.to_string());
                }
            }
        } else if entry.starts_with("2 ") {
            parsed.dirty = true;
            // Format: 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>\0
            if let Some(path) = entry.splitn(10, ' ').nth(9) {
                if !path.is_empty() {
                    parsed.changed_paths.push(path.to_string());
                }
            }
            // Skip origPath token so it isn't mistaken for the next status record.
            let _ = it.next();
        } else if entry.starts_with("u ") {
            parsed.dirty = true;
            // Format: u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
            if let Some(path) = entry.splitn(11, ' ').nth(10) {
                if !path.is_empty() {
                    parsed.changed_paths.push(path.to_string());
                }
            }
        } else if let Some(path) = entry.strip_prefix("? ") {
            parsed.dirty = true;
            if !path.is_empty() {
                parsed.changed_paths.push(path.to_string());
            }
        }
    }
    parsed
}

/// Parse one line from `git log -1 --pretty=%ct%x00%h %s`.
pub(super) fn parse_log_summary(raw: &str) -> (Option<i64>, Option<String>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    match trimmed.split_once('\0') {
        Some((ts_str, commit)) => {
            let ts = ts_str.trim().parse::<i64>().ok();
            let commit = (!commit.trim().is_empty()).then(|| commit.trim().to_string());
            (ts, commit)
        }
        None => (None, Some(trimmed.to_string())),
    }
}

/// Newest modification time (unix seconds) among the changed paths reported by status.
fn newest_changed_mtime(path: &Path, changed_paths: &[String]) -> Option<i64> {
    changed_paths
        .iter()
        .take(MAX_CHANGED_FILES_STATED)
        .filter_map(|rel| std::fs::metadata(path.join(rel)).ok()?.modified().ok())
        .filter_map(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since_epoch| since_epoch.as_secs() as i64)
        .max()
}

/// Resolve the `.git/config` path for a repo or linked worktree without spawning git.
fn git_config_path(dir: &Path) -> Option<PathBuf> {
    let dot_git = dir.join(".git");
    if dot_git.is_dir() {
        return Some(dot_git.join("config"));
    }
    let pointer = std::fs::read_to_string(&dot_git).ok()?;
    let gitdir_raw = pointer.trim().strip_prefix("gitdir:")?.trim();
    let gitdir = {
        let p = PathBuf::from(gitdir_raw);
        if p.is_absolute() {
            p
        } else {
            dir.join(p)
        }
    };
    let commondir = std::fs::read_to_string(gitdir.join("commondir"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    match commondir {
        Some(rel) => {
            let cp = PathBuf::from(rel);
            let common = if cp.is_absolute() {
                cp
            } else {
                gitdir.join(cp)
            };
            Some(common.join("config"))
        }
        None => Some(gitdir.join("config")),
    }
}

fn file_mtime(path: &Path) -> Option<SystemTime> {
    std::fs::metadata(path).ok()?.modified().ok()
}

/// Fingerprint of the files that affect `detect_stack` / `stacks::detect_stacks`.
const MANIFEST_FILES: &[&str] = &[
    "package.json",
    "Cargo.toml",
    "src-tauri/Cargo.toml",
    "deno.json",
    "deno.jsonc",
    "pyproject.toml",
    "requirements.txt",
    "setup.py",
    "Pipfile",
    "go.mod",
    "Gemfile",
    "mix.exs",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "Package.swift",
    "composer.json",
    "CMakeLists.txt",
    "Dockerfile",
    "docker-compose.yml",
];

fn manifest_fingerprint(dir: &Path) -> Vec<(String, Option<SystemTime>)> {
    let mut fp: Vec<(String, Option<SystemTime>)> = MANIFEST_FILES
        .iter()
        .filter_map(|rel| {
            let m = file_mtime(&dir.join(rel))?;
            Some(((*rel).to_string(), Some(m)))
        })
        .collect();
    if let Some(root_mtime) = file_mtime(dir) {
        fp.push((".".to_string(), Some(root_mtime)));
    }
    fp
}

struct CachedProjectMeta {
    config_mtime: Option<SystemTime>,
    remote: Option<String>,
    manifest_fp: Vec<(String, Option<SystemTime>)>,
    stack: Option<String>,
    stacks: Vec<String>,
}

fn meta_cache() -> &'static Mutex<HashMap<PathBuf, CachedProjectMeta>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedProjectMeta>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cached_remote_and_stacks(path: &Path) -> (Option<String>, Option<String>, Vec<String>) {
    let cfg_mtime = git_config_path(path).and_then(|p| file_mtime(&p));
    let fp = manifest_fingerprint(path);
    let cached = {
        let map = meta_cache().lock().unwrap_or_else(|e| e.into_inner());
        map.get(path).map(|c| {
            let remote = (c.config_mtime == cfg_mtime).then(|| c.remote.clone());
            let stacks = (c.manifest_fp == fp).then(|| (c.stack.clone(), c.stacks.clone()));
            (remote, stacks)
        })
    };

    let (remote, stack, stacks) = match cached {
        Some((Some(remote), Some((stack, stacks)))) => return (remote, stack, stacks),
        Some((Some(remote), None)) => {
            let stack = detect_stack(path);
            let stacks = crate::stacks::detect_stacks(path);
            (remote, stack, stacks)
        }
        Some((None, Some((stack, stacks)))) => {
            let remote = git(path, &["remote", "get-url", "origin"]).ok();
            (remote, stack, stacks)
        }
        _ => {
            let remote = git(path, &["remote", "get-url", "origin"]).ok();
            let stack = detect_stack(path);
            let stacks = crate::stacks::detect_stacks(path);
            (remote, stack, stacks)
        }
    };

    let mut map = meta_cache().lock().unwrap_or_else(|e| e.into_inner());
    map.insert(
        path.to_path_buf(),
        CachedProjectMeta {
            config_mtime: cfg_mtime,
            remote: remote.clone(),
            manifest_fp: fp,
            stack: stack.clone(),
            stacks: stacks.clone(),
        },
    );
    (remote, stack, stacks)
}

/// A linked worktree has a `.git` *file* ("gitdir: <repo>/.git/worktrees/<name>"); submodules point into
/// `.git/modules/` instead and are not worktrees.
pub(crate) fn is_linked_worktree(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join(".git"))
        .map(|pointer| pointer.contains("/worktrees/") || pointer.contains("\\worktrees\\"))
        .unwrap_or(false)
}

/// Scan a single git repository using only 2 git calls in steady state:
/// 1. `git status --porcelain=v2 --branch -z` (branch, ahead/behind, dirty, changed paths)
/// 2. `git log -1 --pretty=%ct%x00%h %s` (last commit timestamp + summary)
///
/// Remote URL and detected stacks are cached by file mtime.
pub fn scan_project(path: &Path, root: &Path) -> Result<ProjectInfo> {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.display().to_string());

    let status = git_raw(path, &["status", "--porcelain=v2", "--branch", "-z"])
        .map(|out| parse_porcelain_v2_status(&out))
        .unwrap_or_default();

    let (last_commit_ts, last_commit) = git_raw(path, &["log", "-1", "--pretty=%ct%x00%h %s"])
        .map(|out| parse_log_summary(&out))
        .unwrap_or((None, None));

    let uncommitted_ts = if status.dirty {
        newest_changed_mtime(path, &status.changed_paths)
    } else {
        None
    };
    let last_change_ts = [last_commit_ts, uncommitted_ts].into_iter().flatten().max();

    let (remote, stack, stacks) = cached_remote_and_stacks(path);

    Ok(ProjectInfo {
        is_worktree: is_linked_worktree(path),
        path: path.display().to_string(),
        name,
        root: root.display().to_string(),
        remote,
        branch: status.branch,
        dirty: status.dirty,
        ahead: status.ahead,
        behind: status.behind,
        last_commit,
        last_commit_ts,
        last_change_ts,
        stack,
        stacks,
    })
}

/// Refresh a single project's info (used by the watcher loop).
pub fn refresh_project(path: &Path) -> Option<ProjectInfo> {
    let root = find_root_for(path);
    scan_project(path, &root).ok()
}

fn find_root_for(path: &Path) -> PathBuf {
    let cfg = crate::config::load_config().unwrap_or_default();
    let deepest = cfg
        .roots
        .keys()
        .filter_map(|key| crate::config::expand_root(key))
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.components().count());
    if let Some(root) = deepest {
        return root;
    }
    path.parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| path.to_path_buf())
}

#[derive(Debug, Clone, Serialize)]
pub struct CommitInfo {
    pub hash: String,
    pub short: String,
    pub subject: String,
    pub ts: i64,
}

pub fn recent_log(path: &Path, n: usize) -> Result<Vec<CommitInfo>> {
    let fmt = "%H%x1f%h%x1f%s%x1f%ct".to_string();
    let out = git(
        path,
        &["log", &format!("-n{n}"), &format!("--pretty={fmt}")],
    )?;
    let mut commits = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.split('\u{1f}').collect();
        if parts.len() >= 4 {
            commits.push(CommitInfo {
                hash: parts[0].into(),
                short: parts[1].into(),
                subject: parts[2].into(),
                ts: parts[3].parse().unwrap_or(0),
            });
        }
    }
    Ok(commits)
}

#[derive(Debug, Clone, Serialize)]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub dirty: bool,
}

/// List git worktrees for a repo using `git worktree list --porcelain`.
pub fn list_worktrees(path: &Path) -> Result<Vec<WorktreeInfo>> {
    static BRANCH_RE: OnceLock<Regex> = OnceLock::new();
    let re = BRANCH_RE.get_or_init(|| Regex::new(r"^branch refs/heads/(.+)$").unwrap());
    let out = git(path, &["worktree", "list", "--porcelain"])?;
    let mut trees = Vec::new();
    let mut cur_path = String::new();
    let mut cur_branch = String::new();
    let mut cur_head = String::new();
    for line in out.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            if !cur_path.is_empty() {
                let dirty = git(Path::new(&cur_path), &["status", "--porcelain"])
                    .map(|s| !s.is_empty())
                    .unwrap_or(false);
                trees.push(WorktreeInfo {
                    path: cur_path.clone(),
                    branch: cur_branch.clone(),
                    head: cur_head.clone(),
                    dirty,
                });
            }
            cur_path = p.to_string();
            cur_branch.clear();
            cur_head.clear();
        } else if let Some(h) = line.strip_prefix("HEAD ") {
            cur_head = h.to_string();
        } else if let Some(caps) = re.captures(line) {
            cur_branch = caps[1].to_string();
        }
    }
    if !cur_path.is_empty() {
        let dirty = git(Path::new(&cur_path), &["status", "--porcelain"])
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        trees.push(WorktreeInfo {
            path: cur_path,
            branch: cur_branch,
            head: cur_head,
            dirty,
        });
    }
    Ok(trees)
}

pub fn current_branch(path: &Path) -> Option<String> {
    git(path, &["rev-parse", "--abbrev-ref", "HEAD"]).ok()
}

pub fn head_sha(path: &Path) -> Option<String> {
    git(path, &["rev-parse", "HEAD"]).ok()
}

/// Run a git subcommand in the repo and return trimmed stdout (or stderr on failure).
pub fn run_op(path: &Path, args: &[&str]) -> Result<String> {
    git(path, args)
}

/// `git add -A && git commit -m <message>`. Returns the short commit output.
pub fn commit_all(path: &Path, message: &str) -> Result<String> {
    let msg = message.trim();
    if msg.is_empty() {
        anyhow::bail!("commit message is empty");
    }
    git(path, &["add", "-A"])?;
    let out = Command::new("git")
        .args(["commit", "-m", msg])
        .current_dir(path)
        .output()
        .context("spawn git commit")?;
    if !out.status.success() {
        anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub gone: bool,
}

/// Local branches, current first, then by committerdate desc.
pub fn branches(path: &Path) -> Result<Vec<BranchInfo>> {
    let out = git(
        path,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:short)",
            "refs/heads",
        ],
    )?;
    let current = current_branch(path);
    Ok(out
        .lines()
        .filter(|l| !l.is_empty())
        .map(|name| BranchInfo {
            name: name.to_string(),
            current: Some(name.to_string()) == current,
            gone: false,
        })
        .collect())
}

/// Switch to an existing local branch (or create it from the current HEAD with `-b`).
pub fn checkout(path: &Path, branch: &str, create: bool) -> Result<String> {
    let b = branch.trim();
    if b.is_empty() {
        anyhow::bail!("branch name is empty");
    }
    if create {
        git(path, &["checkout", "-b", b])
    } else {
        git(path, &["checkout", b])
    }
}

/// `(owner, repo)` of the GitHub repo at `path`, parsed from the `origin`
/// remote URL (https or ssh form, optional `.git` suffix).
pub fn github_repo(path: &Path) -> Option<(String, String)> {
    let url = git(path, &["remote", "get-url", "origin"]).ok()?;
    parse_github_remote(&url)
}

/// Parse `(owner, repo)` out of a GitHub remote URL (https or ssh form,
/// optional `.git` suffix). None for non-GitHub remotes.
pub fn parse_github_remote(url: &str) -> Option<(String, String)> {
    let url = url.trim();
    let path_part = if let Some(rest) = url.strip_prefix("git@github.com:") {
        rest.to_string()
    } else {
        url.strip_prefix("https://github.com/")
            .or_else(|| url.strip_prefix("http://github.com/"))
            .or_else(|| url.strip_prefix("ssh://git@github.com/"))
            .map(str::to_string)?
    };
    let path_part = path_part.trim_end_matches('/').trim_end_matches(".git");
    let (owner, repo) = path_part.split_once('/')?;
    if owner.is_empty() || repo.is_empty() {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

/// The repo's default branch (from `origin/HEAD`), falling back to `main`.
fn default_branch(path: &Path) -> String {
    git(path, &["symbolic-ref", "refs/remotes/origin/HEAD"])
        .ok()
        .and_then(|s| s.strip_prefix("refs/remotes/origin/").map(str::to_string))
        .filter(|b| !b.is_empty())
        .unwrap_or_else(|| "main".to_string())
}

/// Create a PR for the current branch. With `gh` installed uses `gh pr create --fill`;
/// without `gh`, pushes the branch and returns the compare URL.
pub fn create_pr(path: &Path) -> Result<String> {
    if crate::deps::gh_available() {
        let out = Command::new("gh")
            .args(["pr", "create", "--fill"])
            .current_dir(path)
            .output()
            .context("spawn gh")?;
        if !out.status.success() {
            anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    let branch = git(path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if branch == "HEAD" {
        anyhow::bail!("detached HEAD — check out a branch before creating a PR");
    }
    git(path, &["push", "-u", "origin", &branch])?;
    let (owner, repo) = github_repo(path)
        .ok_or_else(|| anyhow::anyhow!("no GitHub origin remote — cannot build a PR URL"))?;
    let base = default_branch(path);
    Ok(format!(
        "https://github.com/{owner}/{repo}/compare/{base}...{branch}?expand=1"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_remote_urls() {
        assert_eq!(
            parse_github_remote("https://github.com/Nergy101/Terp.git"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(
            parse_github_remote("git@github.com:Nergy101/Terp.git"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(
            parse_github_remote("ssh://git@github.com/Nergy101/Terp"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(
            parse_github_remote("https://github.com/Nergy101/Terp/"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(parse_github_remote("https://gitlab.com/a/b.git"), None);
        assert_eq!(parse_github_remote("https://github.com/onlyowner"), None);
    }

    #[test]
    fn porcelain_v2_parses_branch_ahead_behind_and_rename_entries() {
        let raw = concat!(
            "# branch.oid abc123\0",
            "# branch.head feat/speed\0",
            "# branch.upstream origin/feat/speed\0",
            "# branch.ab +3 -2\0",
            "1 .M N... 100644 100644 100644 aaa bbb src/a.rs\0",
            "2 R. N... 100644 100644 100644 aaa bbb R100 src/new name.rs\0src/old name.rs\0",
            "? untracked file.txt\0",
        );
        let parsed = parse_porcelain_v2_status(raw);
        assert_eq!(parsed.branch.as_deref(), Some("feat/speed"));
        assert_eq!(parsed.ahead, 3);
        assert_eq!(parsed.behind, 2);
        assert!(parsed.dirty);
        assert_eq!(
            parsed.changed_paths,
            vec!["src/a.rs", "src/new name.rs", "untracked file.txt"]
        );
    }

    #[test]
    fn porcelain_v2_handles_detached_head_and_clean_tree() {
        let raw = "# branch.oid abc\0# branch.head (detached)\0";
        let parsed = parse_porcelain_v2_status(raw);
        assert_eq!(parsed.branch.as_deref(), Some("HEAD"));
        assert!(!parsed.dirty);
        assert_eq!(parsed.ahead, 0);
        assert_eq!(parsed.behind, 0);
        assert!(parsed.changed_paths.is_empty());
    }

    #[test]
    fn log_summary_splits_timestamp_and_subject() {
        let (ts, msg) = parse_log_summary("1700000000\0abc1234 feat: speed up\n");
        assert_eq!(ts, Some(1_700_000_000));
        assert_eq!(msg.as_deref(), Some("abc1234 feat: speed up"));
        assert_eq!(parse_log_summary(""), (None, None));
    }

    fn repo() -> PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "terp-change-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Command::new("git")
            .args(["init", "-q"])
            .current_dir(&dir)
            .status()
            .unwrap();
        dir
    }

    #[test]
    fn linked_worktrees_are_told_apart_from_main_checkouts() {
        let main = repo();
        Command::new("git")
            .args([
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "--allow-empty",
                "-qm",
                "x",
            ])
            .current_dir(&main)
            .status()
            .unwrap();
        let linked = main.with_extension("wt");
        let _ = std::fs::remove_dir_all(&linked);
        Command::new("git")
            .args([
                "worktree",
                "add",
                "-q",
                linked.to_str().unwrap(),
                "-b",
                "side",
            ])
            .current_dir(&main)
            .status()
            .unwrap();
        assert!(!is_linked_worktree(&main));
        assert!(is_linked_worktree(&linked));
    }

    #[test]
    fn scan_project_reports_untracked_change_time_and_clean_state() {
        let clean = repo();
        let info = scan_project(&clean, &clean).unwrap();
        assert!(!info.dirty);
        assert_eq!(info.last_change_ts, None);

        let dirty = repo();
        std::fs::write(dirty.join("new.txt"), "hi").unwrap();
        let info = scan_project(&dirty, &dirty).unwrap();
        assert!(info.dirty);
        let ts = info.last_change_ts.expect("a change");
        let now = chrono::Utc::now().timestamp();
        assert!((now - ts).abs() < 60, "ts {ts} vs now {now}");
    }
}
