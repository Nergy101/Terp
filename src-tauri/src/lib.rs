//! Terp — Tauri 2 app library: app setup, event wiring, background indexer.
//! Command handlers live in [`commands`] (grouped by domain).
use std::sync::Arc;
use std::time::Duration;

use tauri::{Emitter, Manager};
use terp_core::{attention::Attention, db, indexer, ipc, migrate, procs, status, Core};

use sink::TauriSink;

pub mod commands;
mod git_delta;
mod sink;
pub mod stats;
pub mod stats_sampler;
pub mod tray;

pub fn run() {
    /// Set the macOS dock icon to the Terp mark in dev too (in a bundled
    /// release the .icns from tauri.conf.json is used automatically).
    #[cfg(target_os = "macos")]
    fn set_dock_icon() {
        commands::dock::set_dock_icon_from(commands::dock::BUNDLED_ICON);
    }

    tauri::Builder::default()
        // First, as the plugin requires: a second launch just brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main_window(app)
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            set_dock_icon();
            // Maximize after creation. On macOS, maximizing programmatically
            // leaves WKWebView's CSS viewport at the pre-maximize size (the
            // page lays out in a narrow strip until the user resizes by hand).
            // A 1px nudge forces AppKit to re-layout the web view.
            if let Some(w) = app.get_webview_window("main") {
                // Fill the monitor's work area (below the macOS menu bar)
                // instead of `maximize()`: zoom state persists across runs,
                // so maximize can toggle a previously-zoomed window back down.
                if let Ok(Some(mon)) = w.current_monitor() {
                    let scale = mon.scale_factor();
                    let pos = mon.position();
                    let size = mon.size();
                    // Menu bar is 30pt on this Mac; clamp to a sane range.
                    let top = (30.0 * scale).min(size.height as f64 * 0.1) as i32;
                    let _ = w.set_position(tauri::PhysicalPosition::new(pos.x, pos.y + top));
                    let _ = w.set_size(tauri::PhysicalSize::new(
                        size.width,
                        size.height.saturating_sub(top as u32),
                    ));
                    // Nudge so the webview re-lays-out at the new size (WKWebView
                    // otherwise keeps the pre-resize CSS viewport).
                    std::thread::sleep(std::time::Duration::from_millis(120));
                    let _ = w.set_size(tauri::PhysicalSize::new(
                        size.width - 1,
                        size.height.saturating_sub(top as u32),
                    ));
                    std::thread::sleep(std::time::Duration::from_millis(40));
                    let _ = w.set_size(tauri::PhysicalSize::new(
                        size.width,
                        size.height.saturating_sub(top as u32),
                    ));
                }
            }

            if let Some(home) = dirs::home_dir() {
                match migrate::from_harbor(&home) {
                    Ok(migrate::Migration::Copied) => {
                        eprintln!("[terp] copied ~/.harbor to ~/.terp")
                    }
                    Ok(_) => {}
                    Err(e) => eprintln!("[terp] could not migrate ~/.harbor: {e:#}"),
                }
            }
            let db = Arc::new(db::Db::open().expect("open terp.db"));
            let procs: procs::SharedProcs = Arc::new(procs::Procs::new());

            let sink = Arc::new(TauriSink(app.handle().clone()));
            let attention = Attention::new(procs.clone(), db.clone(), sink.clone());
            attention.start();
            let stats = Arc::new(stats::Stats::new(db.clone()).expect("open the stats log"));
            if let Err(e) = stats.close_previous_run() {
                eprintln!("[terp] could not close the previous run in the stats log: {e:#}");
            }
            stats.record_quietly(stats::Event::new(stats::Kind::AppLaunch));
            let tracker = Arc::new(stats_sampler::SessionTracker::new(
                stats.clone(),
                db.clone(),
            ));
            stats_sampler::spawn_sampler(procs.clone(), tracker.clone(), stats.clone());
            app.manage(stats);
            app.manage(tracker);

            let core = Arc::new(Core {
                db: db.clone(),
                procs: procs.clone(),
                sink,
                attention,
            });
            app.manage(core.clone());
            if let Err(e) = ipc::server::start(core.clone()) {
                eprintln!("[terp] command-line socket unavailable: {e}");
            }
            status::start_writer(core);

            tray::setup(app.handle(), procs.clone())?;

            // Background watcher → rescan → emit `projects://updated`.
            // The watcher reconciles against config on every tick so roots added
            // or removed in Settings take effect without an app restart.
            let handle = app.handle().clone();
            let db_watcher = db.clone();
            std::thread::spawn(move || {
                let (tx, rx) = std::sync::mpsc::channel::<()>();
                let mut watcher = match indexer::RootsWatcher::new(tx) {
                    Ok((w, _)) => Some(w),
                    Err(e) => {
                        eprintln!("[terp] watcher init failed: {e}");
                        None
                    }
                };
                let mut last = std::time::Instant::now() - Duration::from_secs(10);
                loop {
                    // Ok(tick) or a timeout both mean "time to reconcile/rescan";
                    // Disconnected means the sender is gone → stop the thread.
                    if let Err(std::sync::mpsc::RecvTimeoutError::Disconnected) =
                        rx.recv_timeout(Duration::from_secs(2))
                    {
                        break;
                    }
                    // Pick up runtime config changes (new/removed roots).
                    let reconciled = watcher.as_mut().map(|w| w.reconcile()).unwrap_or(false);
                    if reconciled {
                        last = std::time::Instant::now() - Duration::from_secs(10);
                    }
                    if last.elapsed() >= Duration::from_secs(3) {
                        last = std::time::Instant::now();
                        if let Ok(result) = indexer::scan_roots() {
                            for p in &result.projects {
                                let _ = db_watcher.upsert_project(p);
                            }
                            db_watcher
                                .prune_missing(
                                    &result
                                        .projects
                                        .iter()
                                        .map(|p| p.path.clone())
                                        .collect::<Vec<_>>(),
                                )
                                .ok();
                            let _ = handle.emit("projects://updated", &result.projects);
                        }
                    }
                }
            });

            // Initial scan → emit.
            if let Ok(result) = indexer::scan_roots() {
                for p in &result.projects {
                    let _ = db.upsert_project(p);
                }
                let _ = app.emit("projects://scanned", &result);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::projects::scan_projects,
            commands::projects::rescan,
            commands::projects::list_cached_projects,
            commands::projects::refresh_project,
            commands::projects::list_project_icons,
            commands::projects::project_log,
            commands::projects::list_worktrees,
            commands::projects::create_worktree,
            commands::projects::remove_worktree,
            commands::sessions::list_sessions,
            commands::sessions::spawn_agent,
            commands::sessions::session_write,
            commands::sessions::session_output,
            commands::sessions::session_resize,
            commands::sessions::kill_session,
            commands::sessions::session_history,
            commands::sessions::resume_session,
            commands::sessions::resume_conversation,
            commands::sessions::summarize_terminal,
            commands::settings::open_in_terminal,
            commands::settings::reveal_in_file_manager,
            commands::settings::open_in_editor,
            commands::settings::get_config_text,
            commands::settings::save_config_text,
            commands::settings::get_config,
            commands::settings::complete_onboarding,
            commands::settings::complete_tutorial,
            commands::settings::detect_agents,
            commands::settings::set_open_with_agents,
            commands::settings::expand_root_path,
            commands::settings::set_root,
            commands::settings::set_project_override,
            commands::dock::set_app_icon,
            commands::settings::remove_root,
            commands::paths::complete_path,
            commands::boards::list_boards,
            commands::settings::set_integration,
            commands::boards::fetch_ticket,
            commands::projects::git_op,
            commands::projects::git_commit_all,
            commands::projects::git_branches,
            commands::projects::git_checkout,
            commands::projects::git_create_pr,
            commands::boards::begin_work_plan,
            commands::agents::plan_work,
            commands::agents::agent_task,
            commands::settings::agent_mode_choices,
            commands::settings::set_agent_mode,
            commands::settings::add_agent_mode,
            commands::settings::remove_agent_mode,
            commands::settings::add_extra_agent,
            commands::settings::remove_extra_agent,
            commands::settings::set_agent_executable,
            commands::settings::get_bookmarks,
            commands::settings::set_bookmarks,
            commands::projects::repo_diff,
            commands::projects::file_diff,
            commands::sessions::rename_session,
            commands::sessions::get_saved_sessions,
            commands::sessions::set_saved_sessions,
            commands::boards::all_worktrees,
            commands::sessions::all_history,
            commands::sessions::import_agent_sessions,
            commands::sessions::clear_history,
            commands::boards::list_all_prs,
            commands::boards::merge_pr,
            commands::agents::run_agent_prompt,
            commands::settings::list_presets,
            commands::settings::set_presets,
            commands::attention::set_watched_session,
            commands::attention::list_attention,
            commands::attention::dismiss_attention,
            commands::attention::set_alert_policy,
            commands::attention::snooze_session,
            commands::cli::cli_status,
            commands::cli::install_cli,
            commands::cli::dependency_status,
            commands::stats::stats_enabled,
            commands::stats::set_stats_enabled,
            commands::stats::track_event,
            commands::stats::stats_summary,
            commands::stats::export_stats,
            commands::stats::wipe_stats,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Terp");
}
