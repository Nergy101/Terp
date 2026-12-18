//! Tauri command handlers, grouped by domain.
//!
//! - [`projects`] — scanning, project cache, git ops, worktrees
//! - [`sessions`] — pty sessions, history, saved sessions
//! - [`agents`] — agent task / planning sessions
//! - [`settings`] — config, roots, bookmarks, agent modes, presets, external apps
//! - [`boards`] — swrm boards, worktree overview, PRs, tickets, begin-work
//! - [`cli`] — install the bundled `terp` command-line tool
//! - [`stats`] — the Wrapped event log: frontend events, summary, export, wipe
//! - [`paths`] — path completion for text inputs
//! - [`attention`] — "needs you": watched session, alert policy, snooze

pub mod agents;
pub mod attention;
pub mod boards;
pub mod cli;
pub mod dock;
pub mod paths;
pub mod projects;
pub mod sessions;
pub mod settings;
pub mod stats;
pub mod workflows;

/// Managed Tauri state shared by all command handlers: the same core the CLI uses.
pub type AppState = std::sync::Arc<terp_core::Core>;
