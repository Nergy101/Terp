//! Import metadata from agent CLIs' existing session stores into Terp history.
//!
//! Imports are display-only: the original session ID is retained for deduplication,
//! but Terp does not claim it can resume an arbitrary external conversation.

use anyhow::{Context, Result};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use crate::common::{summarize_goal, HistoryEntry, HISTORY_LIMIT};
use crate::db::Db;

const MAX_JSONL_LINES: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImportReport {
    /// Number of root sessions discovered in supported agent stores.
    pub found: usize,
    /// Number of new entries added to Terp history.
    pub imported: usize,
    /// Number of discovered sessions already present in Terp history.
    pub duplicates: usize,
}

#[derive(Default)]
struct CandidateMetadata {
    id: Option<String>,
    cwd: Option<String>,
    goal: Option<String>,
    started_at: Option<i64>,
    model: Option<String>,
}

fn clean_string(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn direct_string<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn find_string(value: &Value, keys: &[&str]) -> Option<String> {
    if let Some(object) = value.as_object() {
        for key in keys {
            if let Some(found) = object.get(*key).and_then(clean_string) {
                return Some(found);
            }
        }
        for child in object.values() {
            if let Some(found) = find_string(child, keys) {
                return Some(found);
            }
        }
    } else if let Some(array) = value.as_array() {
        for child in array {
            if let Some(found) = find_string(child, keys) {
                return Some(found);
            }
        }
    }
    None
}

fn first_string(values: &[Value], keys: &[&str]) -> Option<String> {
    values.iter().find_map(|value| find_string(value, keys))
}

fn text_from_value(value: &Value) -> Option<String> {
    match value {
        Value::String(_) => clean_string(value),
        Value::Array(items) => {
            let text = items
                .iter()
                .filter_map(text_from_value)
                .collect::<Vec<_>>()
                .join(" ");
            (!text.trim().is_empty()).then_some(text)
        }
        Value::Object(object) => {
            for key in ["text", "content", "parts", "prompt"] {
                if let Some(found) = object.get(key).and_then(text_from_value) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn find_goal(value: &Value) -> Option<String> {
    if let Some(object) = value.as_object() {
        for key in [
            "aiTitle",
            "title",
            "first_prompt",
            "firstPrompt",
            "user_prompt",
            "prompt",
            "summary",
        ] {
            if let Some(found) = object.get(key).and_then(text_from_value) {
                return Some(found);
            }
        }
        if object.get("role").and_then(Value::as_str) == Some("user") {
            if let Some(found) = object.get("content").and_then(text_from_value) {
                return Some(found);
            }
        }
        for child in object.values() {
            if let Some(found) = find_goal(child) {
                return Some(found);
            }
        }
    } else if let Some(array) = value.as_array() {
        for child in array {
            if let Some(found) = find_goal(child) {
                return Some(found);
            }
        }
    }
    None
}

fn first_goal(values: &[Value]) -> Option<String> {
    values.iter().find_map(find_goal)
}

fn timestamp_value(value: &Value) -> Option<i64> {
    if let Some(number) = value.as_i64() {
        return Some(number);
    }
    if let Some(number) = value.as_u64().and_then(|n| i64::try_from(n).ok()) {
        return Some(number);
    }
    let text = value.as_str()?;
    if let Ok(number) = text.parse::<i64>() {
        return Some(number);
    }
    if let Ok(date) = chrono::DateTime::parse_from_rfc3339(text) {
        return Some(date.timestamp());
    }
    if let Ok(date) = chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(date.and_utc().timestamp());
    }
    None
}

fn normalize_timestamp(value: i64) -> Option<i64> {
    if value <= 0 {
        return None;
    }
    let seconds = if value >= 1_000_000_000_000_000_000 {
        value / 1_000_000_000
    } else if value >= 1_000_000_000_000_000 {
        value / 1_000_000
    } else if value >= 1_000_000_000_000 {
        value / 1_000
    } else {
        value
    };
    (seconds > 0).then_some(seconds)
}

fn direct_timestamp(value: &Value, key: &str) -> Option<i64> {
    value
        .get(key)
        .and_then(timestamp_value)
        .and_then(normalize_timestamp)
}

fn find_timestamp(value: &Value, keys: &[&str]) -> Option<i64> {
    let mut result = None;
    if let Some(object) = value.as_object() {
        for key in keys {
            if let Some(found) = object
                .get(*key)
                .and_then(timestamp_value)
                .and_then(normalize_timestamp)
            {
                result = Some(result.map_or(found, |current: i64| current.min(found)));
            }
        }
        for child in object.values() {
            if let Some(found) = find_timestamp(child, keys) {
                result = Some(result.map_or(found, |current: i64| current.min(found)));
            }
        }
    } else if let Some(array) = value.as_array() {
        for child in array {
            if let Some(found) = find_timestamp(child, keys) {
                result = Some(result.map_or(found, |current: i64| current.min(found)));
            }
        }
    }
    result
}

fn first_timestamp(values: &[Value], keys: &[&str]) -> Option<i64> {
    values
        .iter()
        .filter_map(|value| find_timestamp(value, keys))
        .min()
}

fn file_timestamp(path: &Path) -> Option<i64> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    let duration = modified.duration_since(std::time::UNIX_EPOCH).ok()?;
    i64::try_from(duration.as_secs()).ok()
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_reader(File::open(path).ok()?).ok()
}

fn read_json_lines(path: &Path) -> Option<Vec<Value>> {
    let file = File::open(path).ok()?;
    let mut values = Vec::new();
    for line in BufReader::new(file).lines().take(MAX_JSONL_LINES) {
        let line = line.ok()?;
        if line.trim().is_empty() {
            continue;
        }
        if let Ok(value) = serde_json::from_str(&line) {
            values.push(value);
        }
    }
    Some(values)
}

fn push_candidate(output: &mut Vec<HistoryEntry>, cli: &'static str, metadata: CandidateMetadata) {
    let id = metadata
        .id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let cwd = metadata
        .cwd
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let (Some(id), Some(cwd), Some(started_at)) = (id, cwd, metadata.started_at) else {
        return;
    };
    output.push(HistoryEntry {
        cli: cli.to_string(),
        is_agent: Some(true),
        cwd,
        goal: metadata
            .goal
            .map(|goal| summarize_goal(&goal))
            .filter(|goal| !goal.is_empty()),
        started_at,
        model: metadata.model,
        external_id: Some(id),
        imported_from: Some(cli.to_string()),
    });
}

fn claude_folder_cwd(folder: &str) -> String {
    let encoded = folder.strip_prefix('-').unwrap_or(folder);
    let decoded = encoded.replace('-', "/");
    if decoded.starts_with('/') {
        decoded
    } else {
        format!("/{decoded}")
    }
}

fn import_claude(home: &Path, output: &mut Vec<HistoryEntry>) {
    let root = home.join(".claude/projects");
    let Ok(projects) = std::fs::read_dir(root) else {
        return;
    };
    for project in projects.flatten() {
        let project_path = project.path();
        if !project_path.is_dir() {
            continue;
        }
        let folder = project.file_name().to_string_lossy().into_owned();
        let fallback_cwd = claude_folder_cwd(&folder);
        let Ok(files) = std::fs::read_dir(project_path) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(values) = read_json_lines(&path) else {
                continue;
            };
            let id = first_string(&values, &["session_id", "sessionId"]).or_else(|| {
                path.file_stem()
                    .and_then(|stem| stem.to_str())
                    .map(str::to_string)
            });
            let cwd = first_string(
                &values,
                &[
                    "cwd",
                    "working_directory",
                    "project_path",
                    "origin_directory",
                ],
            )
            .or(Some(fallback_cwd.clone()));
            let started_at = first_timestamp(
                &values,
                &[
                    "timestamp",
                    "createdAt",
                    "created_at",
                    "startTime",
                    "start_time",
                    "sentAtMs",
                ],
            )
            .or_else(|| file_timestamp(&path));
            let goal = first_goal(&values).or_else(|| first_string(&values, &["lastPrompt"]));
            let model = first_string(
                &values,
                &[
                    "active_model",
                    "requestedModel",
                    "model",
                    "model_id",
                    "modelId",
                ],
            );
            push_candidate(
                output,
                "claude",
                CandidateMetadata {
                    id,
                    cwd,
                    goal,
                    started_at,
                    model,
                },
            );
        }
    }
}

fn import_vibe(home: &Path, output: &mut Vec<HistoryEntry>) {
    let path = home.join(".vibe/logs/session/unified/.session-index.json");
    let Some(index) = read_json(&path) else {
        return;
    };
    let Some(entries) = index.get("entries").and_then(Value::as_array) else {
        return;
    };
    for entry in entries {
        let session = entry.get("session").cloned().unwrap_or(Value::Null);
        let metadata = entry.get("metadata").cloned().unwrap_or(Value::Null);
        let identity = entry.get("identity").cloned().unwrap_or(Value::Null);
        let kind = identity.get("kind").and_then(Value::as_str);
        let depth = identity.get("depth").and_then(Value::as_i64);
        let parent_missing = identity
            .get("parent_session_id")
            .map(Value::is_null)
            .unwrap_or(true)
            && session
                .get("parentSessionId")
                .map(Value::is_null)
                .unwrap_or(true);
        let is_root = match kind {
            Some("root") => true,
            Some("child") => false,
            _ if depth == Some(0) => true,
            _ => parent_missing,
        };
        if !is_root {
            continue;
        }
        let id = direct_string(entry, "session_id")
            .map(str::to_string)
            .or_else(|| direct_string(&session, "id").map(str::to_string))
            .or_else(|| direct_string(&identity, "session_id").map(str::to_string));
        let cwd = direct_string(&metadata, "cwd")
            .map(str::to_string)
            .or_else(|| direct_string(&metadata, "origin_cwd").map(str::to_string))
            .or_else(|| {
                find_string(
                    entry,
                    &[
                        "cwd",
                        "working_directory",
                        "project_path",
                        "origin_directory",
                    ],
                )
            });
        let goal = direct_string(&session, "title")
            .map(str::to_string)
            .or_else(|| direct_string(&session, "preview").map(str::to_string))
            .or_else(|| find_goal(entry));
        let started_at = direct_timestamp(&session, "createdAt")
            .or_else(|| direct_timestamp(&session, "updatedAt"))
            .or_else(|| {
                find_timestamp(
                    entry,
                    &[
                        "createdAt",
                        "created_at",
                        "updatedAt",
                        "timestamp",
                        "start_time",
                    ],
                )
            });
        let model = direct_string(&metadata, "active_model")
            .map(str::to_string)
            .or_else(|| {
                find_string(
                    entry,
                    &[
                        "active_model",
                        "requestedModel",
                        "model",
                        "model_id",
                        "modelId",
                    ],
                )
            });
        push_candidate(
            output,
            "vibe",
            CandidateMetadata {
                id,
                cwd,
                goal,
                started_at,
                model,
            },
        );
    }
}

fn collect_files(directory: &Path, output: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || name == "subagents" {
                continue;
            }
            collect_files(&path, output);
        } else if path.is_file() {
            output.push(path);
        }
    }
}

