//! swrm boards, worktree overview, pull requests, tickets and begin-work.
use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use super::AppState;
use crate::stats::{Kind, Stats};
use terp_core::common::root_key_for;
use terp_core::{adapters, begin_work, config, git, prs};

use adapters::Board as _;

/// Boards from the swrm integration. Returns an empty list unless the user
/// enabled the (optional, off-by-default) `integrations.swrm` setting.
#[tauri::command]
pub async fn list_boards() -> Result<Vec<adapters::SwrmBoard>, String> {
    let cfg = config::load_config().unwrap_or_default();
    if !cfg.integrations.swrm {
        return Ok(Vec::new());
    }
    let adapter = adapters::SwrmBoardAdapter::default();
    adapter.boards().await.map_err(|e| e.to_string())
}

/// All extra worktrees (one entry per non-main worktree) across every project
/// known to the DB. `project` is the owning repo path, `project_name` its name.
#[derive(Debug, Clone, Serialize)]
pub struct WorktreeOverview {
    pub project: String,
    pub project_name: String,
    pub path: String,
    pub branch: String,
    pub dirty: bool,
    /// Unix seconds of the most recent known activity (fs mtime or HEAD commit).
    pub last_active: i64,
}

/// Best-effort "last activity" timestamp (unix seconds) for a worktree dir:
/// the newest of the directory's own mtime, its top-level entries (depth 2,
/// skipping `.git`), and the HEAD commit time. A freshly created worktree
/// reports ~now even if its branch points at an old commit.
pub fn worktree_last_active(wt: &std::path::Path) -> i64 {
    fn scan(p: &std::path::Path, depth: u8, best: &mut i64) {
        if let Ok(md) = std::fs::metadata(p) {
            if let Ok(m) = md.modified() {
                if let Ok(d) = m.duration_since(std::time::UNIX_EPOCH) {
                    *best = (*best).max(d.as_secs() as i64);
                }
            }
        }
        if depth == 0 || p.is_file() {
            return;
        }
        let Ok(rd) = std::fs::read_dir(p) else {
            return;
        };
        for e in rd.flatten().take(64) {
            let name = e.file_name();
            if name == ".git" || name == "node_modules" || name == "target" {
                continue;
            }
            scan(&e.path(), depth - 1, best);
        }
    }
    let mut best: i64 = 0;
    scan(wt, 2, &mut best);
    // HEAD commit time of this worktree (works if HEAD is a valid commit).
    if let Ok(out) = std::process::Command::new("git")
        .args(["log", "-1", "--format=%ct"])
        .current_dir(wt)
        .output()
    {
        if out.status.success() {
            if let Ok(t) = String::from_utf8_lossy(&out.stdout).trim().parse::<i64>() {
                best = best.max(t);
            }
        }
    }
    best
}

#[tauri::command]
pub async fn all_worktrees(state: State<'_, AppState>) -> Result<Vec<WorktreeOverview>, String> {
    let projects = state.db.all_projects().map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        for p in projects {
            let repo = std::path::PathBuf::from(&p.path);
            let Ok(trees) = git::list_worktrees(&repo) else {
                continue;
            };
            for w in trees {
                // Skip the main worktree (the project dir itself) and its
                // canonicalized twin; those aren't "extra" checkouts.
                let wp = std::fs::canonicalize(&w.path)
                    .unwrap_or_else(|_| std::path::PathBuf::from(&w.path));
                let pp = std::fs::canonicalize(&p.path)
                    .unwrap_or_else(|_| std::path::PathBuf::from(&p.path));
                if wp == pp || w.path == p.path {
                    continue;
                }
                // Age is reported so the UI can filter (default: ≥ 14 days old,
                // so recent work is kept for a bit).
                let last_active = worktree_last_active(&wp);
                out.push(WorktreeOverview {
                    project: p.path.clone(),
                    project_name: p.name.clone(),
                    path: wp.to_string_lossy().to_string(),
                    branch: w.branch,
                    dirty: w.dirty,
                    last_active,
                });
            }
        }
        out
    })
    .await
    .map_err(|e| e.to_string())
}

