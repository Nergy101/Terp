//! Tauri command handlers, grouped by domain.
//!
//! - [`projects`] — scanning, project cache, git ops, worktrees
//! - [`sessions`] — pty sessions, history, saved sessions
//! - [`agents`] — agent task / planning sessions
//! - [`settings`] — config, roots, bookmarks, agent modes, presets, external apps
//! - [`boards`] — swrm boards, worktree overview, PRs, tickets, begin-work
//! - [`paths`] — path completion for text inputs
//! - [`common`] — helpers shared across command modules

pub mod agents;
pub mod boards;
pub mod common;
pub mod paths;
pub mod projects;
pub mod sessions;
pub mod settings;
pub mod tray;

use std::sync::Arc;

use crate::{db, procs::SharedProcs};

/// Managed Tauri state shared by all command handlers.
pub struct AppState {
    pub db: Arc<db::Db>,
    pub procs: SharedProcs,
}
