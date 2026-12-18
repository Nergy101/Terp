//! Commands that steer the running app: open, new, send, kill. They need the app, so they launch it when asked to.
use std::io::{BufRead, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::data;
use super::style::Style;
use crate::ipc::client::{Client, ClientError};

/// Exit code when the app isn't running and `--no-launch` forbids starting it.
pub const EXIT_APP_NOT_RUNNING: u8 = 3;
const LAUNCH_WAIT: Duration = Duration::from_secs(10);
const RETRY_EVERY: Duration = Duration::from_millis(250);

/// How a control command ended without success.
pub enum Failure {
    Message(String),
    AppNotRunning,
}

impl From<ClientError> for Failure {
    fn from(e: ClientError) -> Self {
        match e {
            ClientError::NotRunning => Failure::AppNotRunning,
            other => Failure::Message(other.to_string()),
        }
    }
}

pub fn exit_code(result: Result<(), Failure>) -> ExitCode {
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(Failure::AppNotRunning) => {
            eprintln!("terp: Terp isn't running (start it, or drop --no-launch)");
            ExitCode::from(EXIT_APP_NOT_RUNNING)
        }
        Err(Failure::Message(message)) => {
            eprintln!("terp: {message}");
            ExitCode::from(super::EXIT_ERROR)
        }
    }
}

/// The nearest folder at or above `start` that holds a `.git`, else `start` itself.
pub fn git_root(start: &Path) -> PathBuf {
    start
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .unwrap_or(start)
        .to_path_buf()
}

fn launch_app() -> std::io::Result<()> {
    let exe_name = if cfg!(windows) {
        "terp-app.exe"
    } else {
        "terp-app"
    };
    let sibling = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join(exe_name)))
        .filter(|path| path.is_file());
    if let Some(app) = sibling {
        return Command::new(app).spawn().map(drop);
    }
    if cfg!(target_os = "macos") {
        return Command::new("open").args(["-a", "Terp"]).status().map(drop);
    }
    Command::new("terp-app").spawn().map(drop)
}

/// Connect to the app, starting it first (and waiting up to ten seconds) unless `no_launch`.
pub fn connect_or_launch(no_launch: bool) -> Result<Client, Failure> {
    match data::connect() {
        Ok(client) => return Ok(client),
        Err(ClientError::NotRunning) if no_launch => return Err(Failure::AppNotRunning),
        Err(ClientError::NotRunning) => {}
        Err(other) => return Err(other.into()),
    }
    launch_app().map_err(|e| Failure::Message(format!("could not start Terp: {e}")))?;
    let deadline = Instant::now() + LAUNCH_WAIT;
    loop {
        match data::connect() {
            Ok(client) => return Ok(client),
            Err(ClientError::NotRunning) if Instant::now() < deadline => {
                std::thread::sleep(RETRY_EVERY)
            }
            Err(ClientError::NotRunning) => {
                return Err(Failure::Message(
                    "Terp did not come up within 10 seconds".into(),
                ))
            }
            Err(other) => return Err(other.into()),
        }
    }
}

pub fn open(path: Option<PathBuf>, no_launch: bool) -> Result<(), Failure> {
    let start = match path {
        Some(path) => path,
        None => std::env::current_dir().map_err(|e| Failure::Message(e.to_string()))?,
    };
    let target = git_root(&start.canonicalize().unwrap_or(start));
    let mut client = connect_or_launch(no_launch)?;
    client.call("projects.open", json!({ "path": target }))?;
    Ok(())
}

pub struct NewSession {
    pub agent: String,
    pub cwd: Option<PathBuf>,
    pub worktree: Option<String>,
    pub mode: Option<String>,
    pub goal: Option<String>,
    pub args: Vec<String>,
}

/// Start an agent; returns the new session id.
pub fn new_session(request: NewSession, no_launch: bool) -> Result<Value, Failure> {
    let cwd = match request.cwd {
        Some(cwd) => cwd,
        None => std::env::current_dir().map_err(|e| Failure::Message(e.to_string()))?,
    };
    let mut client = connect_or_launch(no_launch)?;
    Ok(client.call(
        "sessions.spawn",
        json!({
            "agent": request.agent,
            "cwd": cwd,
            "worktree": request.worktree,
            "mode": request.mode,
            "goal": request.goal,
            "args": request.args,
        }),
    )?)
}

/// Type into a session; `enter` adds the carriage return that submits it.
pub fn send(id: u64, text: &str, enter: bool, no_launch: bool) -> Result<(), Failure> {
    let data = if enter {
        format!("{text}\r")
    } else {
        text.to_string()
    };
    let mut client = connect_or_launch(no_launch)?;
    client.call("sessions.write", json!({ "id": id, "data": data }))?;
    Ok(())
}

/// Notify Terp's attention tracker directly from an agent lifecycle hook.
pub fn signal(
    state: &str,
    session_id: Option<u64>,
    message: Option<String>,
    no_launch: bool,
) -> Result<(), Failure> {
    let id = match session_id {
        Some(id) => id,
        None => std::env::var("TERP_SESSION_ID")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .ok_or_else(|| {
                Failure::Message(
                    "no session id (pass --session <id> or run inside a Terp session)".into(),
                )
            })?,
    };
    let mut client = connect_or_launch(no_launch)?;
    client.call(
        "attention.signal",
        json!({ "session_id": id, "state": state, "message": message }),
    )?;
    Ok(())
}

fn confirmed(question: &str) -> bool {
    eprint!("{question} [y/N] ");
    let _ = std::io::stderr().flush();
    let mut answer = String::new();
    std::io::stdin().lock().read_line(&mut answer).is_ok()
        && answer.trim().eq_ignore_ascii_case("y")
}

pub fn kill(id: u64, yes: bool, style: Style, no_launch: bool) -> Result<(), Failure> {
    let mut client = connect_or_launch(no_launch)?;
    if !yes {
        if !std::io::stdin().is_terminal() {
            return Err(Failure::Message(
                "not a terminal: pass -y to stop the session".into(),
            ));
        }
        let sessions = data::live_sessions(&mut client)?;
        let what = sessions.iter().find(|s| s.id == id).map_or_else(
            || format!("session {id}"),
            |s| format!("session {id} ({} · {})", s.agent, s.project),
        );
        if !confirmed(&format!("Stop {}?", style.bold(&what))) {
            return Err(Failure::Message("cancelled".into()));
        }
    }
    client.call("sessions.kill", json!({ "id": id }))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_root_walks_up_to_the_repository() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        let nested = repo.join("src/deep");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::create_dir(repo.join(".git")).unwrap();
        assert_eq!(git_root(&nested), repo);
        assert_eq!(git_root(&repo), repo);
        let plain = dir.path().join("plain");
        std::fs::create_dir(&plain).unwrap();
        assert_eq!(git_root(&plain), plain);
    }
}