fn filename_session_id(path: &Path) -> Option<String> {
    let stem = path.file_stem()?.to_string_lossy();
    let pattern = regex::Regex::new(
        r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}",
    )
    .ok()?;
    pattern.find(&stem).map(|found| found.as_str().to_string())
}

fn codex_session_id(value: &Value) -> Option<String> {
    if let Some(id) = find_string(value, &["session_id", "sessionId"]) {
        return Some(id);
    }
    if value.get("type").and_then(Value::as_str) == Some("session_meta") {
        return find_string(value, &["id"]);
    }
    None
}

fn import_codex(home: &Path, output: &mut Vec<HistoryEntry>) {
    let mut files = Vec::new();
    collect_files(&home.join(".codex/sessions"), &mut files);
    for path in files {
        if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
            continue;
        }
        let Some(values) = read_json_lines(&path) else {
            continue;
        };
        let id = values
            .iter()
            .find_map(codex_session_id)
            .or_else(|| filename_session_id(&path));
        let cwd = first_string(
            &values,
            &[
                "cwd",
                "working_directory",
                "project_path",
                "origin_directory",
                "repository_root",
            ],
        );
        let started_at = first_timestamp(
            &values,
            &[
                "timestamp",
                "created_at",
                "createdAt",
                "start_time",
                "startTime",
                "sentAtMs",
            ],
        )
        .or_else(|| file_timestamp(&path));
        let goal = first_goal(&values);
        let model = first_string(
            &values,
            &[
                "active_model",
                "requestedModel",
                "model",
                "model_id",
                "modelId",
            ],
        );
        push_candidate(
            output,
            "codex",
            CandidateMetadata {
                id,
                cwd,
                goal,
                started_at,
                model,
            },
        );
    }
}

