//! Pinning and resuming specific agent conversations across Terp restarts.
//!
//! Supported CLIs:
//! - `claude`: `--session-id <uuid>` to pin, `--resume <id>` to resume, `--fork-session` to fork.
//! - `vibe`:   `--session-id <uuid>` to pin, `--resume <id>` to resume.
//! - `opencode`: `--session <id>` to resume an existing session from `opencode.db`.
//! - `hermes`: `--resume <id>` to resume an existing session by id/title.

use std::path::{Path, PathBuf};

/// Flags after which the caller (or the agent mode) already decides which conversation runs, or that
/// start a one-shot run with no conversation worth resuming.
const CONVERSATION_FLAGS: &[&str] = &[
    "--resume",
    "-r",
    "--continue",
    "-c",
    "--session-id",
    "--session",
    "-s",
    "--print",
    "-p",
    "--fork-session",
];

fn cli_base(cli: &str) -> String {
    Path::new(cli)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

pub fn is_claude(cli: &str) -> bool {
    cli_base(cli) == "claude"
}

pub fn is_vibe(cli: &str) -> bool {
    cli_base(cli) == "vibe"
}

pub fn is_opencode(cli: &str) -> bool {
    cli_base(cli) == "opencode"
}

pub fn is_hermes(cli: &str) -> bool {
    cli_base(cli) == "hermes"
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Whether Terp may pass `--session-id <uuid>` to pin a fresh conversation for this CLI.
pub fn can_pin(cli: &str, args: &[String]) -> bool {
    (is_claude(cli) || is_vibe(cli))
        && !args
            .iter()
            .any(|a| CONVERSATION_FLAGS.contains(&a.as_str()))
}

pub fn pin_args(id: &str) -> Vec<String> {
    vec!["--session-id".into(), id.into()]
}

pub fn resume_args(id: &str) -> Vec<String> {
    vec!["--resume".into(), id.into()]
}

/// CLI-specific resume arguments for a pinned conversation ID.
pub fn resume_args_for(cli: &str, id: &str) -> Option<Vec<String>> {
    if is_claude(cli) || is_vibe(cli) || is_hermes(cli) {
        Some(vec!["--resume".into(), id.into()])
    } else if is_opencode(cli) {
        Some(vec!["--session".into(), id.into()])
    } else {
        None
    }
}

/// `~/.claude/projects/<folder with every non-alphanumeric character turned into '-'>/<id>.jsonl`
pub fn transcript_path(cwd: &str, id: &str) -> Option<PathBuf> {
    let folder: String = cwd
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let home = dirs::home_dir()?;
    Some(
        home.join(".claude/projects")
            .join(folder)
            .join(format!("{id}.jsonl")),
    )
}

/// Whether Vibe's local session index contains `id`.
fn vibe_has_session(home: &Path, id: &str) -> bool {
    let index_path = home.join(".vibe/logs/session/unified/.session-index.json");
    let Ok(raw) = std::fs::read_to_string(index_path) else {
        return false;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    json.get("entries")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|entries| {
            entries.iter().any(|entry| {
                entry.get("session_id").and_then(|v| v.as_str()) == Some(id)
                    || entry.pointer("/session/id").and_then(|v| v.as_str()) == Some(id)
                    || entry
                        .pointer("/identity/session_id")
                        .and_then(|v| v.as_str())
                        == Some(id)
            })
        })
}

/// Whether OpenCode's local SQLite store contains `id`.
fn opencode_has_session(home: &Path, id: &str) -> bool {
    let db_path = home.join(".local/share/opencode/opencode.db");
    let Ok(conn) =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return false;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_millis(250));
    ["session_v2", "session"].iter().any(|table| {
        let query = format!("SELECT 1 FROM {table} WHERE id = ?1 LIMIT 1");
        conn.prepare(&query)
            .and_then(|mut stmt| stmt.exists([id]))
            .unwrap_or(false)
    })
}

/// A conversation only exists once something was saved in the agent's store;
/// before that there is nothing to resume (except Hermes, which accepts id or title directly).
pub fn can_resume(cwd: &str, id: &str) -> bool {
    transcript_path(cwd, id).is_some_and(|path| path.is_file())
}

/// CLI-aware resume check for `claude`, `vibe`, `opencode`, and `hermes`.
pub fn can_resume_for(cli: &str, cwd: &str, id: &str) -> bool {
    if id.trim().is_empty() {
        return false;
    }
    if is_claude(cli) {
        return can_resume(cwd, id);
    }
    if is_vibe(cli) {
        return dirs::home_dir().is_some_and(|home| vibe_has_session(&home, id));
    }
    if is_opencode(cli) {
        return dirs::home_dir().is_some_and(|home| opencode_has_session(&home, id));
    }
    if is_hermes(cli) {
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn pins_claude_and_vibe_sessions_unless_flags_override() {
        assert!(can_pin("claude", &[]));
        assert!(can_pin("vibe", &[]));
        assert!(can_pin(
            "/usr/local/bin/claude",
            &args(&["--model", "opus"])
        ));
        assert!(!can_pin("codex", &[]));
        assert!(!can_pin("opencode", &[]));
        assert!(!can_pin("hermes", &[]));
        assert!(!can_pin("claude", &args(&["--continue"])));
        assert!(!can_pin("vibe", &args(&["--resume", "abc"])));
        assert!(!can_pin("claude", &args(&["-p", "fix it"])));
    }

    #[test]
    fn resume_args_match_each_supported_cli() {
        assert_eq!(
            resume_args_for("claude", "abc"),
            Some(args(&["--resume", "abc"]))
        );
        assert_eq!(
            resume_args_for("vibe", "abc"),
            Some(args(&["--resume", "abc"]))
        );
        assert_eq!(
            resume_args_for("hermes", "abc"),
            Some(args(&["--resume", "abc"]))
        );
        assert_eq!(
            resume_args_for("opencode", "ses_1"),
            Some(args(&["--session", "ses_1"]))
        );
        assert_eq!(resume_args_for("codex", "abc"), None);
    }

    #[test]
    fn vibe_session_lookup_reads_session_index() {
        let dir = tempfile::tempdir().unwrap();
        let unified = dir.path().join(".vibe/logs/session/unified");
        std::fs::create_dir_all(&unified).unwrap();
        std::fs::write(
            unified.join(".session-index.json"),
            r#"{"entries":[{"session_id":"uuid-123","session":{"id":"uuid-123"}}]}"#,
        )
        .unwrap();
        assert!(vibe_has_session(dir.path(), "uuid-123"));
        assert!(!vibe_has_session(dir.path(), "missing"));
    }

    #[test]
    fn transcript_folder_matches_claudes_naming() {
        let path = transcript_path("/Users/chris/code/Harbor", "abc").unwrap();
        assert!(
            path.ends_with(".claude/projects/-Users-chris-code-Harbor/abc.jsonl"),
            "{path:?}"
        );
        let dotted = transcript_path("/a/b.c/d_e", "x").unwrap();
        assert!(dotted.ends_with("-a-b-c-d-e/x.jsonl"), "{dotted:?}");
    }

    #[test]
    fn unknown_conversations_cannot_be_resumed() {
        assert!(!can_resume("/definitely/not/a/folder", &new_id()));
        assert!(!can_resume_for(
            "claude",
            "/definitely/not/a/folder",
            &new_id()
        ));
        assert!(!can_resume_for("hermes", "/tmp", "  "));
    }

    #[test]
    fn ids_are_unique_uuids() {
        let (a, b) = (new_id(), new_id());
        assert_ne!(a, b);
        assert_eq!(a.len(), 36);
    }
}
