//! Putting the bundled `terp` on the user's PATH (Settings → Install command-line tool).
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use serde::Serialize;

#[cfg(windows)]
const BINARY: &str = "terp.exe";
#[cfg(not(windows))]
const BINARY: &str = "terp";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CliStatus {
    /// The copy that ships inside the app; absent in a dev build.
    pub bundled: Option<PathBuf>,
    /// Where the command is installed (or would be installed).
    pub install_dir: PathBuf,
    pub installed: bool,
    /// The installed command is the bundled one (not stale after an app update).
    pub up_to_date: bool,
    /// The install folder is on PATH, so a new terminal finds `terp`.
    pub on_path: bool,
}

/// The CLI next to the running app binary: Tauri puts a bundled sidecar there.
pub fn bundled_cli(app_exe: &Path) -> Option<PathBuf> {
    let candidate = app_exe.parent()?.join(BINARY);
    candidate.is_file().then_some(candidate)
}

pub fn dir_on_path(dir: &Path, path_env: &OsStr) -> bool {
    std::env::split_paths(path_env).any(|p| p == dir)
}

/// The system folder when we may write there (no admin prompt), else a folder in the home directory.
pub fn choose_install_dir(home: &Path, system_dir: &Path) -> PathBuf {
    if cfg!(windows) {
        home.join("AppData/Local/Programs/Terp/bin")
    } else if is_writable_dir(system_dir) {
        system_dir.to_path_buf()
    } else {
        home.join(".local/bin")
    }
}

/// The folder most shells already have on PATH.
const SYSTEM_BIN_DIR: &str = "/usr/local/bin";

fn is_writable_dir(dir: &Path) -> bool {
    dir.is_dir()
        && std::fs::metadata(dir).is_ok_and(|m| !m.permissions().readonly())
        && tempfile_probe(dir)
}

/// Can a file really be created here? (Permission bits alone lie for root-owned folders.)
fn tempfile_probe(dir: &Path) -> bool {
    let probe = dir.join(format!(".terp-write-test-{}", std::process::id()));
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(probe);
    ok
}

fn installed_matches(installed: &Path, bundled: &Path) -> bool {
    match (installed.canonicalize(), bundled.canonicalize()) {
        (Ok(a), Ok(b)) if a == b => true,
        // A copy (Windows, or an older install): same size means same build for our purposes.
        _ => match (std::fs::metadata(installed), std::fs::metadata(bundled)) {
            (Ok(a), Ok(b)) => !installed.is_symlink() && a.len() == b.len(),
            _ => false,
        },
    }
}

pub fn status(app_exe: &Path, home: &Path, path_env: &OsStr) -> CliStatus {
    status_in(app_exe, home, path_env, Path::new(SYSTEM_BIN_DIR))
}

pub fn status_in(app_exe: &Path, home: &Path, path_env: &OsStr, system_dir: &Path) -> CliStatus {
    let bundled = bundled_cli(app_exe);
    let install_dir = choose_install_dir(home, system_dir);
    let target = install_dir.join(BINARY);
    let installed = target.exists();
    let up_to_date = match (&bundled, installed) {
        (Some(bundled), true) => installed_matches(&target, bundled),
        _ => false,
    };
    CliStatus {
        bundled,
        on_path: dir_on_path(&install_dir, path_env),
        install_dir,
        installed,
        up_to_date,
    }
}

/// Link (Unix) or copy (Windows) `bundled` into `dir` as `terp`, replacing an older install.
pub fn install_into(bundled: &Path, dir: &Path) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let target = dir.join(BINARY);
    if target.symlink_metadata().is_ok() {
        std::fs::remove_file(&target)?;
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(bundled, &target)?;
    #[cfg(not(unix))]
    std::fs::copy(bundled, &target).map(drop)?;
    Ok(target)
}

/// Install for this user; returns the status afterwards. Errors are readable sentences.
pub fn install(app_exe: &Path, home: &Path, path_env: &OsStr) -> Result<CliStatus, String> {
    install_in(app_exe, home, path_env, Path::new(SYSTEM_BIN_DIR))
}

