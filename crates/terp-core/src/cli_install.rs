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

/// Marks the lines Terp adds to a shell profile, so they are written once and can be found again.
const PROFILE_MARKER: &str = "# >>> terp command line >>>";
const PROFILE_END: &str = "# <<< terp command line <<<";

/// The shell profiles a folder gets added to: zsh always (macOS default), bash and fish when they are in use.
fn profile_files(home: &Path) -> Vec<(PathBuf, bool)> {
    let fish = home.join(".config/fish");
    let mut files = vec![(home.join(".zshrc"), false)];
    for bash in [".bashrc", ".bash_profile"] {
        if home.join(bash).is_file() {
            files.push((home.join(bash), false));
        }
    }
    if fish.is_dir() {
        files.push((fish.join("conf.d/terp.fish"), true));
    }
    files
}

fn profile_block(dir: &Path, fish: bool) -> String {
    let line = if fish {
        format!("fish_add_path \"{}\"", dir.display())
    } else {
        format!("export PATH=\"{}:$PATH\"", dir.display())
    };
    format!("\n{PROFILE_MARKER}\n{line}\n{PROFILE_END}\n")
}

/// Put `dir` on PATH for new terminals by appending to the user's shell profiles (once). Returns the files changed.
pub fn add_to_shell_profiles(home: &Path, dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut changed = Vec::new();
    for (file, fish) in profile_files(home) {
        let existing = std::fs::read_to_string(&file).unwrap_or_default();
        if existing.contains(PROFILE_MARKER) {
            continue;
        }
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&file, format!("{existing}{}", profile_block(dir, fish)))?;
        changed.push(file);
    }
    Ok(changed)
}

/// Has Terp already put the folder on PATH through a shell profile (it takes effect in new terminals)?
pub fn profiles_configured(home: &Path) -> bool {
    profile_files(home)
        .iter()
        .any(|(file, _)| std::fs::read_to_string(file).is_ok_and(|t| t.contains(PROFILE_MARKER)))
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

fn same_bytes(a: &Path, b: &Path) -> bool {
    matches!((std::fs::read(a), std::fs::read(b)), (Ok(a), Ok(b)) if a == b)
}

fn installed_matches(installed: &Path, bundled: &Path) -> bool {
    match (installed.canonicalize(), bundled.canonicalize()) {
        (Ok(a), Ok(b)) if a == b => true,
        // A copy (Windows, or an older install) is current only when it is byte for byte the bundled
        // one; a link to some other file is stale (it is not what the app ships now).
        _ => !installed.is_symlink() && same_bytes(installed, bundled),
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
        on_path: dir_on_path(&install_dir, path_env)
            || (cfg!(unix) && install_dir.starts_with(home) && profiles_configured(home)),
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
    // A folder inside the home directory is on nobody's PATH by default: add it to the shell profiles.
    #[cfg(unix)]
    if before.install_dir.starts_with(home) && !before.on_path {
        add_to_shell_profiles(home, &before.install_dir)
            .map_err(|e| format!("installed, but could not update your shell profile: {e}"))?;
    }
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

    #[cfg(unix)]
    #[test]
    fn profiles_get_the_folder_once() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join(".bashrc"), "alias x=y\n").unwrap();
        std::fs::create_dir_all(home.path().join(".config/fish")).unwrap();
        let dir = home.path().join(".local/bin");

        let first = add_to_shell_profiles(home.path(), &dir).unwrap();
        assert_eq!(first.len(), 3); // .zshrc (created), .bashrc, fish conf.d
        let zsh = std::fs::read_to_string(home.path().join(".zshrc")).unwrap();
        assert!(zsh.contains(&format!("export PATH=\"{}:$PATH\"", dir.display())));
        let bash = std::fs::read_to_string(home.path().join(".bashrc")).unwrap();
        assert!(bash.starts_with("alias x=y\n"), "existing content is kept");
        let fish =
            std::fs::read_to_string(home.path().join(".config/fish/conf.d/terp.fish")).unwrap();
        assert!(fish.contains("fish_add_path"));

        assert!(profiles_configured(home.path()));
        assert!(
            add_to_shell_profiles(home.path(), &dir).unwrap().is_empty(),
            "second run changes nothing"
        );
        let again = std::fs::read_to_string(home.path().join(".zshrc")).unwrap();
        assert_eq!(again.matches(PROFILE_MARKER).count(), 1);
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

    #[test]
    fn a_copy_of_the_same_size_but_another_build_is_out_of_date() {
        let dir = tempfile::tempdir().unwrap();
        let bundled = dir.path().join("bundled-terp");
        let installed = dir.path().join("installed-terp");
        std::fs::write(&bundled, b"build-2").unwrap();
        std::fs::write(&installed, b"build-1").unwrap();
        assert!(!installed_matches(&installed, &bundled));

        std::fs::write(&installed, b"build-2").unwrap();
        assert!(installed_matches(&installed, &bundled));
    }
}
