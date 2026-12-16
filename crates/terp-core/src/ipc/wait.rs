//! `sessions.wait`: hold the line until a session needs you or has finished.
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};

use super::methods::EventOut;
use super::protocol::RpcError;
use crate::status::{self, SessionInfo};
use crate::Core;

const POLL_EVERY: Duration = Duration::from_millis(500);
const PING_EVERY: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
pub struct WaitRequest {
    /// Sessions to wait for; empty means every agent session running right now.
    #[serde(default)]
    pub ids: Vec<u64>,
    /// Return when the first one finishes instead of when all have.
    #[serde(default)]
    pub any: bool,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    NeedsYou,
    /// Gone, exited, or quiet and not asking for anything.
    Finished,
}

impl Reason {
    fn name(self) -> &'static str {
        match self {
            Reason::NeedsYou => "needs-you",
            Reason::Finished => "finished",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Outcome {
    pub id: u64,
    pub reason: Reason,
}

fn is_finished(sessions: &[SessionInfo], id: u64) -> bool {
    sessions
        .iter()
        .find(|s| s.id == id)
        .is_none_or(|s| matches!(s.state.as_str(), "exited" | "idle"))
}

/// Has the wait ended? A session that needs you always ends it; otherwise it ends when the first
/// (`any`) or the last target has finished.
pub fn outcome(sessions: &[SessionInfo], targets: &[u64], any: bool) -> Option<Outcome> {
    let needs_you = targets.iter().copied().find(|id| {
        sessions
            .iter()
            .any(|s| s.id == *id && s.state == "needs-you")
    });
    if let Some(id) = needs_you {
        return Some(Outcome {
            id,
            reason: Reason::NeedsYou,
        });
    }
    let mut finished = targets
        .iter()
        .copied()
        .filter(|id| is_finished(sessions, *id));
    let done = if any {
        finished.next()
    } else if finished.clone().count() == targets.len() {
        targets.last().copied()
    } else {
        None
    };
    done.map(|id| Outcome {
        id,
        reason: Reason::Finished,
    })
}

fn targets_for(core: &Core, request: &WaitRequest) -> Result<Vec<u64>, RpcError> {
    let sessions = status::sessions(core);
    if request.ids.is_empty() {
        let running: Vec<u64> = sessions
            .iter()
            .filter(|s| s.state != "exited" && crate::foreground::is_agent_cli(&s.agent))
            .map(|s| s.id)
            .collect();
        return if running.is_empty() {
            Err(RpcError::new("nothing_to_wait_for", "no agent is running"))
        } else {
            Ok(running)
        };
    }
    match request
        .ids
        .iter()
        .find(|id| !sessions.iter().any(|s| s.id == **id))
    {
        Some(missing) => Err(RpcError::new(
            "no_such_session",
            format!("no session with id {missing}"),
        )),
        None => Ok(request.ids.clone()),
    }
}

/// Stream `ping`s while waiting, then one `done` or `timeout` event.
pub fn wait(core: &Core, request: &WaitRequest, out: &mut dyn EventOut) -> Result<Value, RpcError> {
    let targets = targets_for(core, request)?;
    let deadline = request
        .timeout_secs
        .map(|s| Instant::now() + Duration::from_secs(s));
    let disconnected = |e: std::io::Error| RpcError::new("disconnected", e.to_string());
    let mut last_ping = Instant::now();
    loop {
        if let Some(done) = outcome(&status::sessions(core), &targets, request.any) {
            out.event(
                "done",
                json!({ "id": done.id, "reason": done.reason.name() }),
            )
            .map_err(disconnected)?;
            return Ok(Value::Null);
        }
        if deadline.is_some_and(|d| Instant::now() >= d) {
            out.event("timeout", Value::Null).map_err(disconnected)?;
            return Ok(Value::Null);
        }
        if last_ping.elapsed() >= PING_EVERY {
            out.event("ping", Value::Null).map_err(disconnected)?;
            last_ping = Instant::now();
        }
        std::thread::sleep(POLL_EVERY);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: u64, state: &str) -> SessionInfo {
        SessionInfo {
            id,
            agent: "claude".into(),
            cwd: "/c/x".into(),
            project: "x".into(),
            state: state.into(),
            started_at: 0,
            last_output_at: 0,
            goal: None,
        }
    }

    #[test]
    fn keeps_waiting_while_everyone_works() {
        let sessions = [session(1, "working"), session(2, "working")];
        assert_eq!(outcome(&sessions, &[1, 2], false), None);
        assert_eq!(outcome(&sessions, &[1, 2], true), None);
    }

    #[test]
    fn needs_you_wins_over_everything() {
        let sessions = [session(1, "idle"), session(2, "needs-you")];
        assert_eq!(
            outcome(&sessions, &[1, 2], false),
            Some(Outcome {
                id: 2,
                reason: Reason::NeedsYou
            })
        );
    }

    #[test]
    fn all_mode_waits_for_the_last_any_mode_for_the_first() {
        let sessions = [session(1, "idle"), session(2, "working")];
        assert_eq!(outcome(&sessions, &[1, 2], false), None);
        assert_eq!(
            outcome(&sessions, &[1, 2], true),
            Some(Outcome {
                id: 1,
                reason: Reason::Finished
            })
        );
        let done = [session(1, "idle"), session(2, "exited")];
        assert_eq!(
            outcome(&done, &[1, 2], false),
            Some(Outcome {
                id: 2,
                reason: Reason::Finished
            })
        );
    }

    #[test]
    fn a_session_that_vanished_counts_as_finished() {
        assert_eq!(
            outcome(&[], &[7], false),
            Some(Outcome {
                id: 7,
                reason: Reason::Finished
            })
        );
    }
}
