//! `terp doctor`: is everything in place for the CLI and the app to work together?
use std::path::PathBuf;

use serde::Serialize;

use super::style::Style;
use crate::ipc::client::{Client, ClientError};
use crate::ipc::protocol::PROTOCOL_VERSION;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Check {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

fn check(name: impl Into<String>, ok: bool, detail: impl Into<String>) -> Check {
    Check {
        name: name.into(),
        ok,
        detail: detail.into(),
    }
}

/// The first `name` executable found in `PATH`.
fn find_on_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

fn app_installed() -> Check {
    let bundle = ["/Applications/Terp.app", "~/Applications/Terp.app"]
        .iter()
        .map(|p| match (p.strip_prefix("~/"), dirs::home_dir()) {
            (Some(rest), Some(home)) => home.join(rest),
            _ => PathBuf::from(p),
        })
        .find(|p| p.exists());
    match bundle.or_else(|| find_on_path("terp-app")) {
        Some(path) => check("terp-app installed", true, path.display().to_string()),
        None => check(
            "terp-app installed",
            false,
            "not found in /Applications or on PATH",
        ),
    }
}

#[cfg(unix)]
fn socket_check() -> Check {
    use std::os::unix::fs::PermissionsExt;
    let Ok(path) = crate::ipc::socket_path() else {
        return check("socket", false, "no home directory");
    };
    match std::fs::metadata(&path) {
        Ok(meta) => {
            let mode = meta.permissions().mode() & 0o777;
            check(
                "socket",
                mode == 0o600,
                format!("{} (mode {mode:o})", path.display()),
            )
        }
        Err(_) => check(
            "socket",
            false,
            format!("{} does not exist", path.display()),
        ),
    }
}

#[cfg(not(unix))]
fn socket_check() -> Check {
    check("socket", true, "named pipe terp-<username>")
}

fn app_checks() -> Vec<Check> {
    match Client::connect("terp-doctor") {
        Ok(mut client) => {
            let version = client
                .call(
                    "hello",
                    serde_json::json!({ "protocol": PROTOCOL_VERSION, "client": "terp-doctor" }),
                )
                .ok()
                .and_then(|v| v["app_version"].as_str().map(String::from))
                .unwrap_or_else(|| "?".to_string());
            vec![
                check("terp-app running", true, format!("version {version}")),
                check(
                    "protocol",
                    true,
                    format!("v{PROTOCOL_VERSION} on both sides"),
                ),
            ]
        }
        Err(ClientError::NotRunning) => vec![
            check(
                "terp-app running",
                false,
                "not running (open it, or run `terp open`)",
            ),
            check("protocol", false, "cannot check without the app"),
        ],
        Err(e) => vec![
            check("terp-app running", false, e.to_string()),
            check("protocol", false, e.to_string()),
        ],
    }
}

pub fn run_checks() -> Vec<Check> {
    let mut checks = vec![app_installed()];
    checks.extend(app_checks());
    checks.push(socket_check());
    checks.push(match find_on_path("terp") {
        Some(path) => check("terp on PATH", true, path.display().to_string()),
        None => check(
            "terp on PATH",
            false,
            "install it from Terp → Settings → Install command-line tool",
        ),
    });
    let config = crate::config::terp_dir()
        .map(|d| d.join("config.toml"))
        .ok();
    checks.push(match config {
        Some(path) if path.exists() => check("config", true, path.display().to_string()),
        Some(path) => check("config", false, format!("{} not found yet", path.display())),
        None => check("config", false, "no home directory"),
    });
    checks.extend(dep_checks());
    checks
}

/// One check per external tool in the dependency catalog. Missing optional tools
/// don't fail the run (Terp has a fallback), but they are still shown as not installed.
fn dep_checks() -> Vec<Check> {
    crate::deps::statuses()
        .into_iter()
        .map(|dep| {
            let label = if dep.required {
                dep.label.to_string()
            } else {
                format!("{} (optional)", dep.label)
            };
            if dep.installed {
                check(&label, true, dep.found.join(", "))
            } else if dep.required {
                check(
                    &label,
                    false,
                    format!("not found on PATH — install: {}", dep.install_url),
                )
            } else {
                check(
                    &label,
                    true,
                    format!(
                        "not installed — Terp falls back without it — install: {}",
                        dep.install_url
                    ),
                )
            }
        })
        .collect()
}

pub fn render(checks: &[Check], style: Style) -> String {
    checks
        .iter()
        .map(|c| {
            let mark = if c.ok {
                style.green("✓")
            } else {
                style.red("✗")
            };
            format!("{mark} {:<24} {}\n", c.name, style.dim(&c.detail))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_marks_each_check() {
        let checks = vec![check("a", true, "fine"), check("b", false, "broken")];
        let text = render(&checks, Style { color: false });
        assert!(text.contains("✓ a"));
        assert!(text.contains("✗ b"));
        assert!(text.contains("broken"));
    }
}
