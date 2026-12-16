//! Append-only event log behind the yearly "Wrapped" reel.
//!
//! Raw facts only (what happened, when, in which project, with which agent); every statistic is
//! derived from them when a Wrapped is built, so new stats can be added for past years as long
//! as the underlying event was logged. Never store content: no prompts, no terminal output, no
//! commit messages — names, counts and durations.
//!
//! The log lives in `terp.db` in its own table, so "Clear history" and project pruning never
//! touch it. Each row carries the *local* day and hour at write time: a streak or a "night owl"
//! score stays right when the timezone changes later.
use anyhow::Result;
use chrono::{Local, TimeZone, Timelike};
use rusqlite::params;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use terp_core::db::Db;

const SCHEMA_VERSION: &str = "1";
const SCHEMA_VERSION_KEY: &str = "stats_schema_version";
const HEARTBEAT_KEY: &str = "stats_heartbeat";
const ENABLED_KEY: &str = "stats_enabled";
const DISABLED: &str = "false";

/// What happened. The string form is what is stored, so renaming a variant must keep its string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Terp launched (the start of a stretch of app time).
    AppLaunch,
    /// Terp stopped; written on the next launch, stamped with the last heartbeat.
    AppExit,
    /// An agent started running in a session. `meta`: `{cwd}`.
    SessionStart,
    /// The agent stopped. `value`: seconds it ran. `meta`: `{reason, cwd, commits?, lines_added?, lines_removed?}`.
    SessionEnd,
    /// A stretch in one agent state. `ts`: when it began; `value`: seconds so far (grows while open). `meta`: `{state}`.
    StateSpan,
    /// How long a waiting agent waited before the human typed. `value`: milliseconds.
    ReplyLatency,
    WorktreeCreated,
    WorktreeRemoved,
    PrOpened,
    PrMerged,
    /// A Home quick action was run. `meta`: `{action}` (its name, not its command or prompt).
    QuickActionRun,
    /// A view became the active one. `meta`: `{view}`. Time in a view = until the next visit.
    ViewVisit,
    /// The theme changed, and once at startup with the current theme. `meta`: `{theme}`.
    ThemeChange,
    PaletteOpened,
    CheatsheetOpened,
    SplitViewUsed,
}

const ALL_KINDS: [(Kind, &str); 16] = [
    (Kind::AppLaunch, "app_launch"),
    (Kind::AppExit, "app_exit"),
    (Kind::SessionStart, "session_start"),
    (Kind::SessionEnd, "session_end"),
    (Kind::StateSpan, "state_span"),
    (Kind::ReplyLatency, "reply_latency"),
    (Kind::WorktreeCreated, "worktree_created"),
    (Kind::WorktreeRemoved, "worktree_removed"),
    (Kind::PrOpened, "pr_opened"),
    (Kind::PrMerged, "pr_merged"),
    (Kind::QuickActionRun, "quick_action_run"),
    (Kind::ViewVisit, "view_visit"),
    (Kind::ThemeChange, "theme_change"),
    (Kind::PaletteOpened, "palette_opened"),
    (Kind::CheatsheetOpened, "cheatsheet_opened"),
    (Kind::SplitViewUsed, "split_view_used"),
];

/// The kinds the frontend may log; everything else is recorded by the backend alone.
const FRONTEND_KINDS: [Kind; 6] = [
    Kind::QuickActionRun,
    Kind::ViewVisit,
    Kind::ThemeChange,
    Kind::PaletteOpened,
    Kind::CheatsheetOpened,
    Kind::SplitViewUsed,
];

impl Kind {
    pub fn as_str(self) -> &'static str {
        ALL_KINDS
            .iter()
            .find(|(kind, _)| *kind == self)
            .map(|(_, name)| *name)
            .expect("every kind is listed in ALL_KINDS")
    }

    /// A kind the frontend is allowed to log, by its stored name.
    pub fn from_frontend(name: &str) -> Option<Kind> {
        FRONTEND_KINDS
            .into_iter()
            .find(|kind| kind.as_str() == name)
    }
}

