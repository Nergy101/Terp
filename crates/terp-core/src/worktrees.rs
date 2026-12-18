//! Creating git worktrees next to a repository.
use std::path::{Path, PathBuf};
use std::process::Command;

/// A branch name safe to pass to git and to use as a sibling folder name.
pub fn validate_branch(branch: &str) -> Result<(), String> {
    let bad = branch.is_empty()
        || branch.starts_with('-')
        || branch.starts_with('/')
        || branch.split('/').any(|part| part == ".." || part == ".")
        || branch.chars().any(|c| c.is_whitespace() || c.is_control());
    if bad {
        Err(format!("not a usable branch name: {branch:?}"))
    } else {
        Ok(())
    }
}

/// Create the worktree for `branch`, or reuse the existing one if that branch
/// is already checked out somewhere. Returns (absolute path, reused?).
pub fn ensure(repo: &Path, branch: &str) -> Result<(PathBuf, bool), String> {
    validate_branch(branch)?;
    if let Ok(trees) = crate::git::list_worktrees(repo) {
        if let Some(t) = trees.iter().find(|t| t.branch == branch) {
            let path = PathBuf::from(&t.path)
                .canonicalize()
                .unwrap_or_else(|_| PathBuf::from(&t.path));
            return Ok((path, true));
        }
    }
    Ok((create(repo, branch)?, false))
}

/// Create a worktree on a fresh branch derived from `desired`: if that branch
/// already exists, suffixes `-2`, `-3`, … are tried. Returns (path, branch used).
/// Used for race lanes, which must never silently share a branch.
pub fn create_unique(repo: &Path, desired: &str) -> Result<(PathBuf, String), String> {
    validate_branch(desired)?;
    let mut candidate = desired.to_string();
    for n in 2..=50u32 {
        match create(repo, &candidate) {
            Ok(path) => return Ok((path, candidate)),
            Err(_) => candidate = format!("{desired}-{n}"),
        }
    }
    Err(format!(
        "could not create a fresh branch near {desired:?} (already exists?)"
    ))
}

/// `git worktree add -b <branch> ../<branch> HEAD`; returns the new worktree's absolute path.
pub fn create(repo: &Path, branch: &str) -> Result<PathBuf, String> {
    validate_branch(branch)?;
    let out = Command::new("git")
        .args(["worktree", "add", "-b", branch])
        .arg(format!("../{branch}"))
        .arg("HEAD")
        .current_dir(repo)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let created = repo.join("..").join(branch);
    created.canonicalize().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_names_cannot_escape_or_look_like_options() {
        for ok in ["fix-login", "feature/login", "v1.2"] {
            assert!(validate_branch(ok).is_ok(), "{ok}");
        }
        for bad in ["", "-rf", "../evil", "a/../b", "/abs", "has space", "tab\t"] {
            assert!(validate_branch(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn creates_a_sibling_worktree_in_a_real_repo() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        let git = |args: &[&str]| {
            let ok = Command::new("git")
                .args(args)
                .current_dir(&repo)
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
        git(&["commit", "-q", "--allow-empty", "-m", "init"]);
        let created = create(&repo, "fix-login").unwrap();
        assert!(created.ends_with("fix-login"));
        assert!(created.join(".git").exists());
        assert!(create(&repo, "--bad").is_err());
    }
}
