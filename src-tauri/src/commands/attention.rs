//! "Needs you": thin wrappers over [`terp_core::attention`].
use tauri::State;

use super::AppState;

/// Which terminal the user looks at (None = none) and whether the window has focus.
#[tauri::command]
pub async fn set_watched_session(
    state: State<'_, AppState>,
    id: Option<u64>,
    window_focused: bool,
) -> Result<(), String> {
    state.attention.set_watched(id, window_focused);
    Ok(())
}

#[tauri::command]
pub async fn list_attention(state: State<'_, AppState>) -> Result<Vec<u64>, String> {
    Ok(state.attention.list())
}

#[tauri::command]
pub async fn dismiss_attention(state: State<'_, AppState>, id: u64) -> Result<(), String> {
    state.attention.dismiss(id);
    Ok(())
}

#[tauri::command]
pub async fn set_alert_policy(
    state: State<'_, AppState>,
    do_not_disturb: bool,
    ai_summaries: bool,
) -> Result<(), String> {
    state.attention.set_policy(do_not_disturb, ai_summaries);
    Ok(())
}

#[tauri::command]
pub async fn snooze_session(
    state: State<'_, AppState>,
    id: u64,
    until_ms: i64,
) -> Result<(), String> {
    state.attention.snooze(id, until_ms);
    Ok(())
}
