//! Helpers shared by several command modules.
use serde::{Deserialize, Serialize};

use crate::{config, db, git};

/// Metadata-only history is cheap to retain; imports can contain many older sessions.
pub const HISTORY_LIMIT: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub cli: String,
    #[serde(default)]
    pub is_agent: Option<bool>,
    pub cwd: String,
    pub goal: Option<String>,
    pub started_at: i64,
    /// Explicit model flag used for this spawn, if one was supplied.
    #[serde(default)]
    pub model: Option<String>,
    /// Stable ID from an external agent session store, used to deduplicate imports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_id: Option<String>,
    /// Agent CLI store this entry was imported from; absent for Terp-created history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imported_from: Option<String>,
}

/// Append a spawned session to the persistent history (capped, newest last).
pub fn record_history(db: &db::Db, cli: &str, cwd: &str, goal: Option<&str>, args: &[String]) {
    let cfg = config::config_path()
        .ok()
        .and_then(|path| config::load_config_from(&path).ok());
    record_history_with_config(db, cfg.as_ref(), cli, cwd, goal, args);
}

/// History recording with an already-loaded config, avoiding a second config
/// read (and any first-run config materialization) during session spawning.
pub fn record_history_with_config(
    db: &db::Db,
    cfg: Option<&config::TerpConfig>,
    cli: &str,
    cwd: &str,
    goal: Option<&str>,
    args: &[String],
) {
    // Only configured agents can be resumed; plain shells are noise in the
    // history. The config check also covers custom agent IDs and paths.
    let is_agent = cfg
        .map(|cfg| {
            config::agent_list(cfg).contains(&config::agent_base(cli))
                || crate::foreground::is_agent_cli(cli)
        })
        .unwrap_or_else(|| matches!(cli, "claude" | "vibe" | "codex" | "gemini" | "opencode"));
    if !is_agent {
        return;
    }
    let mut list: Vec<HistoryEntry> = db
        .get_kv("session_history")
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    list.push(HistoryEntry {
        cli: cli.to_string(),
        is_agent: Some(true),
        cwd: cwd.to_string(),
        goal: goal.map(|s| s.to_string()),
        started_at: chrono::Utc::now().timestamp(),
        model: crate::foreground::model_from_args(cli, args),
        external_id: None,
        imported_from: None,
    });
    if list.len() > HISTORY_LIMIT {
        list = list.split_off(list.len() - HISTORY_LIMIT);
    }
    if let Ok(raw) = serde_json::to_string(&list) {
        let _ = db.set_kv("session_history", &raw);
    }
}

/// First meaningful line of a prompt, trimmed to ~80 chars, as a session title.
pub fn summarize_goal(text: &str) -> String {
    let line = text
        .lines()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let mut s: String = line.chars().take(80).collect();
    if line.chars().count() > 80 {
        s.push('…');
    }
    s
}

/// Mode/permission flags for `cli` from `config.agent_modes`, unless the
/// caller already passed the same mode flag (explicit override wins).
pub fn agent_mode_args(cfg: &config::TerpConfig, cli: &str, args: &[String]) -> Vec<String> {
    let Some(mode) = config::mode_for_agent(cfg, cli) else {
        return Vec::new();
    };
    let flags = config::agent_mode_args(cfg, cli, Some(mode.as_str()));
    // If the caller's own args already specify a policy/mode, don't add ours.
    let dup = flags.iter().any(|f| {
        f.starts_with("--")
            && args
                .iter()
                .any(|a| a == f || a.starts_with(&format!("{f}=")))
    });
    if dup {
        Vec::new()
    } else {
        flags
    }
}

/// Return the config root key (`~/repos`, `~/code`, ...) that contains `path`.
pub fn root_key_for(path: &str) -> Option<String> {
    let cfg = config::load_config().ok()?;
    let target = std::path::Path::new(path);
    cfg.roots
        .keys()
        .find(|key| {
            config::expand_root(key)
                .map(|root| target.starts_with(&root))
                .unwrap_or(false)
        })
        .cloned()
}