/// Open pull requests across every project (via the GitHub CLI `gh`). Repos
/// without a GitHub remote (or where gh isn't authenticated) are skipped.
#[tauri::command]
pub async fn list_all_prs(state: State<'_, AppState>) -> Result<Vec<prs::PrInfo>, String> {
    let projects = state.db.all_projects().map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || {
        // Query repos in parallel — each `gh pr list` takes ~0.5–1 s.
        let results: Vec<Result<Vec<prs::PrInfo>, String>> = std::thread::scope(|s| {
            let handles: Vec<_> = projects
                .iter()
                .map(|p| {
                    let path = std::path::PathBuf::from(&p.path);
                    let name = p.name.clone();
                    s.spawn(move || prs::list_prs(&path, &name).map_err(|e| e.to_string()))
                })
                .collect();
            handles
                .into_iter()
                .map(|h| {
                    h.join()
                        .unwrap_or_else(|_| Err("pr list thread panicked".into()))
                })
                .collect()
        });
        let mut out: Vec<prs::PrInfo> = results.into_iter().flatten().flatten().collect();
        // Conflicting first, then bot PRs, then newest activity.
        out.sort_by(|a, b| {
            let rank = |p: &prs::PrInfo| {
                ((p.mergeable == "CONFLICTING") as u8) * 2 + (p.bot.is_some() as u8)
            };
            rank(b)
                .cmp(&rank(a))
                .then_with(|| b.updated_at.cmp(&a.updated_at))
                .then_with(|| a.repo_name.cmp(&b.repo_name))
        });
        out
    })
    .await
    .map_err(|e| e.to_string())
}

/// Squash-merge a pull request (falls back to a merge commit).
#[tauri::command]
pub async fn merge_pr(
    stats: State<'_, Arc<Stats>>,
    path: String,
    number: u64,
) -> Result<String, String> {
    let repo = std::path::PathBuf::from(&path);
    let merged = tokio::task::spawn_blocking(move || {
        prs::merge_pr(&repo, number).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    stats.record_in_project(Kind::PrMerged, &path);
    Ok(merged)
}

// ---------- Trackers (ticket details) ----------

#[derive(serde::Serialize)]
pub struct TicketResult {
    pub tracker: String,
    pub id: String,
    pub title: String,
    pub state: String,
    pub url: Option<String>,
    pub body: Option<String>,
    pub comments: Vec<String>,
}

/// Fetch ticket details via the root's configured tracker.
#[tauri::command]
pub async fn fetch_ticket(
    repo_path: String,
    number: String,
    root_key: Option<String>,
) -> Result<TicketResult, String> {
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let root_key = root_key
        .filter(|k| cfg.roots.contains_key(k))
        .or_else(|| root_key_for(&repo_path));
    let root = config::effective_root(&cfg, root_key.as_deref(), &repo_path);
    let tracker_str = root
        .as_ref()
        .and_then(|r| r.tracker.clone())
        .unwrap_or_else(|| "github".to_string());
    let kind: adapters::TrackerKind = tracker_str.parse().map_err(|e: String| e)?;
    let team = root.as_ref().and_then(|r| r.team.clone());
    let repo = std::path::PathBuf::from(&repo_path);
    let id = number.clone();
    let team2 = team.clone();
    let issue = tokio::task::spawn_blocking(move || {
        adapters::tracker::fetch_issue_with(kind, &repo, &id, team2.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    Ok(TicketResult {
        tracker: tracker_str,
        id: issue.id,
        title: issue.title,
        state: issue.state,
        url: issue.url,
        body: issue.body,
        comments: issue.comments,
    })
}

// ---------- Begin work ----------

#[tauri::command]
pub async fn begin_work_plan(
    repo_path: String,
    number: String,
) -> Result<begin_work::BeginWorkResult, String> {
    begin_work::run(&repo_path, &number).map_err(|e| e.to_string())
}

#[cfg(test)]
mod wt_age_tests {
    use super::*;

    #[test]
    fn recent_worktree_detected_as_fresh() {
        let dir = std::env::temp_dir().join(format!("terp-wt-age-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let t = worktree_last_active(&dir);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        assert!(
            now - t < 60,
            "fresh dir should look recent, got {}",
            now - t
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backdated_worktree_is_old() {
        let out = std::process::Command::new("git")
            .args(["rev-parse", "--git-dir"])
            .current_dir("..")
            .output()
            .unwrap();
        assert!(out.status.success());
        let dir = std::env::temp_dir().join(format!("terp-wt-old-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        // Backdate file + dir mtime 30 days.
        let back = std::time::SystemTime::now() - std::time::Duration::from_secs(30 * 86_400);
        for p in [dir.join("a.txt"), dir.clone()] {
            let f = std::fs::File::open(&p).unwrap();
            let times = std::fs::FileTimes::new().set_modified(back);
            f.set_times(times).unwrap();
        }
        let t = worktree_last_active(&dir);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        assert!(
            now - t > 25 * 86_400,
            "backdated should look old, got {}",
            now - t
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
