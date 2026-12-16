//! The Wrapped event log as seen from the frontend: collecting on/off, log an event,
//! look at what is stored, export a year, wipe it all.
use std::sync::Arc;
use tauri::State;

use crate::stats::{Event, Kind, KindCount, Stats};
use crate::stats_sampler::SessionTracker;

/// Whether the Wrapped log is collecting.
#[tauri::command]
pub async fn stats_enabled(stats: State<'_, Arc<Stats>>) -> Result<bool, String> {
    Ok(stats.is_enabled())
}

/// Start or stop collecting. Stopping closes the sessions being followed first, and keeps all data.
#[tauri::command]
pub async fn set_stats_enabled(
    stats: State<'_, Arc<Stats>>,
    tracker: State<'_, Arc<SessionTracker>>,
    enabled: bool,
) -> Result<(), String> {
    if !enabled {
        tracker.stop_following(chrono::Utc::now().timestamp_millis());
    }
    stats.set_enabled(enabled).map_err(|e| e.to_string())
}

/// Log an event from the UI. Only the kinds the frontend owns are accepted.
#[tauri::command]
pub async fn track_event(
    stats: State<'_, Arc<Stats>>,
    kind: String,
    meta: Option<serde_json::Value>,
) -> Result<(), String> {
    let kind = Kind::from_frontend(&kind).ok_or_else(|| format!("unknown event kind: {kind}"))?;
    let event = match meta {
        Some(meta) => Event::new(kind).with_meta(meta),
        None => Event::new(kind),
    };
    stats.record(&event).map(|_| ()).map_err(|e| e.to_string())
}

/// How many events of each kind a year holds (Settings → Wrapped).
#[tauri::command]
pub async fn stats_summary(
    stats: State<'_, Arc<Stats>>,
    year: i32,
) -> Result<Vec<KindCount>, String> {
    stats.counts_in_year(year).map_err(|e| e.to_string())
}

/// Write every event of a year to `path` as pretty JSON; returns how many were written.
#[tauri::command]
pub async fn export_stats(
    stats: State<'_, Arc<Stats>>,
    year: i32,
    path: String,
) -> Result<usize, String> {
    let events = stats.events_in_year(year).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(&events).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("could not write {path}: {e}"))?;
    Ok(events.len())
}

/// Delete every logged event.
#[tauri::command]
pub async fn wipe_stats(stats: State<'_, Arc<Stats>>) -> Result<(), String> {
    stats.wipe().map_err(|e| e.to_string())
}
