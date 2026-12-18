//! What a session changed in its repository: commits and net lines against where it began.
//! Counts only — never commit messages or diffs. (Moved here from the Tauri shell
//! so workflow handoffs can use it too.)
use std::path::Path;

use anyhow::Result;

use super::git;

/// Where a repository stood when a session began.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Baseline {
    head: String,
}

/// Commits made since `baseline`, and the net lines added and removed in the working tree
/// (committed and uncommitted alike).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Delta {
    pub commits: u32,
    pub lines_added: u32,
    pub lines_removed: u32,
}

/// The repository's current HEAD, or `None` outside a git repository (or in one with no commits).
pub fn baseline(cwd: &str) -> Option<Baseline> {
    git_output(cwd, &["rev-parse", "HEAD"]).map(|head| Baseline { head })
}

pub fn delta_since(cwd: &str, baseline: &Baseline) -> Option<Delta> {
    let range = format!("{}..HEAD", baseline.head);
    let commits = git_output(cwd, &["rev-list", "--count", &range])?
        .parse()
        .ok()?;
    let shortstat = git_output(cwd, &["diff", "--shortstat", &baseline.head])?;
    let (lines_added, lines_removed) = parse_shortstat(&shortstat);
    Some(Delta {
        commits,
        lines_added,
        lines_removed,
    })
}

/// Human-readable diffstat of everything since `baseline_sha` (committed and
/// uncommitted): the `--shortstat` summary followed by one line per changed
/// file. Used for workflow handoff packets.
pub fn diffstat_since(path: &Path, baseline_sha: &str) -> Result<String> {
    let summary = git(path, &["diff", "--shortstat", baseline_sha])?;
    let mut lines: Vec<String> = Vec::new();
    let summary = summary.trim();
    if !summary.is_empty() {
        lines.push(summary.to_string());
    }
    let names = git(path, &["diff", "--name-only", baseline_sha])?;
    let mut files: Vec<&str> = names
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    files.sort();
    for f in files {
        lines.push(f.to_string());
    }
    if lines.is_empty() {
        Ok("(no changes)".to_string())
    } else {
        Ok(lines.join("\n"))
    }
}

/// One-line log entries for commits since `baseline_sha` (newest last), capped.
pub fn commits_since(path: &Path, baseline_sha: &str) -> Result<Vec<String>> {
    let range = format!("{baseline_sha}..HEAD");
    let out = git(path, &["log", "--format=%h %s", &range])?;
    let mut lines: Vec<String> = out
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    lines.reverse(); // oldest first: the order the work happened in
    lines.truncate(30);
    Ok(lines)
}

pub fn parse_shortstat(line: &str) -> (u32, u32) {
    (
        count_before(line, "insertion"),
        count_before(line, "deletion"),
    )
}

fn count_before(line: &str, label: &str) -> u32 {
    line.split(',')
        .find(|part| part.contains(label))
        .and_then(|part| part.split_whitespace().next())
        .and_then(|n| n.parse().ok())
        .unwrap_or(0)
}

fn git_output(cwd: &str, args: &[&str]) -> Option<String> {
    git(Path::new(cwd), args).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn setup(dir: &Path) {
        let git = |args: &[&str]| {
            let ok = Command::new("git")
                .args(args)
                .current_dir(dir)
                .env("GIT_AUTHOR_NAME", "t")
                .env("GIT_AUTHOR_EMAIL", "t@t")
                .env("GIT_COMMITTER_NAME", "t")
                .env("GIT_COMMITTER_EMAIL", "t@t")
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-q", "--allow-empty", "-m", "init"]);
    }

    #[test]
    fn shortstat_with_both_sides() {
        assert_eq!(
            parse_shortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)"),
            (10, 2)
        );
    }

    #[test]
    fn shortstat_with_one_side_or_none() {
        assert_eq!(parse_shortstat(" 1 file changed, 1 insertion(+)"), (1, 0));
        assert_eq!(parse_shortstat(""), (0, 0));
    }

    #[test]
    fn a_session_in_a_real_repo_reports_commits_and_lines() {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path());
        let cwd = dir.path().to_str().unwrap();
        let base = baseline(cwd).expect("a repo with a commit has a baseline");
        assert_eq!(delta_since(cwd, &base), Some(Delta::default()));

        let git = |args: &[&str]| {
            assert!(Command::new("git")
                .args(args)
                .current_dir(dir.path())
                .env("GIT_AUTHOR_NAME", "t")
                .env("GIT_AUTHOR_EMAIL", "t@t")
                .env("GIT_COMMITTER_NAME", "t")
                .env("GIT_COMMITTER_EMAIL", "t@t")
                .output()
                .unwrap()
                .status
                .success());
        };
        std::fs::write(dir.path().join("a.txt"), "one\ntwo\nthree\nfour\n").unwrap();
        git(&["commit", "-q", "-am", "more"]);
        std::fs::write(dir.path().join("a.txt"), "one\nthree\nfour\n").unwrap();

        assert_eq!(
            delta_since(cwd, &base),
            Some(Delta {
                commits: 1,
                lines_added: 2,
                lines_removed: 1
            })
        );
        let stat = diffstat_since(dir.path(), &base.head).unwrap();
        assert!(stat.contains("a.txt"), "{stat}");
        let commits = commits_since(dir.path(), &base.head).unwrap();
        assert_eq!(commits.len(), 1);
        assert!(commits[0].ends_with("more"), "{}", commits[0]);
    }

    #[test]
    fn outside_a_repo_there_is_no_baseline() {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().to_str().unwrap();
        assert_eq!(baseline(cwd), None);
        assert_eq!(delta_since(cwd, &Baseline { head: "x".into() }), None);
    }
}