fn import_opencode(home: &Path, output: &mut Vec<HistoryEntry>) {
    let path = home.join(".local/share/opencode/opencode.db");
    let Ok(connection) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return;
    };
    let _ = connection.busy_timeout(std::time::Duration::from_millis(250));
    for table in ["session_v2", "session"] {
        let query = format!(
            "SELECT id, directory, title, time_created, model FROM {table} WHERE parent_id IS NULL"
        );
        let Ok(mut statement) = connection.prepare(&query) else {
            continue;
        };
        let Ok(rows) = statement.query_map([], |row| {
            Ok(CandidateMetadata {
                id: row.get(0)?,
                cwd: row.get(1)?,
                goal: row.get(2)?,
                started_at: row.get::<_, Option<i64>>(3)?.and_then(normalize_timestamp),
                model: row.get(4)?,
            })
        }) else {
            continue;
        };
        for metadata in rows.flatten() {
            push_candidate(output, "opencode", metadata);
        }
    }
}

fn same_history_session(existing: &HistoryEntry, candidate: &HistoryEntry) -> bool {
    if existing.cli != candidate.cli {
        return false;
    }
    match (&existing.external_id, &candidate.external_id) {
        (Some(existing_id), Some(candidate_id)) => existing_id == candidate_id,
        _ => existing.cwd == candidate.cwd && existing.started_at == candidate.started_at,
    }
}

