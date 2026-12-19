//! Pty sessions (spawn/write/output/resize/kill), history and saved sessions.
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::AppState;
use crate::stats_sampler::SessionTracker;
use terp_core::common::{HistoryEntry, HISTORY_LIMIT};
use terp_core::{agent_import, procs, sessions, summarize};

#[tauri::command]
pub async fn list_sessions(state: State<'_, AppState>) -> Result<Vec<procs::AgentSession>, String> {
    Ok(state.procs.list())
}

#[tauri::command]
pub async fn spawn_agent(
    state: State<'_, AppState>,
    cli: String,
    cwd: String,
    args: Vec<String>,
    goal: Option<String>,
) -> Result<u64, String> {
    sessions::spawn_agent(&state, cli, cwd, args, goal)
}

/// A short summary (`kind`: "question" or "title") of a terminal screen, written by `cli` run headlessly.
#[tauri::command]
pub async fn summarize_terminal(
    cli: String,
    kind: String,
    screen: String,
) -> Result<String, String> {
    let kind =
        summarize::Kind::parse(&kind).ok_or_else(|| format!("unknown summary kind: {kind}"))?;
    tokio::task::spawn_blocking(move || summarize::summarize(&cli, kind, &screen))
        .await
        .map_err(|e| e.to_string())?
}

/// Bring back one specific Claude conversation (`claude --resume <id>`). Fails when that
/// conversation has no transcript (nothing was said in it), so the caller can start fresh instead.
#[tauri::command]
pub async fn resume_conversation(
    state: State<'_, AppState>,
    cli: String,
    cwd: String,
    conversation_id: String,
    model: Option<String>,
) -> Result<u64, String> {
    sessions::resume_conversation(&state, cli, cwd, conversation_id, model)
}

