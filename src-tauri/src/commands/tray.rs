//! Tray / taskbar status reported by the UI.
use tauri::AppHandle;

use crate::tray;

/// How many agent sessions currently need the user (drives the tray line and the Windows taskbar overlay).
#[tauri::command]
pub fn report_attention(app: AppHandle, count: usize) {
    tray::report_needs_you(&app, count);
}
