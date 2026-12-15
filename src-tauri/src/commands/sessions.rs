//! Pty sessions (spawn/write/output/resize/kill), history and saved sessions.
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use super::{
    common::{agent_mode_args, record_history, summarize_goal, HistoryEntry},
    AppState,
};
use crate::{config, conversations, procs, summarize};

#[tauri::command]
pub async fn list_sessions(state: State<'_, AppState>) -> Result<Vec<procs::AgentSession>, String> {
    Ok(state.procs.list())
}

#[tauri::command]
pub async fn spawn_agent(
    app: AppHandle,
    state: State<'_, AppState>,
    cli: String,
    cwd: String,
    args: Vec<String>,
    goal: Option<String>,
) -> Result<u64, String> {
    // If no explicit goal, derive a title from the first positional prompt arg.
    let goal = goal.or_else(|| {
        args.iter()
            .find(|a| !a.starts_with('-'))
            .map(|a| summarize_goal(a))
    });
    // Per-agent default mode (e.g. vibe → --approval-policy smart-approve).
    let cfg = config::load_config().unwrap_or_default();
    let mut args = {
        let mut v = agent_mode_args(&cfg, &cli, &args);
        v.extend(args);
        v
    };
    let _ = &mut args;
    // A fresh Claude conversation gets a known id, so restoring this session resumes exactly it.
    let conversation_id = conversations::can_pin(&cli, &args).then(conversations::new_id);
    if let Some(id) = &conversation_id {
        args.extend(conversations::pin_args(id));
    }
    record_history(&state.db, &cli, &cwd, goal.as_deref());
    let session = state
        .procs
        .spawn_with_goal(app, &cli, &cwd, &args, goal)
        .map_err(|e| e.to_string())?;
    state.procs.set_conversation_id(session, conversation_id);
    Ok(session)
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
    app: AppHandle,
    state: State<'_, AppState>,
    cli: String,
    cwd: String,
    conversation_id: String,
) -> Result<u64, String> {
    if !conversations::is_claude(&cli) || !conversations::can_resume(&cwd, &conversation_id) {
        return Err("no conversation to resume".into());
    }
    let cfg = config::load_config().unwrap_or_default();
    let resume = conversations::resume_args(&conversation_id);
    let mut args = agent_mode_args(&cfg, &cli, &resume);
    args.extend(resume);
    let goal = Some(format!("resumed {cli}"));
    record_history(&state.db, &cli, &cwd, goal.as_deref());
    let session = state
        .procs
        .spawn_with_goal(app, &cli, &cwd, &args, goal)
        .map_err(|e| e.to_string())?;
    state
        .procs
        .set_conversation_id(session, Some(conversation_id));
    Ok(session)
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
    id: u64,
    data: String,
) -> Result<(), String> {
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
    app: AppHandle,
    state: State<'_, AppState>,
    cli: String,
    cwd: String,
    fork: bool,
) -> Result<u64, String> {
    let path = std::path::Path::new(&cwd);
    if !path.is_dir() {
        return Err(format!("not a directory: {cwd}"));
    }
    let cfg = config::load_config().unwrap_or_default();
    let mut args: Vec<String> = vec!["--continue".into()];
    if fork && cli.contains("claude") {
        args.push("--fork-session".into());
    }
    // Per-agent default mode applies to resumed sessions too.
    let args = {
        let mut v = agent_mode_args(&cfg, &cli, &args);
        v.extend(args);
        v
    };
    let goal = Some(if fork {
        format!("fork of last {cli}")
    } else {
        format!("resumed {cli}")
    });
    record_history(&state.db, &cli, &cwd, goal.as_deref());
    state
        .procs
        .spawn_with_goal(app, &cli, &cwd, &args, goal)
        .map_err(|e| e.to_string())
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
    list.truncate(200);
    Ok(list)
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
    pub cwd: String,
    pub goal: Option<String>,
    pub started_at: i64,
    /// Pinned Claude conversation, if any (sessions saved by older versions have none).
    #[serde(default)]
    pub conversation_id: Option<String>,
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