pub fn install_in(
    app_exe: &Path,
    home: &Path,
    path_env: &OsStr,
    system_dir: &Path,
) -> Result<CliStatus, String> {
    let before = status_in(app_exe, home, path_env, system_dir);
    let bundled = before.bundled.clone().ok_or(
        "this build of Terp has no bundled command-line tool (it ships in release builds)",
    )?;
    install_into(&bundled, &before.install_dir).map_err(|e| {
        format!(
            "could not install into {}: {e}",
            before.install_dir.display()
        )
    })?;
    #[cfg(windows)]
    add_to_user_path(&before.install_dir)?;
    Ok(status_in(app_exe, home, path_env, system_dir))
}

/// Windows: append the folder to the user's PATH (new terminals pick it up).
#[cfg(windows)]
fn add_to_user_path(dir: &Path) -> Result<(), String> {
    let script = format!(
        "$d = '{}'; $p = [Environment]::GetEnvironmentVariable('Path','User'); \
         if (($p -split ';') -notcontains $d) {{ [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $d), 'User') }}",
        dir.display().to_string().replace('\'', "''")
    );
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("could not update PATH: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "could not update PATH: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dir_on_path_matches_whole_entries_only() {
        let path = std::env::join_paths(["/usr/bin", "/home/me/.local/bin"]).unwrap();
        assert!(dir_on_path(Path::new("/home/me/.local/bin"), &path));
        assert!(!dir_on_path(Path::new("/home/me/.local"), &path));
        assert!(!dir_on_path(Path::new("/usr/local/bin"), &path));
    }

    #[cfg(unix)]
    #[test]
    fn install_dir_prefers_the_system_folder_only_when_writable() {
        let dir = tempfile::tempdir().unwrap();
        let home = Path::new("/home/me");
        assert_eq!(choose_install_dir(home, dir.path()), dir.path());
        let missing = dir.path().join("missing");
        assert_eq!(
            choose_install_dir(home, &missing),
            PathBuf::from("/home/me/.local/bin")
        );
    }

    #[test]
    fn no_bundled_cli_means_a_clear_error_and_nothing_installed() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("terp-app");
        std::fs::write(&app, b"").unwrap();
        let err = install_in(&app, dir.path(), OsStr::new(""), dir.path()).unwrap_err();
        assert!(err.contains("no bundled command-line tool"));
    }

    #[cfg(unix)]
    #[test]
    fn install_links_the_bundled_cli_and_replaces_an_old_one() {
        let dir = tempfile::tempdir().unwrap();
        let bundled = dir.path().join("terp");
        std::fs::write(&bundled, b"new").unwrap();
        let bin = dir.path().join("home/.local/bin");

        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("terp"), b"old").unwrap();

        let target = install_into(&bundled, &bin).unwrap();
        assert!(target.is_symlink());
        assert_eq!(std::fs::read(&target).unwrap(), b"new");
        // Running it again is fine.
        install_into(&bundled, &bin).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn status_reports_installed_and_current() {
        let dir = tempfile::tempdir().unwrap();
        let app_dir = dir.path().join("Terp.app/Contents/MacOS");
        std::fs::create_dir_all(&app_dir).unwrap();
        let app = app_dir.join("terp-app");
        std::fs::write(&app, b"").unwrap();
        std::fs::write(app_dir.join("terp"), b"cli").unwrap();
        let home = dir.path().join("home");
        // A system folder that is not writable, so the install goes under `home`, never the real /usr/local/bin.
        let system = dir.path().join("no-such-system-bin");

        let before = status_in(&app, &home, OsStr::new(""), &system);
        assert!(before.bundled.is_some());
        assert!(!before.installed && !before.up_to_date);

        install_into(before.bundled.as_ref().unwrap(), &before.install_dir).unwrap();
        let after = status_in(&app, &home, OsStr::new(""), &system);
        assert!(after.installed && after.up_to_date);
        assert_eq!(after.install_dir, home.join(".local/bin"));
        let on_path = std::env::join_paths([after.install_dir.clone()]).unwrap();
        assert!(status_in(&app, &home, &on_path, &system).on_path);
    }
}
