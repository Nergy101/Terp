//! Pinning a Claude conversation to a Harbor session, so a restart resumes *that* conversation
//! (`claude --resume <id>`) instead of whichever one `--continue` finds latest in the folder.

use std::path::PathBuf;

/// Flags after which the caller (or the agent mode) already decides which conversation runs, or that
/// start a one-shot run with no conversation worth resuming.
const CONVERSATION_FLAGS: &[&str] = &[
    "--resume",
    "-r",
    "--continue",
    "-c",
    "--session-id",
    "--print",
    "-p",
    "--fork-session",
];

pub fn is_claude(cli: &str) -> bool {
    std::path::Path::new(cli)
        .file_name()
        .is_some_and(|name| name == "claude")
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Whether Harbor may add `--session-id` to these arguments.
pub fn can_pin(cli: &str, args: &[String]) -> bool {
    is_claude(cli)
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

/// A conversation only exists once the first message was sent; before that there is nothing to resume.
pub fn can_resume(cwd: &str, id: &str) -> bool {
    transcript_path(cwd, id).is_some_and(|path| path.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn only_plain_claude_sessions_are_pinned() {
        assert!(can_pin("claude", &[]));
        assert!(can_pin(
            "/usr/local/bin/claude",
            &args(&["--model", "opus"])
        ));
        assert!(!can_pin("codex", &[]));
        assert!(!can_pin("claude", &args(&["--continue"])));
        assert!(!can_pin("claude", &args(&["--resume", "abc"])));
        assert!(!can_pin("claude", &args(&["-p", "fix it"])));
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
    }

    #[test]
    fn ids_are_unique_uuids() {
        let (a, b) = (new_id(), new_id());
        assert_ne!(a, b);
        assert_eq!(a.len(), 36);
    }
}
