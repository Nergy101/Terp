//! The app's [`EventSink`]: forwards core events to the webview and acts on the ones only Rust can.
//!
//! - `attention://changed` updates the tray line and the Windows taskbar overlay.
//! - `attention://raised` (when the alert may interrupt) shows the system notification.
//! - `cli://open` (from `terp open`) brings the window forward.
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::{NotificationExt, PermissionState};
use terp_core::events::EventSink;

use crate::tray;

pub struct TauriSink(pub AppHandle);

impl EventSink for TauriSink {
    fn emit(&self, event: &str, payload: Value) {
        match event {
            "attention://changed" => tray::report_needs_you(&self.0, flagged_count(&payload)),
            "attention://raised" => notify_if_loud(&self.0, &payload),
            "cli://open" => tray::show_main_window(&self.0),
            _ => {}
        }
        let _ = self.0.emit(event, payload);
    }
}

fn flagged_count(payload: &Value) -> usize {
    payload["ids"].as_array().map_or(0, Vec::len)
}

fn notify_if_loud(app: &AppHandle, payload: &Value) {
    if payload["loud"].as_bool() != Some(true) {
        return;
    }
    let title = payload["title"].as_str().unwrap_or("Terp");
    let summary: Vec<&str> = payload["summary"]
        .as_array()
        .map(|lines| lines.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let body = if summary.is_empty() {
        payload["body"].as_str().unwrap_or("").to_string()
    } else {
        summary.join("\n")
    };
    show_system_notification(app, title, &body);
}

fn show_system_notification(app: &AppHandle, title: &str, body: &str) {
    let notification = app.notification();
    let granted = match notification.permission_state() {
        Ok(PermissionState::Granted) => true,
        Ok(PermissionState::Denied) => false,
        _ => matches!(
            notification.request_permission(),
            Ok(PermissionState::Granted)
        ),
    };
    if granted {
        let _ = notification.builder().title(title).body(body).show();
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::flagged_count;

    #[test]
    fn counts_flagged_ids() {
        assert_eq!(flagged_count(&json!({ "ids": [1, 4] })), 2);
        assert_eq!(flagged_count(&json!({})), 0);
    }
}