/// One fact to log. Build with [`Event::new`] and the `with_*` methods.
#[derive(Debug, Clone)]
pub struct Event {
    pub kind: Kind,
    pub project: Option<String>,
    pub agent: Option<String>,
    pub session_id: Option<u64>,
    pub value: Option<i64>,
    pub meta: Option<serde_json::Value>,
}

impl Event {
    pub fn new(kind: Kind) -> Self {
        Event {
            kind,
            project: None,
            agent: None,
            session_id: None,
            value: None,
            meta: None,
        }
    }

    pub fn with_project(mut self, project: impl Into<String>) -> Self {
        self.project = Some(project.into());
        self
    }

    pub fn with_agent(mut self, agent: impl Into<String>) -> Self {
        self.agent = Some(agent.into());
        self
    }

    pub fn with_session(mut self, session_id: u64) -> Self {
        self.session_id = Some(session_id);
        self
    }

    pub fn with_value(mut self, value: i64) -> Self {
        self.value = Some(value);
        self
    }

    pub fn with_meta(mut self, meta: serde_json::Value) -> Self {
        self.meta = Some(meta);
        self
    }
}

/// A logged event as read back (for export and for building a Wrapped).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct StoredEvent {
    pub id: i64,
    pub ts: i64,
    pub day: String,
    pub hour: u32,
    pub kind: String,
    pub project: Option<String>,
    pub agent: Option<String>,
    pub session_id: Option<i64>,
    pub value: Option<i64>,
    pub meta: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KindCount {
    pub kind: String,
    pub count: i64,
}

/// Project label for a folder: its last path component.
pub fn project_name(path: &str) -> String {
    std::path::Path::new(path)
        .file_name()
        .map_or_else(|| path.to_string(), |n| n.to_string_lossy().into_owned())
}

pub struct Stats {
    db: Arc<Db>,
    /// While false nothing is logged. Turning it off keeps what was logged; only [`Stats::wipe`] deletes.
    enabled: AtomicBool,
}

