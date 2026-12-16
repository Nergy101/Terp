//! What a session changed in its repository: commits and net lines against where it began.
//! Counts only — never commit messages or diffs.
use std::process::Command;

/// Where a repository stood when a session began.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Baseline {
    head: String,
}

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

/// Commits made since `baseline`, and the net lines added and removed in the working tree
/// (committed and uncommitted alike).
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

/// `" 3 files changed, 10 insertions(+), 2 deletions(-)"` → `(10, 2)`; an empty diff is `(0, 0)`.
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
    let out = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(parse_shortstat(" 1 file changed, 4 deletions(-)"), (0, 4));
        assert_eq!(parse_shortstat(""), (0, 0));
    }

    fn git(dir: &std::path::Path, args: &[&str]) {
        let status = Command::new("git")
            .args([
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .current_dir(dir)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    #[test]
    fn a_session_in_a_real_repo_reports_commits_and_lines() {
        let dir = std::env::temp_dir().join(format!("terp-delta-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        git(&dir, &["add", "."]);
        git(&dir, &["commit", "-q", "-m", "first"]);

        let cwd = dir.to_str().unwrap();
        let start = baseline(cwd).expect("repo with a commit has a baseline");
        assert_eq!(delta_since(cwd, &start), Some(Delta::default()));

        std::fs::write(dir.join("a.txt"), "one\ntwo\nthree\nfour\n").unwrap();
        git(&dir, &["commit", "-q", "-am", "more"]);
        std::fs::write(dir.join("a.txt"), "one\nthree\nfour\n").unwrap();

        assert_eq!(
            delta_since(cwd, &start),
            Some(Delta {
                commits: 1,
                lines_added: 2,
                lines_removed: 1
            })
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn outside_a_repo_there_is_no_baseline() {
        let dir = std::env::temp_dir().join(format!("terp-nodelta-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(baseline(dir.to_str().unwrap()), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
