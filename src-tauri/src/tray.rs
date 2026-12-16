//! System tray (menu bar on macOS) and the Windows taskbar overlay for "an agent needs you".
//!
//! The tray shows one status line (agents running / needs you) and opens or quits Terp.
//! "Needs you" is reported by the frontend through `report_attention` until the backend decides it itself.
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

use terp_core::procs::{SessionStatus, SharedProcs};

const MENU_OPEN: &str = "tray-open";
const MENU_QUIT: &str = "tray-quit";
const STATUS_REFRESH: Duration = Duration::from_secs(3);

#[cfg(target_os = "macos")]
static TRAY_ICON: &[u8] = include_bytes!("../icons/tray/tray-iconTemplate@2x.png");
#[cfg(target_os = "windows")]
static TRAY_ICON: &[u8] = include_bytes!("../icons/tray/tray-32.png");
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
static TRAY_ICON: &[u8] = include_bytes!("../icons/tray/tray-32.png");

#[cfg(target_os = "windows")]
static OVERLAY_ICON: &[u8] = include_bytes!("../icons/tray/overlay-needs-you-16.png");

/// Handles the tray keeps to refresh its status line.
pub struct TrayState {
    status_item: MenuItem<Wry>,
    needs_you: AtomicUsize,
    procs: SharedProcs,
}

/// The status line: "Idle", "2 agents running" or "1 needs you · 2 running".
pub fn status_text(running: usize, needs_you: usize) -> String {
    match (running, needs_you) {
        (0, 0) => "No agents running".to_string(),
        (running, 0) => format!("{running} agent{} running", plural(running)),
        (running, needs) => format!(
            "{needs} need{} you · {running} running",
            if needs == 1 { "s" } else { "" }
        ),
    }
}

fn plural(n: usize) -> &'static str {
    if n == 1 {
        ""
    } else {
        "s"
    }
}

fn running_agents(procs: &SharedProcs) -> usize {
    procs
        .list()
        .iter()
        .filter(|s| s.status == SessionStatus::Running)
        .count()
}

/// Bring the main window forward (tray "Open Terp", a second launch, `terp open`).
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Build the tray and start refreshing its status line.
pub fn setup(app: &AppHandle, procs: SharedProcs) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, MENU_OPEN, "Open Terp", true, None::<&str>)?;
    let status_item =
        MenuItem::with_id(app, "tray-status", status_text(0, 0), false, None::<&str>)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Quit Terp", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &status_item,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    TrayIconBuilder::with_id("terp")
        // Template on macOS (recoloured for light/dark menu bars); a plain icon elsewhere.
        .icon_templated(Image::from_bytes(TRAY_ICON)?)
        .tooltip("Terp")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN => show_main_window(app),
            MENU_QUIT => app.exit(0),
            _ => {}
        })
        .build(app)?;

    let state = Arc::new(TrayState {
        status_item,
        needs_you: AtomicUsize::new(0),
        procs,
    });
    app.manage(state.clone());
    std::thread::spawn(move || loop {
        refresh(&state);
        std::thread::sleep(STATUS_REFRESH);
    });
    Ok(())
}

fn refresh(state: &TrayState) {
    let text = status_text(
        running_agents(&state.procs),
        state.needs_you.load(Ordering::Relaxed),
    );
    let _ = state.status_item.set_text(text);
}

/// Record how many agents need the user: updates the tray line and the Windows taskbar overlay.
pub fn report_needs_you(app: &AppHandle, count: usize) {
    if let Some(state) = app.try_state::<Arc<TrayState>>() {
        state.needs_you.store(count, Ordering::Relaxed);
        refresh(&state);
    }
    set_taskbar_overlay(app, count > 0);
}

#[cfg(target_os = "windows")]
fn set_taskbar_overlay(app: &AppHandle, on: bool) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let icon = if on {
        Image::from_bytes(OVERLAY_ICON).ok()
    } else {
        None
    };
    let _ = window.set_overlay_icon(icon);
}

#[cfg(not(target_os = "windows"))]
fn set_taskbar_overlay(_app: &AppHandle, _on: bool) {}

#[cfg(test)]
mod tests {
    use super::status_text;

    #[test]
    fn status_line_covers_idle_running_and_waiting() {
        assert_eq!(status_text(0, 0), "No agents running");
        assert_eq!(status_text(1, 0), "1 agent running");
        assert_eq!(status_text(3, 0), "3 agents running");
        assert_eq!(status_text(2, 1), "1 needs you · 2 running");
        assert_eq!(status_text(3, 2), "2 need you · 3 running");
    }
}
