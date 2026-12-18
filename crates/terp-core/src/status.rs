//! What is going on right now, in the shape the CLI and the shell prompt read.
//!
//! The app writes `~/.terp/status.json` whenever it changes, so `terp prompt` never has to talk to the app.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::config::terp_dir;
use crate::procs::{AgentSession, SessionStatus};
use crate::Core;

/// Repos piling up that make the scene "high tide" (same as the UI's `HIGH_TIDE_AT`).
const HIGH_TIDE_AT: usize = 5;
const WRITE_EVERY: Duration = Duration::from_secs(1);
/// `status.json` older than this means the app is gone.
pub const STALE_AFTER_SECS: i64 = 10;
/// Quiet this long (ms) and an agent counts as idle rather than working.
const IDLE_AFTER_MS: i64 = crate::attention::QUIET_BEFORE_ATTENTION_MS;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Status {
    pub agents_running: usize,
    pub needs_you: Vec<u64>,
    pub repos_attention: usize,
    pub scene: String,
    pub updated_at: i64,
}

/// A live session as the CLI lists it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SessionInfo {
    pub id: u64,
    pub agent: String,
    pub is_agent: bool,
    pub cwd: String,
    pub project: String,
    /// `working`, `idle`, `needs-you` or `exited`.
    pub state: String,
    pub started_at: i64,
    pub last_output_at: i64,
    pub goal: Option<String>,
}

pub fn status_path() -> Result<PathBuf> {
    Ok(terp_dir()?.join("status.json"))
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// The folder name a session works in.
pub fn project_name(cwd: &str) -> String {
    cwd.rsplit('/')
        .find(|part| !part.is_empty())
        .unwrap_or(cwd)
        .to_string()
}

fn session_state(session: &AgentSession, needs_you: &[u64], now_ms: i64) -> &'static str {
    if session.status != SessionStatus::Running {
        "exited"
    } else if needs_you.contains(&session.id) {
        "needs-you"
    } else if now_ms - session.last_output_at > IDLE_AFTER_MS {
        "idle"
    } else {
        "working"
    }
}

pub fn sessions(core: &Core) -> Vec<SessionInfo> {
    let needs_you = core.attention.list();
    let now = now_ms();
    core.procs
        .list()
        .into_iter()
        .map(|s| SessionInfo {
            state: session_state(&s, &needs_you, now).to_string(),
            project: project_name(&s.cwd),
            id: s.id,
            is_agent: s.is_agent,
            agent: s.cli,
            cwd: s.cwd,
            started_at: s.started_at,
            last_output_at: s.last_output_at,
            goal: s.goal,
        })
        .collect()
}

/// The scene that mirrors the workspace, most urgent first (same order as the UI's `sceneFor`).
pub fn scene_for(needs_you: usize, repos_attention: usize, agents_running: usize) -> &'static str {
    if needs_you > 0 {
        "night"
    } else if repos_attention >= HIGH_TIDE_AT {
        "hightide"
    } else if agents_running > 0 {
        "boat"
    } else {
        "calm"
    }
}

pub fn snapshot(core: &Core) -> Status {
    let needs_you = core.attention.list();
    let agents_running = core
        .procs
        .list()
        .iter()
        .filter(|s| s.status == SessionStatus::Running && s.is_agent)
        .count();
    let repos_attention = core
        .db
        .all_projects()
        .map(|projects| {
            projects
                .iter()
                .filter(|p| p.dirty || p.ahead > 0 || p.behind > 0)
                .count()
        })
        .unwrap_or(0);
    Status {
        scene: scene_for(needs_you.len(), repos_attention, agents_running).to_string(),
        agents_running,
        needs_you,
        repos_attention,
        updated_at: chrono::Utc::now().timestamp(),
    }
}

/// Write the file in one step: readers see the old or the new content, never half of it.
pub fn write_atomic(path: &Path, status: &Status) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(status)?)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// The status file, if it exists, parses and is fresh enough to mean the app runs.
pub fn read_fresh(path: &Path, now_secs: i64) -> Option<Status> {
    let status: Status = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    (now_secs - status.updated_at <= STALE_AFTER_SECS).then_some(status)
}

/// Keep `status.json` current while the app runs.
pub fn start_writer(core: Arc<Core>) {
    std::thread::spawn(move || {
        let Ok(path) = status_path() else { return };
        let mut last: Option<Status> = None;
        loop {
            let now = snapshot(&core);
            // Rewrite on change, and at least once per freshness window so readers keep trusting it.
            let changed = last.as_ref().is_none_or(|prev| {
                prev.needs_you != now.needs_you
                    || prev.agents_running != now.agents_running
                    || prev.repos_attention != now.repos_attention
                    || now.updated_at - prev.updated_at >= STALE_AFTER_SECS / 2
            });
            if changed && write_atomic(&path, &now).is_ok() {
                last = Some(now);
            }
            std::thread::sleep(WRITE_EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(updated_at: i64) -> Status {
        Status {
            agents_running: 2,
            needs_you: vec![3],
            repos_attention: 1,
            scene: "night".into(),
            updated_at,
        }
    }

    #[test]
    fn scene_follows_urgency() {
        assert_eq!(scene_for(1, 9, 3), "night");
        assert_eq!(scene_for(0, 5, 3), "hightide");
        assert_eq!(scene_for(0, 1, 3), "boat");
        assert_eq!(scene_for(0, 0, 0), "calm");
    }

    #[test]
    fn status_file_round_trips_and_goes_stale() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("status.json");
        write_atomic(&path, &status(1_000)).unwrap();
        assert_eq!(read_fresh(&path, 1_005), Some(status(1_000)));
        assert_eq!(read_fresh(&path, 1_000 + STALE_AFTER_SECS + 1), None);
        assert_eq!(read_fresh(&dir.path().join("missing.json"), 0), None);
    }

    #[test]
    fn project_name_is_the_last_folder() {
        assert_eq!(project_name("/Users/me/code/terp"), "terp");
        assert_eq!(project_name("/Users/me/code/terp/"), "terp");
    }
}
