//! Integration adapters — one trait per external system.
//! Each tool (Linear, ADO, swrm, worktrunk, git, agent CLIs) gets an adapter.
//! M1 ships the VCS + WorktreeTool + Board stubs; trackers land in M3.

pub mod board;
pub mod tracker;
pub mod vcs;
pub mod worktree;

pub use board::{Board, SwrmBoard, SwrmBoardAdapter};
pub use tracker::TrackerKind;
