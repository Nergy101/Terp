//! SQLite cache — `~/.terp/terp.db`
use anyhow::Result;
use rusqlite::{params, Connection, OpenFlags};
use std::sync::Mutex;

use crate::config::db_path;
use crate::git::ProjectInfo;

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open() -> Result<Self> {
        let path = db_path()?;
        Self::open_at(&path)
    }

    /// Open (creating if needed) a database at an explicit path — used by tests
    /// so they don't touch the real `~/.terp/terp.db`.
    pub fn open_at(path: &std::path::Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.busy_timeout(std::time::Duration::from_secs(2))?;
        let _ = conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS projects (
                path TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                root TEXT NOT NULL,
                remote TEXT,
                branch TEXT,
                dirty INTEGER NOT NULL DEFAULT 0,
                ahead INTEGER NOT NULL DEFAULT 0,
                behind INTEGER NOT NULL DEFAULT 0,
                last_commit TEXT,
                last_commit_ts INTEGER,
                stack TEXT,
                updated_at INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS keyvals (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workflow_runs (
                id TEXT PRIMARY KEY,
                workflow TEXT NOT NULL,
                kind TEXT NOT NULL,
                state TEXT NOT NULL,
                project_path TEXT NOT NULL,
                root_key TEXT,
                branch TEXT NOT NULL,
                worktree_path TEXT NOT NULL,
                base_branch TEXT,
                base_head TEXT,
                winner_lane TEXT,
                goal TEXT NOT NULL,
                ticket TEXT,
                context TEXT NOT NULL DEFAULT '',
                config_snapshot TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workflow_steps (
                run_id TEXT NOT NULL,
                idx INTEGER NOT NULL,
                group_idx INTEGER NOT NULL DEFAULT 0,
                def_idx INTEGER NOT NULL DEFAULT 0,
                role TEXT,
                agent TEXT NOT NULL,
                lane TEXT,
                session_id INTEGER,
                conversation_id TEXT,
                branch TEXT,
                worktree_path TEXT NOT NULL DEFAULT '',
                baseline_head TEXT,
                state TEXT NOT NULL,
                detail TEXT,
                verify_output TEXT,
                verify_ok INTEGER,
                retried INTEGER NOT NULL DEFAULT 0,
                summary TEXT,
                started_at INTEGER,
                ended_at INTEGER,
                PRIMARY KEY (run_id, idx)
            );",
        )?;
        // Added after the first release; fails harmlessly when the column already exists.
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN stacks TEXT", []);
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN last_change_ts INTEGER", []);
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN is_worktree INTEGER", []);
        Ok(Db {
            conn: Mutex::new(conn),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Open an existing database for reading only, as the CLI does while the app isn't running.
    /// Never creates or migrates anything; a short busy timeout keeps a busy app from stalling the CLI.
    pub fn open_read_only(path: &std::path::Path) -> Result<Self> {
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        conn.busy_timeout(std::time::Duration::from_millis(250))?;
        Ok(Db {
            conn: Mutex::new(conn),
        })
    }

    /// Run `work` on the shared connection, so other stores (the stats log) don't open a second one
    /// that would contend for SQLite's single write lock.
    pub fn with_conn<T>(&self, work: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let conn = self.lock();
        work(&conn)
    }

    pub fn upsert_project(&self, p: &ProjectInfo) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO projects (path,name,root,remote,branch,dirty,ahead,behind,last_commit,last_commit_ts,stack,updated_at,stacks,last_change_ts,is_worktree)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
             ON CONFLICT(path) DO UPDATE SET
               name=?2, root=?3, remote=?4, branch=?5, dirty=?6, ahead=?7, behind=?8,
               last_commit=?9, last_commit_ts=?10, stack=?11, updated_at=?12, stacks=?13, last_change_ts=?14, is_worktree=?15",
            params![
                p.path,
                p.name,
                p.root,
                p.remote,
                p.branch,
                p.dirty as i64,
                p.ahead,
                p.behind,
                p.last_commit,
                p.last_commit_ts,
                p.stack,
                chrono::Utc::now().timestamp(),
                serde_json::to_string(&p.stacks)?,
                p.last_change_ts,
                p.is_worktree as i64,
            ],
        )?;
        Ok(())
    }

    pub fn all_projects(&self) -> Result<Vec<ProjectInfo>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT path,name,root,remote,branch,dirty,ahead,behind,last_commit,last_commit_ts,stack,stacks,last_change_ts,is_worktree FROM projects ORDER BY name",
        )?;
        let rows = stmt.query_map([], |row| {
            let path: String = row.get(0)?;
            let cached_worktree: Option<i64> = row.get(13)?;
            Ok(ProjectInfo {
                // Use cached value when present; fall back to filesystem only for legacy rows.
                is_worktree: cached_worktree
                    .map(|v| v != 0)
                    .unwrap_or_else(|| crate::git::is_linked_worktree(std::path::Path::new(&path))),
                path,
                name: row.get(1)?,
                root: row.get(2)?,
                remote: row.get(3)?,
                branch: row.get(4)?,
                dirty: row.get::<_, i64>(5)? != 0,
                ahead: row.get(6)?,
                behind: row.get(7)?,
                last_commit: row.get(8)?,
                last_commit_ts: row.get(9)?,
                stack: row.get(10)?,
                // Rows cached before multi-stack support have no list: the UI falls back to `stack`.
                stacks: row
                    .get::<_, Option<String>>(11)?
                    .and_then(|json| serde_json::from_str(&json).ok())
                    .unwrap_or_default(),
                last_change_ts: row.get(12)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    /// Remove cached projects whose paths are no longer present in a scan,
    /// running inside a single transaction.
    pub fn prune_missing(&self, keep: &[String]) -> Result<()> {
        self.prune_missing_except_roots(keep, &[])
    }

    /// Remove cached projects no longer present in a scan, while keeping any
    /// projects belonging to temporarily unavailable/unmounted `missing_roots`.
    pub fn prune_missing_except_roots(
        &self,
        keep: &[String],
        missing_roots: &[String],
    ) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let existing: Vec<(String, String)> = {
            let mut stmt = tx.prepare("SELECT path, root FROM projects")?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        let keep_set: std::collections::HashSet<&str> = keep.iter().map(String::as_str).collect();
        let missing_set: std::collections::HashSet<&str> =
            missing_roots.iter().map(String::as_str).collect();
        for (path, root) in existing {
            if !keep_set.contains(path.as_str()) && !missing_set.contains(root.as_str()) {
                tx.execute("DELETE FROM projects WHERE path=?1", params![path])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn set_kv(&self, key: &str, value: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO keyvals (key,value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_kv(&self, key: &str) -> Result<Option<String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare("SELECT value FROM keyvals WHERE key=?1")?;
        let mut rows = stmt.query(params![key])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row.get(0)?))
        } else {
            Ok(None)
        }
    }

    // ---- workflow runs (crates/terp-core/src/workflows.rs) ----------------------------------

    pub fn insert_workflow_run(&self, run: &crate::workflows::WorkflowRun) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO workflow_runs (id,workflow,kind,state,project_path,root_key,branch,worktree_path,base_branch,base_head,winner_lane,goal,ticket,context,config_snapshot,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
             ON CONFLICT(id) DO UPDATE SET workflow=?2,kind=?3,state=?4,project_path=?5,root_key=?6,branch=?7,worktree_path=?8,base_branch=?9,base_head=?10,winner_lane=?11,goal=?12,ticket=?13,context=?14,config_snapshot=?15,created_at=?16,updated_at=?17",
            params![
                run.id, run.workflow, run.kind, run.state, run.project_path, run.root_key,
                run.branch, run.worktree_path, run.base_branch, run.base_head, run.winner_lane,
                run.goal, run.ticket, run.context, run.config_snapshot, run.created_at,
                run.updated_at
            ],
        )?;
        Ok(())
    }

    pub fn insert_workflow_step(&self, step: &crate::workflows::WorkflowStepRun) -> Result<()> {
        let conn = self.lock();
        conn.execute(
            "INSERT INTO workflow_steps (run_id,idx,group_idx,def_idx,role,agent,lane,session_id,conversation_id,branch,worktree_path,baseline_head,state,detail,verify_output,verify_ok,retried,summary,started_at,ended_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
             ON CONFLICT(run_id,idx) DO UPDATE SET group_idx=?3,def_idx=?4,role=?5,agent=?6,lane=?7,session_id=?8,conversation_id=?9,branch=?10,worktree_path=?11,baseline_head=?12,state=?13,detail=?14,verify_output=?15,verify_ok=?16,retried=?17,summary=?18,started_at=?19,ended_at=?20",
            params![
                step.run_id,
                step.idx as i64,
                step.group_idx as i64,
                step.def_idx as i64,
                step.role,
                step.agent,
                step.lane,
                step.session_id.map(|id| id as i64),
                step.conversation_id,
                step.branch,
                step.worktree_path,
                step.baseline_head,
                step.state,
                step.detail,
                step.verify_output,
                step.verify_ok.map(|ok| ok as i64),
                step.retried as i64,
                step.summary,
                step.started_at,
                step.ended_at,
            ],
        )?;
        Ok(())
    }

    fn workflow_row(row: &rusqlite::Row<'_>) -> Result<crate::workflows::WorkflowRun> {
        Ok(crate::workflows::WorkflowRun {
            id: row.get(0)?,
            workflow: row.get(1)?,
            kind: row.get(2)?,
            state: row.get(3)?,
            project_path: row.get(4)?,
            root_key: row.get(5)?,
            branch: row.get(6)?,
            worktree_path: row.get(7)?,
            base_branch: row.get(8)?,
            base_head: row.get(9)?,
            winner_lane: row.get(10)?,
            goal: row.get(11)?,
            ticket: row.get(12)?,
            context: row.get(13)?,
            config_snapshot: row.get(14)?,
            created_at: row.get(15)?,
            updated_at: row.get(16)?,
            steps: Vec::new(),
        })
    }

    const WORKFLOW_COLS: &'static str = "id,workflow,kind,state,project_path,root_key,branch,worktree_path,base_branch,base_head,winner_lane,goal,ticket,context,config_snapshot,created_at,updated_at";

    pub fn workflow_run(&self, id: &str) -> Result<Option<crate::workflows::WorkflowRun>> {
        let conn = self.lock();
        let mut run = {
            let mut stmt = conn.prepare(&format!(
                "SELECT {} FROM workflow_runs WHERE id=?1",
                Self::WORKFLOW_COLS
            ))?;
            let mut rows = stmt.query(params![id])?;
            match rows.next()? {
                Some(row) => Self::workflow_row(row)?,
                None => return Ok(None),
            }
        };
        run.steps = Self::workflow_steps(&conn, id)?;
        Ok(Some(run))
    }

    pub fn workflow_runs(
        &self,
        project_path: Option<&str>,
    ) -> Result<Vec<crate::workflows::WorkflowRun>> {
        let conn = self.lock();
        let sql = match project_path {
            Some(_) => format!(
                "SELECT {} FROM workflow_runs WHERE project_path=?1 ORDER BY created_at DESC LIMIT 50",
                Self::WORKFLOW_COLS
            ),
            None => format!(
                "SELECT {} FROM workflow_runs ORDER BY created_at DESC LIMIT 50",
                Self::WORKFLOW_COLS
            ),
        };
        let mut stmt = conn.prepare(&sql)?;
        let mut runs: Vec<crate::workflows::WorkflowRun> = Vec::new();
        if let Some(project) = project_path {
            let mut rows = stmt.query(params![project])?;
            while let Some(row) = rows.next()? {
                runs.push(Self::workflow_row(row)?);
            }
        } else {
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                runs.push(Self::workflow_row(row)?);
            }
        }
        for run in &mut runs {
            run.steps = Self::workflow_steps(&conn, &run.id)?;
        }
        Ok(runs)
    }

    /// Runs that were live when the app stopped (state running/paused-gate).
    pub fn active_workflow_runs(&self) -> Result<Vec<crate::workflows::WorkflowRun>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(&format!(
            "SELECT {} FROM workflow_runs WHERE state IN ('running','paused-gate') ORDER BY created_at",
            Self::WORKFLOW_COLS
        ))?;
        let mut runs: Vec<crate::workflows::WorkflowRun> = Vec::new();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            runs.push(Self::workflow_row(row)?);
        }
        for run in &mut runs {
            run.steps = Self::workflow_steps(&conn, &run.id)?;
        }
        Ok(runs)
    }

    fn workflow_steps(
        conn: &Connection,
        run_id: &str,
    ) -> Result<Vec<crate::workflows::WorkflowStepRun>> {
        let mut stmt = conn.prepare(
            "SELECT run_id,idx,group_idx,def_idx,role,agent,lane,session_id,conversation_id,branch,worktree_path,baseline_head,state,detail,verify_output,verify_ok,retried,summary,started_at,ended_at FROM workflow_steps WHERE run_id=?1 ORDER BY idx",
        )?;
        let rows = stmt.query_map(params![run_id], |row| {
            Ok(crate::workflows::WorkflowStepRun {
                run_id: row.get(0)?,
                idx: row.get::<_, i64>(1)? as usize,
                group_idx: row.get::<_, i64>(2)? as usize,
                def_idx: row.get::<_, i64>(3)? as usize,
                role: row.get(4)?,
                agent: row.get(5)?,
                lane: row.get(6)?,
                session_id: row.get::<_, Option<i64>>(7)?.map(|id| id as u64),
                conversation_id: row.get(8)?,
                branch: row.get(9)?,
                worktree_path: row.get(10)?,
                baseline_head: row.get(11)?,
                state: row.get(12)?,
                detail: row.get(13)?,
                verify_output: row.get(14)?,
                verify_ok: row.get::<_, Option<i64>>(15)?.map(|v| v != 0),
                retried: row.get::<_, i64>(16)? != 0,
                summary: row.get(17)?,
                started_at: row.get(18)?,
                ended_at: row.get(19)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    #[allow(dead_code)]
    pub fn delete_kv(&self, key: &str) -> Result<()> {
        let conn = self.lock();
        conn.execute("DELETE FROM keyvals WHERE key=?1", params![key])?;
        Ok(())
    }
}
