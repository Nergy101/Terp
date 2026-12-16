//! Settings → "Install command-line tool".
use terp_core::cli_install::{self, CliStatus};

fn context() -> Result<(std::path::PathBuf, std::path::PathBuf, std::ffi::OsString), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let home = dirs::home_dir().ok_or("no home directory")?;
    Ok((exe, home, std::env::var_os("PATH").unwrap_or_default()))
}

#[tauri::command]
pub fn cli_status() -> Result<CliStatus, String> {
    let (exe, home, path) = context()?;
    Ok(cli_install::status(&exe, &home, &path))
}

#[tauri::command]
pub fn install_cli() -> Result<CliStatus, String> {
    let (exe, home, path) = context()?;
    cli_install::install(&exe, &home, &path)
}

/// Settings → Dependencies: every external tool Terp uses, whether it is
/// installed on this machine, and where to install it (docs page + vendor page).
#[tauri::command]
pub fn dependency_status() -> Vec<terp_core::deps::DepStatus> {
    terp_core::deps::statuses()
}
