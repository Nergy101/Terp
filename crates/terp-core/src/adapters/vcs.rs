//! VCS adapter — wraps git operations behind a trait.
#![allow(dead_code)]
use anyhow::Result;
use async_trait::async_trait;
use std::path::{Path, PathBuf};

use crate::git::{self, CommitInfo, ProjectInfo, WorktreeInfo};

#[async_trait]
pub trait Vcs: Send + Sync {
    async fn scan_project(&self, path: &Path, root: &Path) -> Result<ProjectInfo>;
    async fn list_worktrees(&self, path: &Path) -> Result<Vec<WorktreeInfo>>;
    async fn recent_log(&self, path: &Path, n: usize) -> Result<Vec<CommitInfo>>;
    async fn current_branch(&self, path: &Path) -> Result<Option<String>>;
}

pub struct GitVcs;

#[async_trait]
impl Vcs for GitVcs {
    async fn scan_project(&self, path: &Path, root: &Path) -> Result<ProjectInfo> {
        git::scan_project(path, root)
    }
    async fn list_worktrees(&self, path: &Path) -> Result<Vec<WorktreeInfo>> {
        git::list_worktrees(path)
    }
    async fn recent_log(&self, path: &Path, n: usize) -> Result<Vec<CommitInfo>> {
        git::recent_log(path, n)
    }
    async fn current_branch(&self, path: &Path) -> Result<Option<String>> {
        Ok(git::current_branch(path))
    }
}

/// Default VCS root path resolution helper.
pub fn default_root_for(path: &Path) -> PathBuf {
    path.parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| path.to_path_buf())
}