impl Stats {
    pub fn new(db: Arc<Db>) -> Result<Self> {
        db.with_conn(|conn| {
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts INTEGER NOT NULL,
                    day TEXT NOT NULL,
                    hour INTEGER NOT NULL,
                    kind TEXT NOT NULL,
                    project TEXT,
                    agent TEXT,
                    session_id INTEGER,
                    value INTEGER,
                    meta TEXT
                );
                CREATE INDEX IF NOT EXISTS events_kind_ts ON events (kind, ts);
                CREATE INDEX IF NOT EXISTS events_day ON events (day);",
            )?;
            Ok(())
        })?;
        db.set_kv(SCHEMA_VERSION_KEY, SCHEMA_VERSION)?;
        let enabled = db.get_kv(ENABLED_KEY)?.as_deref() != Some(DISABLED);
        Ok(Stats {
            db,
            enabled: AtomicBool::new(enabled),
        })
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    /// Start or stop collecting. Remembered across restarts.
    pub fn set_enabled(&self, enabled: bool) -> Result<()> {
        self.db
            .set_kv(ENABLED_KEY, if enabled { "true" } else { DISABLED })?;
        self.enabled.store(enabled, Ordering::Relaxed);
        Ok(())
    }

    /// Log `event` as happening at `ts` (unix seconds). Returns its row id, or 0 when collecting is off.
    pub fn record_at(&self, ts: i64, event: &Event) -> Result<i64> {
        if !self.is_enabled() {
            return Ok(0);
        }
        let (day, hour) = local_day_and_hour(ts);
        let meta = event.meta.as_ref().map(|m| m.to_string());
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO events (ts,day,hour,kind,project,agent,session_id,value,meta)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![
                    ts,
                    day,
                    hour,
                    event.kind.as_str(),
                    event.project,
                    event.agent,
                    event.session_id.map(|id| id as i64),
                    event.value,
                    meta
                ],
            )?;
            Ok(conn.last_insert_rowid())
        })
    }

    pub fn record(&self, event: &Event) -> Result<i64> {
        self.record_at(chrono::Utc::now().timestamp(), event)
    }

    /// For call sites that must never fail because of bookkeeping.
    pub fn record_quietly(&self, event: Event) {
        self.record_quietly_at(chrono::Utc::now().timestamp(), event);
    }

    pub fn record_quietly_at(&self, ts: i64, event: Event) {
        if let Err(e) = self.record_at(ts, &event) {
            eprintln!("[terp] could not log {} event: {e:#}", event.kind.as_str());
        }
    }

    /// Log that something of `kind` happened in the project at `path`.
    pub fn record_in_project(&self, kind: Kind, path: &str) {
        self.record_quietly(Event::new(kind).with_project(project_name(path)));
    }

    /// Change the value of an event that is still growing (an open state span).
    pub fn set_value(&self, row_id: i64, value: i64) -> Result<()> {
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE events SET value=?1 WHERE id=?2",
                params![value, row_id],
            )?;
            Ok(())
        })
    }

    /// Note that Terp is alive now, so a crash can later be dated.
    pub fn beat(&self, ts: i64) -> Result<()> {
        if !self.is_enabled() {
            return Ok(());
        }
        self.db.set_kv(HEARTBEAT_KEY, &ts.to_string())
    }

    /// Close whatever the previous run left open: sessions with no end, and the run itself.
    /// Call once at startup, before logging anything for this run.
    pub fn close_previous_run(&self) -> Result<()> {
        let Some(last_alive) = self
            .db
            .get_kv(HEARTBEAT_KEY)?
            .and_then(|raw| raw.parse::<i64>().ok())
        else {
            return Ok(());
        };
        for open in self.open_sessions()? {
            let ended = last_alive.max(open.started);
            let end = Event::new(Kind::SessionEnd)
                .with_session(open.session_id)
                .with_value(ended - open.started)
                .with_meta(serde_json::json!({ "reason": "app-quit" }));
            let end = match open.agent {
                Some(agent) => end.with_agent(agent),
                None => end,
            };
            let end = match open.project {
                Some(project) => end.with_project(project),
                None => end,
            };
            self.record_at(ended, &end)?;
        }
        self.record_at(last_alive, &Event::new(Kind::AppExit))?;
        Ok(())
    }

    fn open_sessions(&self) -> Result<Vec<OpenSession>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT s.session_id, s.ts, s.agent, s.project FROM events s
                 WHERE s.kind='session_start' AND NOT EXISTS (
                   SELECT 1 FROM events e
                   WHERE e.kind='session_end' AND e.session_id=s.session_id AND e.ts>=s.ts)",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(OpenSession {
                    session_id: row.get::<_, i64>(0)? as u64,
                    started: row.get(1)?,
                    agent: row.get(2)?,
                    project: row.get(3)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
    }

    /// Every event logged in local calendar year `year`, oldest first.
    pub fn events_in_year(&self, year: i32) -> Result<Vec<StoredEvent>> {
        let (from, to) = year_bounds(year);
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id,ts,day,hour,kind,project,agent,session_id,value,meta
                 FROM events WHERE day >= ?1 AND day < ?2 ORDER BY ts, id",
            )?;
            let rows = stmt.query_map(params![from, to], stored_event)?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
    }

    /// How many events of each kind were logged in `year` (most frequent first).
    pub fn counts_in_year(&self, year: i32) -> Result<Vec<KindCount>> {
        let (from, to) = year_bounds(year);
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT kind, COUNT(*) FROM events WHERE day >= ?1 AND day < ?2
                 GROUP BY kind ORDER BY COUNT(*) DESC, kind",
            )?;
            let rows = stmt.query_map(params![from, to], |row| {
                Ok(KindCount {
                    kind: row.get(0)?,
                    count: row.get(1)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
    }

    /// Delete every logged event (Settings → wipe stats).
    pub fn wipe(&self) -> Result<()> {
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM events", [])?;
            Ok(())
        })?;
        self.db.delete_kv(HEARTBEAT_KEY)
    }
}

