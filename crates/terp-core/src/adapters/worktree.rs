//! WorktreeTool adapter — worktrunk (`wt`) with a plain-`git worktree` fallback.
#![allow(dead_code)]
use anyhow::{Context, Result};
use async_trait::async_trait;
use std::path::Path;
use std::process::Command;

use crate::git::{self, WorktreeInfo};

#[async_trait]
pub trait WorktreeTool: Send + Sync {
    async fn list(&self, repo: &Path) -> Result<Vec<WorktreeInfo>>;
    async fn create(&self, repo: &Path, branch: &str) -> Result<String>;
    async fn remove(&self, repo: &Path, branch: &str) -> Result<()>;
    fn name(&self) -> &'static str;
}

pub struct WorktrunkTool;

fn run(cmd: &str, args: &[&str], dir: &Path) -> Result<String> {
    let out = Command::new(cmd)
        .args(args)
        .current_dir(dir)
        .output()
        .with_context(|| format!("spawn {cmd}"))?;
    if !out.status.success() {
        anyhow::bail!(
            "{cmd} {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[async_trait]
impl WorktreeTool for WorktrunkTool {
    async fn list(&self, repo: &Path) -> Result<Vec<WorktreeInfo>> {
        // Prefer `wt list` when available, else git worktree list.
        if Command::new("wt")
            .arg("--version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
        {
            // `wt list` output is human-oriented; use git porcelain for structure.
            git::list_worktrees(repo)
        } else {
            git::list_worktrees(repo)
        }
    }

    async fn create(&self, repo: &Path, branch: &str) -> Result<String> {
        if Command::new("wt")
            .arg("--version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
        {
            run("wt", &["switch", "--create", branch], repo)
        } else {
            run(
                "git",
                &["worktree", "add", "-b", branch, branch, "HEAD"],
                repo,
            )?;
            // git worktree add -b <branch> <path> — we need a path; use ../<branch>
            Ok(format!("../{branch}"))
        }
    }

    async fn remove(&self, repo: &Path, branch: &str) -> Result<()> {
        if Command::new("wt")
            .arg("--version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
        {
            run("wt", &["remove", branch], repo)?;
        } else {
            // Find the worktree path for the branch, then remove.
            let trees = git::list_worktrees(repo)?;
            if let Some(t) = trees.iter().find(|t| t.branch == branch) {
                run("git", &["worktree", "remove", "--force", &t.path], repo)?;
            }
            run("git", &["branch", "-D", branch], repo).ok();
        }
        Ok(())
    }

    fn name(&self) -> &'static str {
        "worktrunk"
    }
}
