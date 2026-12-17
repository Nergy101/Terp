//! Project scanning, cache, git operations and worktrees.
use tauri::State;

use std::sync::Arc;

use super::AppState;
use crate::stats::{Kind, Stats};
use terp_core::{git, icons, indexer};

/// Every `.ico` found in a project, best candidate first, each with a PNG
/// data-URL preview — drives the logo picker in Project settings and the
/// auto-picked logo shown in the session lists.
#[tauri::command]
pub async fn list_project_icons(path: String) -> Result<Vec<icons::IconCandidate>, String> {
    icons::find_project_icons(std::path::Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn scan_projects(state: State<'_, AppState>) -> Result<indexer::ScanResult, String> {
    eprintln!("[terp] scan_projects invoked");
    let result = indexer::scan_roots().map_err(|e| e.to_string())?;
    // Persist to cache.
    for p in &result.projects {
        let _ = state.db.upsert_project(p);
    }
    Ok(result)
}

#[tauri::command]
pub async fn list_cached_projects(
    state: State<'_, AppState>,
) -> Result<Vec<git::ProjectInfo>, String> {
    state.db.all_projects().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn refresh_project(path: String) -> Result<Option<git::ProjectInfo>, String> {
    let p = std::path::PathBuf::from(&path);
    Ok(git::refresh_project(&p))
}

#[tauri::command]
pub async fn project_log(path: String, n: u32) -> Result<Vec<git::CommitInfo>, String> {
    git::recent_log(&std::path::PathBuf::from(&path), n as usize).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn repo_diff(path: String, base: Option<String>) -> Result<git::RepoDiff, String> {
    let p = std::path::PathBuf::from(&path);
    tokio::task::spawn_blocking(move || git::repo_diff(&p, base.as_deref()))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn file_diff(
    path: String,
    file: String,
    rev: Option<String>,
) -> Result<git::FileDiff, String> {
    let p = std::path::PathBuf::from(&path);
    tokio::task::spawn_blocking(move || {
        git::file_diff(&p, &file, rev.as_deref().unwrap_or("HEAD")).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_op(path: String, op: String) -> Result<String, String> {
    let repo = std::path::PathBuf::from(&path);
    let op_args: Vec<&str> = match op.as_str() {
        "fetch" => vec!["fetch", "--prune"],
        "pull" => vec!["pull", "--ff-only"],
        "push" => vec!["push"],
        "pull_rebase" => vec!["pull", "--rebase"],
        other => return Err(format!("unknown git op: {other}")),
    };
    tokio::task::spawn_blocking(move || git::run_op(&repo, &op_args).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_commit_all(path: String, message: String) -> Result<String, String> {
    let repo = std::path::PathBuf::from(&path);
    tokio::task::spawn_blocking(move || git::commit_all(&repo, &message).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_branches(path: String) -> Result<Vec<git::BranchInfo>, String> {
    let repo = std::path::PathBuf::from(&path);
    tokio::task::spawn_blocking(move || git::branches(&repo).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_checkout(path: String, branch: String, create: bool) -> Result<String, String> {
    let repo = std::path::PathBuf::from(&path);
    tokio::task::spawn_blocking(move || {
        git::checkout(&repo, &branch, create).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_create_pr(stats: State<'_, Arc<Stats>>, path: String) -> Result<String, String> {
    let repo = std::path::PathBuf::from(&path);
    let url = tokio::task::spawn_blocking(move || git::create_pr(&repo).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())??;
    stats.record_in_project(Kind::PrOpened, &path);
    Ok(url)
}

// ---------- Worktrees ----------

#[tauri::command]
pub async fn list_worktrees(path: String) -> Result<Vec<git::WorktreeInfo>, String> {
    git::list_worktrees(&std::path::PathBuf::from(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_worktree(
    stats: State<'_, Arc<Stats>>,
    path: String,
    branch: String,
) -> Result<String, String> {
    let repo_path = path.clone();
    let created = tokio::task::spawn_blocking(move || {
        terp_core::worktrees::create(std::path::Path::new(&path), &branch)
            .map(|_| format!("../{branch}"))
    })
    .await
    .map_err(|e| e.to_string())??;
    stats.record_in_project(Kind::WorktreeCreated, &repo_path);
    Ok(created)
}

#[tauri::command]
pub async fn remove_worktree(
    stats: State<'_, Arc<Stats>>,
    path: String,
    branch: String,
) -> Result<(), String> {
    let repo = std::path::PathBuf::from(&path);
    let trees = git::list_worktrees(&repo).map_err(|e| e.to_string())?;
    if let Some(t) = trees.iter().find(|t| t.branch == branch) {
        let out = std::process::Command::new("git")
            .args(["worktree", "remove", "--force", &t.path])
            .current_dir(&repo)
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }
    }
    let _ = std::process::Command::new("git")
        .args(["branch", "-D", &branch])
        .current_dir(&repo)
        .output();
    stats.record_in_project(Kind::WorktreeRemoved, &path);
    Ok(())
}

/// Rescan now and update the cache — called after config edits so the UI
/// reflects a new root immediately instead of waiting for the watcher tick.
#[tauri::command]
pub async fn rescan(state: State<'_, AppState>) -> Result<indexer::ScanResult, String> {
    let result = indexer::scan_roots().map_err(|e| e.to_string())?;
    for p in &result.projects {
        let _ = state.db.upsert_project(p);
    }
    state
        .db
        .prune_missing(
            &result
                .projects
                .iter()
                .map(|p| p.path.clone())
                .collect::<Vec<_>>(),
        )
        .map_err(|e| e.to_string())?;
    Ok(result)
}
