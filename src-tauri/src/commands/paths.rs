//! Filesystem helpers for the UI.
use std::path::Path;

use terp_core::pathcomplete::{self, PathCompletion};

/// Tab-completion for path fields. `base` is the folder relative paths are resolved against.
#[tauri::command]
pub async fn complete_path(
    typed: String,
    base: Option<String>,
    dirs_only: bool,
) -> Result<Vec<PathCompletion>, String> {
    Ok(pathcomplete::complete(
        &typed,
        base.as_deref().map(Path::new),
        dirs_only,
    ))
}