#[tauri::command]
pub async fn rename_session(
    state: State<'_, AppState>,
    id: u64,
    title: Option<String>,
) -> Result<(), String> {
    state.procs.set_goal(id, title).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn session_write(
    state: State<'_, AppState>,
    tracker: State<'_, Arc<SessionTracker>>,
    id: u64,
    data: String,
) -> Result<(), String> {
    tracker.on_input(id, &data, chrono::Utc::now().timestamp_millis());
    state.procs.write(id, &data).map_err(|e| e.to_string())
}

/// Buffered output of a session (replayed by a terminal when it (re)attaches,
/// e.g. after "Go into" or switching Focus tabs).
#[tauri::command]
pub async fn session_output(
    state: State<'_, AppState>,
    id: u64,
) -> Result<Option<procs::SessionOutput>, String> {
    Ok(state.procs.output_snapshot(id))
}

/// Current visible screen as formatted ANSI, for alternate-screen reattachment.
#[tauri::command]
pub async fn session_screen(
    state: State<'_, AppState>,
    id: u64,
) -> Result<Option<procs::SessionScreen>, String> {
    Ok(state.procs.screen_snapshot(id))
}

/// Subscribe to a session's live PTY stream as raw binary frames over a Tauri Channel.
/// Output frame: `[0x00][8-byte LE seq][raw PTY bytes]`. Exit frame: `[0x01]`.
/// Eliminates base64 + JSON encoding/decoding on every output chunk.
#[tauri::command]
pub async fn session_subscribe(
    state: State<'_, AppState>,
    id: u64,
    channel: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<Option<procs::SessionOutput>, String> {
    let Some((snapshot, rx)) = state.procs.subscribe(id) else {
        return Ok(None);
    };
    std::thread::spawn(move || {
        use terp_core::procs::SessionEvent;
        while let Ok(event) = rx.recv() {
            match event {
                SessionEvent::Output { seq, bytes } => {
                    let mut frame = Vec::with_capacity(9 + bytes.len());
                    frame.push(0);
                    frame.extend_from_slice(&seq.to_le_bytes());
                    frame.extend_from_slice(&bytes);
                    if channel
                        .send(tauri::ipc::InvokeResponseBody::Raw(frame))
                        .is_err()
                    {
                        break;
                    }
                }
                SessionEvent::Exit => {
                    let _ = channel.send(tauri::ipc::InvokeResponseBody::Raw(vec![1]));
                    break;
                }
            }
        }
    });
    Ok(Some(snapshot))
}

#[tauri::command]
pub async fn session_resize(
    state: State<'_, AppState>,
    id: u64,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    state
        .procs
        .resize(id, rows, cols)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn kill_session(state: State<'_, AppState>, id: u64) -> Result<(), String> {
    state.procs.kill(id).map_err(|e| e.to_string())
}

/// Past sessions for a project (newest first), for the Sessions → History /
/// Reopen / Fork menu.
#[tauri::command]
pub async fn session_history(
    state: State<'_, AppState>,
    cwd: String,
) -> Result<Vec<HistoryEntry>, String> {
    let mut list: Vec<HistoryEntry> = state
        .db
        .get_kv("session_history")
        .map_err(|e| e.to_string())?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    list.retain(|h| h.cwd == cwd || h.cwd.starts_with(&format!("{cwd}/")));
    list.reverse();
    Ok(list)
}

/// Resume (or fork) the most recent agent conversation in `cwd`.
/// Reopen uses `<cli> --continue`; fork adds `--fork-session` (claude only —
/// vibe falls back to a plain continue).
#[tauri::command]
pub async fn resume_session(
    state: State<'_, AppState>,
    cli: String,
    cwd: String,
    fork: bool,
    model: Option<String>,
) -> Result<u64, String> {
    sessions::resume_session(&state, cli, cwd, fork, model)
}

/// Full session history across every project, newest first (capped).
#[tauri::command]
pub async fn all_history(state: State<'_, AppState>) -> Result<Vec<HistoryEntry>, String> {
    let mut list: Vec<HistoryEntry> = state
        .db
        .get_kv("session_history")
        .map_err(|e| e.to_string())?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    list.reverse();
    list.truncate(HISTORY_LIMIT);
    Ok(list)
}

/// Import metadata from existing Claude Code, Vibe, Codex, and OpenCode session stores.
#[tauri::command]
pub async fn import_agent_sessions(
    state: State<'_, AppState>,
) -> Result<agent_import::ImportReport, String> {
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || agent_import::import_agent_sessions(&db))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Clear the session history (Home → Recent activity → Clear).
#[tauri::command]
pub async fn clear_history(state: State<'_, AppState>) -> Result<(), String> {
    state
        .db
        .set_kv("session_history", "[]")
        .map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedSession {
    pub id: u64,
    pub cli: String,
    #[serde(default)]
    pub is_agent: Option<bool>,
    pub cwd: String,
    pub goal: Option<String>,
    pub started_at: i64,
    /// Pinned Claude conversation, if any (sessions saved by older versions have none).
    #[serde(default)]
    pub conversation_id: Option<String>,
    /// Explicit model flag to reuse when respawning this session.
    #[serde(default)]
    pub model: Option<String>,
}

#[tauri::command]
pub async fn get_saved_sessions(state: State<'_, AppState>) -> Result<Vec<SavedSession>, String> {
    let raw = state
        .db
        .get_kv("saved_sessions")
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "[]".to_string());
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

#[tauri::command]
pub async fn set_saved_sessions(
    state: State<'_, AppState>,
    sessions: Vec<SavedSession>,
) -> Result<(), String> {
    // Cap the history so the kv row doesn't grow without bound.
    let mut sessions = sessions;
    if sessions.len() > 200 {
        sessions.sort_by_key(|s| s.started_at);
        sessions = sessions.split_off(sessions.len() - 200);
    }
    let raw = serde_json::to_string(&sessions).map_err(|e| e.to_string())?;
    state
        .db
        .set_kv("saved_sessions", &raw)
        .map_err(|e| e.to_string())?;
    Ok(())
}
