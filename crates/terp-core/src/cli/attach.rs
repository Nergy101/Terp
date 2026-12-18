//! `terp attach`: use a running session from this terminal. Ctrl-] lets go and leaves the session running.
use super::data;
use crate::status::SessionInfo;

/// The byte Ctrl-] sends.
pub const DETACH_BYTE: u8 = 0x1d;

/// Which session a word means: an id, or the one agent or project of that name.
pub fn resolve_target(sessions: &[SessionInfo], query: &str) -> Result<u64, String> {
    if let Ok(id) = query.parse::<u64>() {
        return if sessions.iter().any(|s| s.id == id) {
            Ok(id)
        } else {
            Err(format!("no session with id {id}"))
        };
    }
    let matching: Vec<&SessionInfo> = sessions
        .iter()
        .filter(|s| s.agent == query || s.project == query)
        .collect();
    match matching.as_slice() {
        [] => Err(format!("no session matches {query:?} (see `terp ls`)")),
        [only] => Ok(only.id),
        many => {
            let ids: Vec<String> = many
                .iter()
                .map(|s| format!("{} ({} · {})", s.id, s.agent, s.project))
                .collect();
            Err(format!(
                "{query:?} matches several sessions: {}",
                ids.join(", ")
            ))
        }
    }
}

/// What to pass on to the session from a chunk of typing, and whether Ctrl-] was pressed in it.
pub fn split_detach(typed: &[u8]) -> (&[u8], bool) {
    match typed.iter().position(|b| *b == DETACH_BYTE) {
        Some(at) => (&typed[..at], true),
        None => (typed, false),
    }
}

pub fn resolve(query: &str, no_launch: bool) -> Result<u64, super::control::Failure> {
    let mut client = super::control::connect_or_launch(no_launch)?;
    let sessions = data::live_sessions(&mut client)?;
    resolve_target(&sessions, query).map_err(super::control::Failure::Message)
}

#[cfg(unix)]
pub use terminal::attach;

#[cfg(not(unix))]
pub fn attach(_id: u64, _no_launch: bool) -> Result<(), super::control::Failure> {
    Err(super::control::Failure::Message(
        "attach isn't supported on Windows yet".into(),
    ))
}

#[cfg(unix)]
mod terminal {
    use std::io::{Read, Write};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::{channel, RecvTimeoutError};
    use std::sync::Arc;
    use std::time::Duration;

    use base64::Engine as _;
    use serde_json::json;

    use super::split_detach;
    use crate::cli::control::{connect_or_launch, Failure};

    /// Puts the terminal in raw mode and puts it back however we leave, panics included.
    struct RawMode;

    impl RawMode {
        fn enter() -> Result<Self, Failure> {
            crossterm::terminal::enable_raw_mode().map_err(|e| Failure::Message(e.to_string()))?;
            Ok(Self)
        }
    }

    impl Drop for RawMode {
        fn drop(&mut self) {
            let _ = crossterm::terminal::disable_raw_mode();
        }
    }

    fn decode(b64: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD
            .decode(b64)
            .unwrap_or_default()
    }

    fn print_bytes(bytes: &[u8]) {
        let mut out = std::io::stdout().lock();
        let _ = out.write_all(bytes);
        let _ = out.flush();
    }

    pub fn attach(id: u64, no_launch: bool) -> Result<(), Failure> {
        use std::io::IsTerminal;
        if !std::io::stdin().is_terminal() || !std::io::stdout().is_terminal() {
            return Err(Failure::Message("attach needs a terminal".into()));
        }
        let mut control = connect_or_launch(no_launch)?;
        let mut listener = connect_or_launch(no_launch)?;
        let finished = Arc::new(AtomicBool::new(false));
        let guard = RawMode::enter()?;

        let finished_by_stream = finished.clone();
        let stream = std::thread::spawn(move || {
            let result = listener.stream("sessions.attach", json!({ "id": id }), |event, data| {
                match event {
                    "replay" => {
                        // Start from a clean screen so the replay draws what the session shows.
                        print_bytes(b"\x1b[2J\x1b[H");
                        for chunk in data["chunks"].as_array().into_iter().flatten() {
                            print_bytes(&decode(chunk.as_str().unwrap_or_default()));
                        }
                    }
                    "output" => print_bytes(&decode(data["b64"].as_str().unwrap_or_default())),
                    "exit" => return false,
                    _ => {}
                }
                true
            });
            finished_by_stream.store(true, Ordering::SeqCst);
            result
        });

        let (typed_tx, typed_rx) = channel::<Vec<u8>>();
        std::thread::spawn(move || {
            let mut stdin = std::io::stdin().lock();
            let mut buf = [0u8; 1024];
            while let Ok(n) = stdin.read(&mut buf) {
                if n == 0 || typed_tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });

        let mut size = (0u16, 0u16);
        let mut detached = false;
        while !finished.load(Ordering::SeqCst) && !detached {
            if let Ok((cols, rows)) = crossterm::terminal::size() {
                if (cols, rows) != size {
                    size = (cols, rows);
                    let _ = control.call(
                        "sessions.resize",
                        json!({ "id": id, "rows": rows, "cols": cols }),
                    );
                }
            }
            match typed_rx.recv_timeout(Duration::from_millis(100)) {
                Ok(typed) => {
                    let (forward, detach) = split_detach(&typed);
                    if !forward.is_empty() {
                        let data = String::from_utf8_lossy(forward).into_owned();
                        let _ = control.call("sessions.write", json!({ "id": id, "data": data }));
                    }
                    detached = detach;
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }

        drop(guard);
        println!();
        if detached {
            eprintln!("[detached from session {id}; it keeps running]");
            return Ok(());
        }
        match stream.join() {
            Ok(Ok(())) => eprintln!("[session {id} ended]"),
            Ok(Err(e)) => return Err(Failure::Message(e.to_string())),
            Err(_) => {
                return Err(Failure::Message(
                    "the output reader stopped unexpectedly".into(),
                ))
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: u64, agent: &str, project: &str) -> SessionInfo {
        SessionInfo {
            id,
            agent: agent.into(),
            is_agent: true,
            cwd: format!("/code/{project}"),
            project: project.into(),
            state: "working".into(),
            started_at: 0,
            last_output_at: 0,
            goal: None,
        }
    }

    #[test]
    fn targets_resolve_by_id_agent_or_project() {
        let all = [
            session(1, "claude", "terp"),
            session(2, "vibe", "docs"),
            session(3, "claude", "docs"),
        ];
        assert_eq!(resolve_target(&all, "2"), Ok(2));
        assert_eq!(resolve_target(&all, "vibe"), Ok(2));
        assert_eq!(resolve_target(&all, "terp"), Ok(1));
    }

    #[test]
    fn ambiguous_and_missing_targets_say_why() {
        let all = [session(1, "claude", "terp"), session(3, "claude", "docs")];
        let several = resolve_target(&all, "claude").unwrap_err();
        assert!(several.contains("several") && several.contains("1 (claude · terp)"));
        assert!(resolve_target(&all, "9")
            .unwrap_err()
            .contains("no session with id 9"));
        assert!(resolve_target(&all, "ghost")
            .unwrap_err()
            .contains("no session matches"));
    }

    #[test]
    fn ctrl_bracket_detaches_and_keeps_what_was_typed_before_it() {
        assert_eq!(split_detach(b"ls\r"), (&b"ls\r"[..], false));
        assert_eq!(split_detach(b"ab\x1dcd"), (&b"ab"[..], true));
        assert_eq!(split_detach(b"\x1d"), (&b""[..], true));
    }
}
