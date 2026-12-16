//! Board adapter — swrm (swarmboard) kanban boards.
//! Registry: `~/.swarmboard/boards.json` (`{active, boards: {name: db_path}}`).
//! Board DB: `.kanban/kanban.db` with `tasks` + `links` tables.
use anyhow::Result;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardCard {
    pub id: String,
    pub column: String,
    pub title: String,
    pub actor: Option<String>,
    pub labels: Vec<String>,
    pub parent: Option<String>,
    pub links: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SwrmBoard {
    pub path: String,
    pub name: String,
    pub cards: Vec<BoardCard>,
}

#[async_trait]
pub trait Board: Send + Sync {
    async fn boards(&self) -> Result<Vec<SwrmBoard>>;
    async fn cards(&self, board_path: &Path) -> Result<Vec<BoardCard>>;
}

pub struct SwrmBoardAdapter {
    /// Multi-board registry: `~/.swarmboard/boards.json`
    pub registry: PathBuf,
}

impl Default for SwrmBoardAdapter {
    fn default() -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        Self {
            registry: home.join(".swarmboard").join("boards.json"),
        }
    }
}

#[derive(Debug, Deserialize)]
struct Registry {
    #[serde(default)]
    #[allow(dead_code)]
    active: Option<String>,
    #[serde(default)]
    boards: std::collections::HashMap<String, String>,
}

/// Label storage in swrm is comma-separated (`a,b`), or JSON if a connector wrote it.
fn parse_labels(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.starts_with('[') {
        return serde_json::from_str(trimmed).unwrap_or_default();
    }
    trimmed
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

#[async_trait]
impl Board for SwrmBoardAdapter {
    async fn boards(&self) -> Result<Vec<SwrmBoard>> {
        let mut out = Vec::new();
        if !self.registry.exists() {
            return Ok(out);
        }
        let text = match std::fs::read_to_string(&self.registry) {
            Ok(t) => t,
            Err(_) => return Ok(out),
        };
        let reg = match serde_json::from_str::<Registry>(&text) {
            Ok(r) => r,
            Err(_) => return Ok(out),
        };
        let mut boards = reg.boards;
        // Zero-config fallback: swrm's own default board DB when it exists but
        // wasn't registered in boards.json.
        if boards.is_empty() {
            let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
            let default_db = home.join(".kanban").join("kanban.db");
            if default_db.exists() {
                boards.insert("default".to_string(), default_db.display().to_string());
            }
        }
        let mut entries: Vec<(String, String)> = boards.into_iter().collect();
        entries.sort_by_key(|a| a.0.to_lowercase());
        for (name, path) in entries {
            let p = PathBuf::from(&path);
            let cards = self.cards(&p).await.unwrap_or_default();
            out.push(SwrmBoard { path, name, cards });
        }
        Ok(out)
    }

    async fn cards(&self, board_path: &Path) -> Result<Vec<BoardCard>> {
        // The registry may point at the kanban.db itself or at the project dir.
        let db = if board_path.is_file() {
            board_path.to_path_buf()
        } else {
            board_path.join(".kanban").join("kanban.db")
        };
        if !db.exists() {
            return Ok(Vec::new());
        }
        let conn = rusqlite::Connection::open(&db)?;

        // links: child -> parent list
        let mut parents: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT child_id, parent_id FROM links") {
            if let Ok(rows) = stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            }) {
                for r in rows.flatten() {
                    parents.entry(r.0).or_default().push(r.1);
                }
            }
        }

        let mut stmt = conn.prepare(
            "SELECT id, status, title, assignee, labels FROM tasks ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let status: String = row.get(1)?;
            let title: String = row.get(2)?;
            let assignee: String = row.get(3)?;
            let labels: String = row.get(4)?;
            let parent = parents.get(&id).and_then(|v| v.first().cloned());
            Ok(BoardCard {
                id: id.clone(),
                column: status,
                title,
                actor: if assignee.is_empty() {
                    None
                } else {
                    Some(assignee)
                },
                labels: parse_labels(&labels),
                parent,
                links: Vec::new(),
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}
