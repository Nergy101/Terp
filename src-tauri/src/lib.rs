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

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem, Submenu};

    let pkg_info = app.package_info();
    let config = app.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };

    // Intentionally omit `PredefinedMenuItem::close_window` (and File -> Close Window)
    // so AppKit does not intercept Cmd+W before WKWebView delivers it to Terp's
    // session-hide shortcut handler.
    let app_menu = Submenu::with_items(
        app,
        pkg_info.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about_metadata))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[&PredefinedMenuItem::fullscreen(app, None)?],
    )?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit_menu, &view_menu, &window_menu])
}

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
            {
                set_dock_icon();
                let menu = build_macos_menu(app.handle())?;
                app.set_menu(menu)?;
            }
            // Maximize after creation. On macOS, maximizing programmatically
            // leaves WKWebView's CSS viewport at the pre-maximize size (the
            // page lays out in a narrow strip until the user resizes by hand).
            // A 1px nudge forces AppKit to re-layout the web view.
            if let Some(w) = app.get_webview_window("main") {
                // Fit within the monitor's real work area (respecting menu bar, notch, Dock, taskbar).
                if let Ok(Some(mon)) = w.current_monitor() {
                    let work = mon.work_area();
                    let _ = w.set_position(work.position);
                    let _ = w.set_size(work.size);
                    // On macOS, WKWebView occasionally keeps the pre-resize CSS viewport until nudged;
                    // do the 1px nudge asynchronously so setup() never blocks startup paint.
                    #[cfg(target_os = "macos")]
                    {
                        let w_nudge = w.clone();
                        let size = work.size;
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_millis(80));
                            let _ = w_nudge.set_size(tauri::PhysicalSize::new(
                                size.width.saturating_sub(1).max(1),
                                size.height,
                            ));
                            std::thread::sleep(std::time::Duration::from_millis(30));
                            let _ = w_nudge.set_size(size);
                        });
                    }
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

            let workflows = terp_core::workflows::Workflows::new(db.clone(), sink.clone());
            let core = Arc::new(Core {
                db: db.clone(),
                procs: procs.clone(),
                sink,
                attention,
                workflows,
            });
            app.manage(core.clone());
            terp_core::workflows::Workflows::start(core.clone());
            if let Err(e) = ipc::server::start(core.clone()) {
                eprintln!("[terp] command-line socket unavailable: {e}");
            }
            status::start_writer(core);

            tray::setup(app.handle(), procs.clone())?;

            // Background watcher → event-driven debounced rescan → emit `projects://updated`.
            // Initial scan also runs here so window startup never blocks on git subprocesses.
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
                let run_scan = |db: &db::Db,
                                handle: &tauri::AppHandle,
                                watcher: &mut Option<indexer::RootsWatcher>,
                                initial: bool| {
                    if let Ok(result) = indexer::scan_roots() {
                        for p in &result.projects {
                            let _ = db.upsert_project(p);
                        }
                        let keep: Vec<String> =
                            result.projects.iter().map(|p| p.path.clone()).collect();
                        db.prune_missing_except_roots(&keep, &result.missing_roots)
                            .ok();
                        if let Some(w) = watcher.as_mut() {
                            w.update_project_watches(&result.projects);
                        }
                        if initial {
                            let _ = handle.emit("projects://scanned", &result);
                        } else {
                            let _ = handle.emit("projects://updated", &result.projects);
                        }
                    }
                };

                run_scan(&db_watcher, &handle, &mut watcher, true);
                let mut last_scan = std::time::Instant::now();
                let idle_fallback = Duration::from_secs(30);
                let debounce = Duration::from_millis(400);
                loop {
                    let event_fired = match rx.recv_timeout(Duration::from_secs(5)) {
                        Ok(()) => {
                            // Drain burst of FS events before running one scan.
                            std::thread::sleep(debounce);
                            while rx.try_recv().is_ok() {}
                            true
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => false,
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    };
                    let reconciled = watcher.as_mut().map(|w| w.reconcile()).unwrap_or(false);
                    if event_fired || reconciled || last_scan.elapsed() >= idle_fallback {
                        last_scan = std::time::Instant::now();
                        run_scan(&db_watcher, &handle, &mut watcher, false);
                    }
                }
            });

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
            commands::sessions::session_screen,
            commands::sessions::session_subscribe,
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
            commands::settings::set_agent_env,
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
            commands::workflows::list_workflows,
            commands::workflows::start_workflow,
            commands::workflows::list_workflow_runs,
            commands::workflows::get_workflow_run,
            commands::workflows::advance_workflow,
            commands::workflows::skip_workflow_step,
            commands::workflows::resume_workflow_step,
            commands::workflows::cancel_workflow,
            commands::workflows::keep_workflow_lane,
            commands::workflows::discard_workflow_lane,
            commands::workflows::cherry_pick_workflow,
            commands::workflows::set_workflows,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Terp");
}