/// Import from the current user's home directory.
pub fn import_agent_sessions(db: &Db) -> Result<ImportReport> {
    let home = dirs::home_dir().context("no home dir")?;
    import_agent_sessions_from(db, &home)
}

/// Import from an explicit home directory; separated for deterministic tests.
pub fn import_agent_sessions_from(db: &Db, home: &Path) -> Result<ImportReport> {
    let mut discovered = Vec::new();
    import_claude(home, &mut discovered);
    import_vibe(home, &mut discovered);
    import_codex(home, &mut discovered);
    import_opencode(home, &mut discovered);

    let mut report = ImportReport {
        found: discovered.len(),
        imported: 0,
        duplicates: 0,
    };
    if discovered.is_empty() {
        return Ok(report);
    }

    let mut history: Vec<HistoryEntry> = db
        .get_kv("session_history")?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    for candidate in discovered {
        if history
            .iter()
            .any(|existing| same_history_session(existing, &candidate))
        {
            report.duplicates += 1;
            continue;
        }
        history.push(candidate);
        report.imported += 1;
    }
    history.sort_by_key(|entry| entry.started_at);
    if history.len() > HISTORY_LIMIT {
        history = history.split_off(history.len() - HISTORY_LIMIT);
    }
    db.set_kv("session_history", &serde_json::to_string(&history)?)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn db_and_home() -> (tempfile::TempDir, Db) {
        let home = tempfile::tempdir().unwrap();
        let db = Db::open_at(&home.path().join("terp.db")).unwrap();
        (home, db)
    }

    fn history(db: &Db) -> Vec<HistoryEntry> {
        let raw = db.get_kv("session_history").unwrap().unwrap();
        serde_json::from_str(&raw).unwrap()
    }

    #[test]
    fn imports_vibe_root_sessions_and_deduplicates_reimports() {
        let (home, db) = db_and_home();
        let index_dir = home.path().join(".vibe/logs/session/unified");
        std::fs::create_dir_all(&index_dir).unwrap();
        let index = json!({
            "entries": [
                {
                    "session_id": "vibe-root",
                    "identity": {"kind": "root", "depth": 0, "parent_session_id": null},
                    "session": {
                        "id": "vibe-root",
                        "createdAt": 1_700_000_000_123_i64,
                        "updatedAt": 1_700_000_100_000_i64,
                        "title": "Old Vibe task",
                        "parentSessionId": null
                    },
                    "metadata": {"cwd": "/repo/vibe", "active_model": "mistral-large"}
                },
                {
                    "session_id": "vibe-child",
                    "identity": {"kind": "child", "depth": 1, "parent_session_id": "vibe-root"},
                    "session": {"id": "vibe-child", "createdAt": 1_700_000_001_000_i64},
                    "metadata": {"cwd": "/repo/vibe"}
                }
            ]
        });
        std::fs::write(index_dir.join(".session-index.json"), index.to_string()).unwrap();

        let first = import_agent_sessions_from(&db, home.path()).unwrap();
        assert_eq!(first.found, 1);
        assert_eq!(first.imported, 1);
        assert_eq!(first.duplicates, 0);
        let entries = history(&db);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].cli, "vibe");
        assert_eq!(entries[0].cwd, "/repo/vibe");
        assert_eq!(entries[0].goal.as_deref(), Some("Old Vibe task"));
        assert_eq!(entries[0].started_at, 1_700_000_000);
        assert_eq!(entries[0].model.as_deref(), Some("mistral-large"));
        assert_eq!(entries[0].external_id.as_deref(), Some("vibe-root"));
        assert_eq!(entries[0].imported_from.as_deref(), Some("vibe"));

        let second = import_agent_sessions_from(&db, home.path()).unwrap();
        assert_eq!(second.imported, 0);
        assert_eq!(second.duplicates, 1);
        assert_eq!(history(&db).len(), 1);
    }

    #[test]
    fn imports_claude_codex_and_opencode_metadata() {
        let (home, db) = db_and_home();
        let claude_dir = home.path().join(".claude/projects/-Users-chris-code-demo");
        std::fs::create_dir_all(&claude_dir).unwrap();
        std::fs::write(
            claude_dir.join("claude-session.jsonl"),
            concat!(
                "{\"sessionId\":\"claude-1\",\"cwd\":\"/Users/chris/code/demo\",\"timestamp\":\"2024-01-02T03:04:05Z\",\"aiTitle\":\"Old Claude task\",\"model\":\"sonnet\"}\n",
                "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"Fix the old bug\"}]}}\n"
            ),
        )
        .unwrap();

        let codex_dir = home.path().join(".codex/sessions/2024/01/02");
        std::fs::create_dir_all(&codex_dir).unwrap();
        std::fs::write(
            codex_dir.join("rollout-2024-01-02T03-04-05-codex-session.jsonl"),
            concat!(
                "{\"timestamp\":\"2024-01-02T03:04:05Z\",\"type\":\"session_meta\",\"payload\":{\"id\":\"codex-1\",\"cwd\":\"/repo/codex\"}}\n",
                "{\"type\":\"response_item\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"input_text\",\"text\":\"Codex old task\"}]}}\n"
            ),
        )
        .unwrap();

        let opencode_dir = home.path().join(".local/share/opencode");
        std::fs::create_dir_all(&opencode_dir).unwrap();
        let opencode_db = Connection::open(opencode_dir.join("opencode.db")).unwrap();
        opencode_db
            .execute(
                "CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT NOT NULL, title TEXT, time_created INTEGER NOT NULL, model TEXT, parent_id TEXT)",
                [],
            )
            .unwrap();
        opencode_db
            .execute(
                "INSERT INTO session_v2 (id, directory, title, time_created, model, parent_id) VALUES (?1, ?2, ?3, ?4, ?5, NULL)",
                rusqlite::params!["opencode-1", "/repo/opencode", "OpenCode old task", 1_700_000_000_000_i64, "gpt-5"],
            )
            .unwrap();
        opencode_db
            .execute(
                "INSERT INTO session_v2 (id, directory, title, time_created, model, parent_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params!["opencode-child", "/repo/opencode", "Child task", 1_700_000_001_000_i64, "gpt-5", "opencode-1"],
            )
            .unwrap();
        drop(opencode_db);

        let report = import_agent_sessions_from(&db, home.path()).unwrap();
        assert_eq!(report.found, 3);
        assert_eq!(report.imported, 3);
        let entries = history(&db);
        assert_eq!(entries.len(), 3);
        let claude = entries.iter().find(|entry| entry.cli == "claude").unwrap();
        assert_eq!(claude.goal.as_deref(), Some("Old Claude task"));
        assert_eq!(claude.started_at, 1_704_164_645);
        assert_eq!(claude.external_id.as_deref(), Some("claude-1"));
        let codex = entries.iter().find(|entry| entry.cli == "codex").unwrap();
        assert_eq!(codex.goal.as_deref(), Some("Codex old task"));
        assert_eq!(codex.cwd, "/repo/codex");
        assert_eq!(codex.external_id.as_deref(), Some("codex-1"));
        let opencode = entries
            .iter()
            .find(|entry| entry.cli == "opencode")
            .unwrap();
        assert_eq!(opencode.goal.as_deref(), Some("OpenCode old task"));
        assert_eq!(opencode.cwd, "/repo/opencode");
        assert_eq!(opencode.started_at, 1_700_000_000);
        assert_eq!(opencode.model.as_deref(), Some("gpt-5"));
        assert_eq!(opencode.external_id.as_deref(), Some("opencode-1"));
    }

    #[test]
    fn missing_stores_leave_history_untouched() {
        let (home, db) = db_and_home();
        db.set_kv("session_history", "[]").unwrap();
        let report = import_agent_sessions_from(&db, home.path()).unwrap();
        assert_eq!(report.found, 0);
        assert_eq!(report.imported, 0);
        assert!(history(&db).is_empty());
    }
}
