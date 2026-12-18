//! Where the CLI gets its facts: the running app over the socket, else the database read-only.
use serde::Serialize;
use serde_json::{json, Value};

use crate::common::HistoryEntry;
use crate::config::db_path;
use crate::db::Db;
use crate::ipc::client::{Client, ClientError};
use crate::status::{SessionInfo, Status};

const CLIENT_NAME: &str = "terp-cli";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct NeedsYou {
    pub id: u64,
    pub agent: String,
    pub project: String,
    pub since_secs: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StatusReport {
    pub app_running: bool,
    pub agents_running: usize,
    pub needs_you: Vec<NeedsYou>,
    pub repos_attention: usize,
    pub scene: String,
}

pub fn connect() -> Result<Client, ClientError> {
    Client::connect(CLIENT_NAME)
}

fn from_value<T: serde::de::DeserializeOwned>(value: Value) -> Result<T, ClientError> {
    serde_json::from_value(value)
        .map_err(|e| ClientError::Protocol(format!("unexpected answer: {e}")))
}

/// Live sessions, straight from the app.
pub fn live_sessions(client: &mut Client) -> Result<Vec<SessionInfo>, ClientError> {
    from_value(client.call("sessions.list", json!({}))?)
}

/// What needs attention right now. Without the app only the repo count is known.
pub fn status_report(now_ms: i64) -> StatusReport {
    match connect() {
        Ok(mut client) => report_from_app(&mut client, now_ms).unwrap_or_else(|_| offline_report()),
        Err(_) => offline_report(),
    }
}

fn report_from_app(client: &mut Client, now_ms: i64) -> Result<StatusReport, ClientError> {
    let status: Status = from_value(client.call("status", json!({}))?)?;
    let sessions = live_sessions(client)?;
    Ok(report_from(status, &sessions, now_ms))
}

pub fn report_from(status: Status, sessions: &[SessionInfo], now_ms: i64) -> StatusReport {
    let needs_you = status
        .needs_you
        .iter()
        .filter_map(|id| sessions.iter().find(|s| s.id == *id))
        .map(|s| NeedsYou {
            id: s.id,
            agent: s.agent.clone(),
            project: s.project.clone(),
            since_secs: ((now_ms - s.last_output_at) / 1000).max(0),
        })
        .collect();
    StatusReport {
        app_running: true,
        agents_running: status.agents_running,
        needs_you,
        repos_attention: status.repos_attention,
        scene: status.scene,
    }
}

fn offline_report() -> StatusReport {
    StatusReport {
        app_running: false,
        agents_running: 0,
        needs_you: vec![],
        repos_attention: offline_projects()
            .map(|p| {
                p.iter()
                    .filter(|p| p.dirty || p.ahead > 0 || p.behind > 0)
                    .count()
            })
            .unwrap_or(0),
        scene: "calm".to_string(),
    }
}

/// The cached projects, read without touching the database.
pub fn offline_projects() -> Option<Vec<crate::git::ProjectInfo>> {
    let path = db_path().ok().filter(|p| p.exists())?;
    Db::open_read_only(&path).ok()?.all_projects().ok()
}

/// Finished and past agent sessions, newest first.
pub fn history() -> Vec<HistoryEntry> {
    let Some(path) = db_path().ok().filter(|p| p.exists()) else {
        return vec![];
    };
    let Ok(db) = Db::open_read_only(&path) else {
        return vec![];
    };
    let mut entries: Vec<HistoryEntry> = db
        .get_kv("session_history")
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    entries.reverse();
    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: u64, last_output_at: i64) -> SessionInfo {
        SessionInfo {
            id,
            agent: "claude".into(),
            is_agent: true,
            cwd: "/code/terp".into(),
            project: "terp".into(),
            state: "needs-you".into(),
            started_at: 0,
            last_output_at,
            goal: None,
        }
    }

    #[test]
    fn report_lists_who_needs_you_and_since_when() {
        let status = Status {
            agents_running: 2,
            needs_you: vec![3, 9],
            repos_attention: 4,
            scene: "night".into(),
            updated_at: 0,
        };
        let report = report_from(status, &[session(3, 100_000), session(5, 0)], 160_000);
        assert!(report.app_running);
        assert_eq!(report.agents_running, 2);
        // Session 9 vanished between the two calls: it is skipped, not an error.
        assert_eq!(
            report.needs_you,
            vec![NeedsYou {
                id: 3,
                agent: "claude".into(),
                project: "terp".into(),
                since_secs: 60
            }]
        );
    }
}
