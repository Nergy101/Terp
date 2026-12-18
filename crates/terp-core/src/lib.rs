//! terp-core: everything Terp knows how to do, without a window.
//!
//! The desktop app (`terp-app`) and the `terp` CLI both build on this crate.
use std::sync::Arc;

pub mod activity;
pub mod adapters;
pub mod agent_import;
pub mod attention;
pub mod begin_work;
pub mod cli;
pub mod cli_install;
pub mod common;
pub mod config;
pub mod conversations;
pub mod db;
pub mod deps;
pub mod events;
pub mod foreground;
pub mod git;
pub mod icons;
pub mod indexer;
pub mod ipc;
pub mod migrate;
pub mod pathcomplete;
pub mod procs;
pub mod prs;
pub mod sessions;
pub mod stacks;
pub mod status;
pub mod summarize;
pub mod workflows;
pub mod worktrees;

use events::EventSink;

/// Shared state every frontend (app, CLI, tests) hands to the service functions.
pub struct Core {
    pub db: Arc<db::Db>,
    pub procs: procs::SharedProcs,
    pub sink: Arc<dyn EventSink>,
    /// Decides which agent sessions need the user; shared so every frontend sees the same answer.
    pub attention: Arc<attention::Attention>,
    /// Multi-agent workflow runs (sequences + races); started via `workflows::Workflows::start`.
    pub workflows: Arc<workflows::Workflows>,
}

/// Debug helper for `examples/scan.rs`.
pub fn debug_scan() -> Result<usize, String> {
    let r = indexer::scan_roots().map_err(|e| e.to_string())?;
    Ok(r.projects.len())
}