/// String of the planning-mode system instruction prepended to the user prompt.
pub fn planning_prompt(repo_path: &str, prompt: &str, ticket: Option<&str>) -> String {
    let mut s = String::new();
    s.push_str("You are in PLANNING MODE for the repository at ");
    s.push_str(repo_path);
    s.push_str(".\nDo NOT edit files or run destructive commands. Read the code as needed, then produce a concrete, ordered implementation plan: affected files, approach, risks, and open questions.\n");
    if let Some(t) = ticket {
        s.push_str(&format!("Ticket: {t}\n"));
    }
    s.push_str("\nUser request:\n");
    s.push_str(prompt);
    s
}

/// Owned repo state summarised for an agent prompt (dirty / ahead / behind / branch / changed files).
pub fn repo_state_summary(repo: &std::path::Path, info: &git::ProjectInfo) -> String {
    let mut lines: Vec<String> = Vec::new();
    lines.push(format!(
        "branch: {}",
        info.branch
            .clone()
            .unwrap_or_else(|| "(detached / unknown)".into())
    ));
    if info.dirty {
        // List the changed paths so the agent knows exactly what is uncommitted.
        if let Ok(status) = git::run_op(repo, &["status", "--porcelain"]) {
            let files: Vec<&str> = status.lines().filter(|l| !l.trim().is_empty()).collect();
            if !files.is_empty() {
                lines.push(format!("dirty: {} changed file(s):", files.len()));
                for f in files.iter().take(40) {
                    lines.push(format!("  {f}"));
                }
            } else {
                lines.push("dirty: yes".into());
            }
        } else {
            lines.push("dirty: yes".into());
        }
    } else {
        lines.push("working tree: clean".into());
    }
    if info.ahead > 0 {
        lines.push(format!("ahead of upstream by {} commit(s)", info.ahead));
    }
    if info.behind > 0 {
        lines.push(format!("behind upstream by {} commit(s)", info.behind));
    }
    if let Some(c) = &info.last_commit {
        lines.push(format!("last commit: {c}"));
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summarize_goal_takes_first_nonempty_line() {
        assert_eq!(summarize_goal("\n\n  hello world \nsecond"), "hello world");
    }

    #[test]
    fn summarize_goal_truncates_long_lines() {
        let long = "x".repeat(200);
        let s = summarize_goal(&long);
        assert_eq!(s.chars().count(), 81); // 80 chars + ellipsis
        assert!(s.ends_with('…'));
    }

    #[test]
    fn summarize_goal_empty_input() {
        assert_eq!(summarize_goal("   \n  "), "");
    }

    #[test]
    fn planning_prompt_includes_repo_ticket_and_request() {
        let p = planning_prompt("/repo", "do the thing", Some("PROJ-1"));
        assert!(p.contains("/repo"));
        assert!(p.contains("Ticket: PROJ-1"));
        assert!(p.contains("do the thing"));
        assert!(p.contains("PLANNING MODE"));
    }

    #[test]
    fn planning_prompt_without_ticket_omits_ticket_line() {
        let p = planning_prompt("/repo", "do the thing", None);
        assert!(!p.contains("Ticket:"));
    }

    #[test]
    fn history_preserves_explicit_models_and_reads_older_entries() {
        let dir = tempfile::tempdir().unwrap();
        let db = db::Db::open_at(&dir.path().join("terp.db")).unwrap();
        record_history(
            &db,
            "claude",
            "/repo",
            Some("goal"),
            &["--model".to_string(), "sonnet-5.5".to_string()],
        );
        let raw = db.get_kv("session_history").unwrap().unwrap();
        let entries: Vec<HistoryEntry> = serde_json::from_str(&raw).unwrap();
        assert_eq!(entries[0].model.as_deref(), Some("sonnet-5.5"));

        db.set_kv(
            "session_history",
            r#"[{"cli":"vibe","cwd":"/repo","goal":null,"started_at":1}]"#,
        )
        .unwrap();
        let old: Vec<HistoryEntry> =
            serde_json::from_str(&db.get_kv("session_history").unwrap().unwrap()).unwrap();
        assert_eq!(old[0].model, None);
    }
}