struct OpenSession {
    session_id: u64,
    started: i64,
    agent: Option<String>,
    project: Option<String>,
}

fn stored_event(row: &rusqlite::Row) -> rusqlite::Result<StoredEvent> {
    let meta: Option<String> = row.get(9)?;
    Ok(StoredEvent {
        id: row.get(0)?,
        ts: row.get(1)?,
        day: row.get(2)?,
        hour: row.get(3)?,
        kind: row.get(4)?,
        project: row.get(5)?,
        agent: row.get(6)?,
        session_id: row.get(7)?,
        value: row.get(8)?,
        meta: meta.and_then(|raw| serde_json::from_str(&raw).ok()),
    })
}

fn year_bounds(year: i32) -> (String, String) {
    (format!("{year:04}-01-01"), format!("{:04}-01-01", year + 1))
}

fn local_day_and_hour(ts: i64) -> (String, u32) {
    let local = Local
        .timestamp_opt(ts, 0)
        .single()
        .unwrap_or_else(Local::now);
    (local.format("%Y-%m-%d").to_string(), local.hour())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_stats(tag: &str) -> Stats {
        let path = std::env::temp_dir().join(format!("terp-stats-{tag}-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        Stats::new(Arc::new(Db::open_at(&path).unwrap())).unwrap()
    }

    fn at(date: &str, hour: u32) -> i64 {
        let day = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap();
        Local
            .from_local_datetime(&day.and_hms_opt(hour, 30, 0).unwrap())
            .single()
            .unwrap()
            .timestamp()
    }

    #[test]
    fn an_event_round_trips_with_its_local_day_and_hour() {
        let stats = temp_stats("roundtrip");
        let event = Event::new(Kind::PrMerged)
            .with_project("terp")
            .with_agent("claude")
            .with_session(7)
            .with_value(3)
            .with_meta(serde_json::json!({ "number": 12 }));
        stats.record_at(at("2027-03-05", 23), &event).unwrap();

        let stored = &stats.events_in_year(2027).unwrap()[0];
        assert_eq!(stored.kind, "pr_merged");
        assert_eq!(stored.day, "2027-03-05");
        assert_eq!(stored.hour, 23);
        assert_eq!(stored.project.as_deref(), Some("terp"));
        assert_eq!(stored.session_id, Some(7));
        assert_eq!(stored.meta, Some(serde_json::json!({ "number": 12 })));
    }

    #[test]
    fn a_year_holds_only_its_own_events() {
        let stats = temp_stats("years");
        stats
            .record_at(at("2026-12-31", 12), &Event::new(Kind::AppLaunch))
            .unwrap();
        stats
            .record_at(at("2027-01-01", 9), &Event::new(Kind::AppLaunch))
            .unwrap();
        stats
            .record_at(at("2027-12-31", 9), &Event::new(Kind::ViewVisit))
            .unwrap();
        stats
            .record_at(at("2028-01-01", 9), &Event::new(Kind::AppLaunch))
            .unwrap();

        assert_eq!(stats.events_in_year(2027).unwrap().len(), 2);
        assert_eq!(
            stats.counts_in_year(2027).unwrap(),
            vec![
                KindCount {
                    kind: "app_launch".into(),
                    count: 1
                },
                KindCount {
                    kind: "view_visit".into(),
                    count: 1
                },
            ]
        );
    }

    #[test]
    fn a_growing_event_can_be_updated() {
        let stats = temp_stats("grow");
        let row = stats
            .record_at(
                at("2027-02-02", 10),
                &Event::new(Kind::StateSpan).with_value(0),
            )
            .unwrap();
        stats.set_value(row, 95).unwrap();
        assert_eq!(stats.events_in_year(2027).unwrap()[0].value, Some(95));
    }

    #[test]
    fn a_crashed_run_gets_its_open_sessions_closed_at_the_last_heartbeat() {
        let stats = temp_stats("crash");
        let start = at("2027-04-01", 10);
        stats
            .record_at(
                start,
                &Event::new(Kind::SessionStart)
                    .with_session(1)
                    .with_agent("claude"),
            )
            .unwrap();
        stats
            .record_at(start + 60, &Event::new(Kind::SessionStart).with_session(2))
            .unwrap();
        stats
            .record_at(
                start + 120,
                &Event::new(Kind::SessionEnd).with_session(2).with_value(60),
            )
            .unwrap();
        stats.beat(start + 600).unwrap();

        stats.close_previous_run().unwrap();

        let events = stats.events_in_year(2027).unwrap();
        let ends: Vec<_> = events.iter().filter(|e| e.kind == "session_end").collect();
        assert_eq!(ends.len(), 2, "session 2 was already closed");
        let closed = ends.iter().find(|e| e.session_id == Some(1)).unwrap();
        assert_eq!(closed.ts, start + 600);
        assert_eq!(closed.value, Some(600));
        assert_eq!(closed.agent.as_deref(), Some("claude"));
        assert!(events
            .iter()
            .any(|e| e.kind == "app_exit" && e.ts == start + 600));
    }

    #[test]
    fn closing_the_previous_run_is_skipped_on_the_very_first_launch() {
        let stats = temp_stats("first");
        stats.close_previous_run().unwrap();
        assert!(stats.events_in_year(2027).unwrap().is_empty());
    }

    #[test]
    fn nothing_is_logged_while_collecting_is_off_and_nothing_is_lost() {
        let stats = temp_stats("disabled");
        stats
            .record_at(at("2027-06-06", 6), &Event::new(Kind::AppLaunch))
            .unwrap();

        stats.set_enabled(false).unwrap();
        assert_eq!(
            stats
                .record_at(at("2027-06-06", 7), &Event::new(Kind::ViewVisit))
                .unwrap(),
            0
        );
        stats.beat(5).unwrap();
        assert_eq!(stats.events_in_year(2027).unwrap().len(), 1);

        stats.set_enabled(true).unwrap();
        stats
            .record_at(at("2027-06-06", 8), &Event::new(Kind::ViewVisit))
            .unwrap();
        assert_eq!(stats.events_in_year(2027).unwrap().len(), 2);
    }

    #[test]
    fn the_choice_to_stop_collecting_survives_a_restart() {
        let path =
            std::env::temp_dir().join(format!("terp-stats-restart-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let first = Stats::new(Arc::new(Db::open_at(&path).unwrap())).unwrap();
        assert!(first.is_enabled(), "collecting is on by default");
        first.set_enabled(false).unwrap();

        let second = Stats::new(Arc::new(Db::open_at(&path).unwrap())).unwrap();
        assert!(!second.is_enabled());
    }

    #[test]
    fn wiping_removes_everything() {
        let stats = temp_stats("wipe");
        stats
            .record_at(at("2027-06-06", 6), &Event::new(Kind::AppLaunch))
            .unwrap();
        stats.beat(1).unwrap();
        stats.wipe().unwrap();
        assert!(stats.events_in_year(2027).unwrap().is_empty());
        stats.close_previous_run().unwrap();
        assert!(stats.events_in_year(2027).unwrap().is_empty());
    }

    #[test]
    fn only_frontend_kinds_can_be_logged_from_the_frontend() {
        assert_eq!(Kind::from_frontend("view_visit"), Some(Kind::ViewVisit));
        assert_eq!(Kind::from_frontend("session_end"), None);
        assert_eq!(Kind::from_frontend("nonsense"), None);
    }

    #[test]
    fn every_kind_has_a_unique_stored_name() {
        let mut names: Vec<_> = ALL_KINDS.iter().map(|(_, n)| *n).collect();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), ALL_KINDS.len());
        assert_eq!(Kind::SplitViewUsed.as_str(), "split_view_used");
    }

    #[test]
    fn project_name_is_the_folder_name() {
        assert_eq!(project_name("/Users/me/code/Terp"), "Terp");
    }
}
