//! Turns what the sessions are doing into stats events, by looking at them every few seconds.
//! Watching from the outside keeps the PTY reader untouched, and a short-lived blip between two
//! looks is noise anyway.
//!
//! Per agent session it logs: start, end (with what it changed in git), the stretches it spent
//! working / idle / waiting on you, and how long you left it waiting before replying.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use terp_core::db::Db;
use terp_core::procs::{AgentSession, SessionStatus, SharedProcs};

use crate::git_delta::{self, Baseline};
use crate::stats::{project_name, Event, Kind, Stats};

const SAMPLE_EVERY: Duration = Duration::from_secs(5);

// The same thresholds the UI uses to show working / idle / needs-attention (src/lib/agents.ts).
const WORKING_WINDOW_MS: i64 = 5_000;
const QUIET_BEFORE_WAITING_MS: i64 = 12_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentState {
    Working,
    Idle,
    /// Silent long enough that the agent is presumably waiting for you.
    Waiting,
}

impl AgentState {
    fn as_str(self) -> &'static str {
        match self {
            AgentState::Working => "working",
            AgentState::Idle => "idle",
            AgentState::Waiting => "waiting",
        }
    }
}

pub fn classify(now_ms: i64, last_output_ms: i64) -> AgentState {
    let silent_for = now_ms - last_output_ms;
    if silent_for < WORKING_WINDOW_MS {
        AgentState::Working
    } else if silent_for < QUIET_BEFORE_WAITING_MS {
        AgentState::Idle
    } else {
        AgentState::Waiting
    }
}

/// An agent session being followed.
struct Tracked {
    agent: String,
    cwd: String,
    project: String,
    started_at: i64,
    baseline: Option<Baseline>,
    state: AgentState,
    state_since: i64,
    span_row: i64,
    last_output_ms: i64,
    reply_logged: bool,
}

/// Why a tracked session is no longer followed.
enum Ending {
    Exited,
    Closed,
    AgentChanged,
    CollectingStopped,
}

impl Ending {
    fn reason(&self) -> &'static str {
        match self {
            Ending::Exited => "exited",
            Ending::Closed => "closed",
            Ending::AgentChanged => "agent-changed",
            Ending::CollectingStopped => "collecting-stopped",
        }
    }
}

pub struct SessionTracker {
    stats: Arc<Stats>,
    db: Arc<Db>,
    tracked: Mutex<HashMap<u64, Tracked>>,
}

impl SessionTracker {
    pub fn new(stats: Arc<Stats>, db: Arc<Db>) -> Self {
        SessionTracker {
            stats,
            db,
            tracked: Mutex::new(HashMap::new()),
        }
    }

    /// Look at the sessions as they are `now_ms` (unix milliseconds) and log what changed.
    pub fn tick(&self, sessions: &[AgentSession], now_ms: i64) {
        if !self.stats.is_enabled() {
            return;
        }
        let live: HashMap<u64, &AgentSession> = sessions
            .iter()
            .filter(|s| s.status == SessionStatus::Running && s.is_agent)
            .map(|s| (s.id, s))
            .collect();
        let finished = self.follow_tracked(sessions, &live, now_ms);
        for (id, tracked, ending) in finished {
            self.log_end(id, &tracked, &ending, now_ms / 1000);
        }
        for session in live.values() {
            if !self.is_tracked(session.id) {
                self.begin(session, now_ms);
            }
        }
    }

    /// A human typed into session `id`. If its agent had been waiting, log how long it waited.
    pub fn on_input(&self, id: u64, data: &str, now_ms: i64) {
        if !self.stats.is_enabled() {
            return;
        }
        // Terminal replies and focus reports are escape sequences, not you typing.
        if data.starts_with('\x1b') {
            return;
        }
        let mut tracked = self.tracked.lock().unwrap();
        let Some(session) = tracked.get_mut(&id) else {
            return;
        };
        if session.state != AgentState::Waiting || session.reply_logged {
            return;
        }
        session.reply_logged = true;
        let waited = now_ms - (session.last_output_ms + QUIET_BEFORE_WAITING_MS);
        self.stats.record_quietly_at(
            now_ms / 1000,
            Event::new(Kind::ReplyLatency)
                .with_session(id)
                .with_agent(&session.agent)
                .with_project(&session.project)
                .with_value(waited.max(0)),
        );
    }

    /// Close out every followed session as of `now_ms`, so what is logged is complete when
    /// collecting is switched off. Call it *before* disabling the log.
    pub fn stop_following(&self, now_ms: i64) {
        let all: Vec<(u64, Tracked)> = self.tracked.lock().unwrap().drain().collect();
        for (id, t) in all {
            self.close_span(&t, now_ms / 1000);
            self.log_end(id, &t, &Ending::CollectingStopped, now_ms / 1000);
        }
    }

    fn is_tracked(&self, id: u64) -> bool {
        self.tracked.lock().unwrap().contains_key(&id)
    }

    /// Update every tracked session's state; hand back the ones that are over.
    fn follow_tracked(
        &self,
        sessions: &[AgentSession],
        live: &HashMap<u64, &AgentSession>,
        now_ms: i64,
    ) -> Vec<(u64, Tracked, Ending)> {
        let mut tracked = self.tracked.lock().unwrap();
        let ended: Vec<u64> = tracked
            .iter()
            .filter(|(id, t)| live.get(id).is_none_or(|s| s.cli != t.agent))
            .map(|(id, _)| *id)
            .collect();
        let mut finished = Vec::new();
        for id in ended {
            let Some(t) = tracked.remove(&id) else {
                continue;
            };
            self.close_span(&t, now_ms / 1000);
            let ending = ending_of(sessions, live, id);
            finished.push((id, t, ending));
        }
        for (id, t) in tracked.iter_mut() {
            self.follow_state(*id, t, live[id], now_ms);
        }
        finished
    }

    fn follow_state(&self, id: u64, t: &mut Tracked, session: &AgentSession, now_ms: i64) {
        t.last_output_ms = session.last_output_at;
        let state = classify(now_ms, session.last_output_at);
        let now = now_ms / 1000;
        if state == t.state {
            self.close_span(t, now);
            return;
        }
        self.close_span(t, now);
        t.state = state;
        t.state_since = now;
        t.reply_logged = false;
        t.span_row = self.open_span(id, t);
    }

    fn open_span(&self, id: u64, t: &Tracked) -> i64 {
        let event = Event::new(Kind::StateSpan)
            .with_session(id)
            .with_agent(&t.agent)
            .with_project(&t.project)
            .with_value(0)
            .with_meta(serde_json::json!({ "state": t.state.as_str() }));
        self.stats
            .record_at(t.state_since, &event)
            .unwrap_or_else(|e| {
                eprintln!("[terp] could not open a state span: {e:#}");
                0
            })
    }

    /// Bring the span's length up to `now`; it keeps growing until the state changes.
    fn close_span(&self, t: &Tracked, now: i64) {
        if t.span_row == 0 {
            return;
        }
        if let Err(e) = self
            .stats
            .set_value(t.span_row, (now - t.state_since).max(0))
        {
            eprintln!("[terp] could not update a state span: {e:#}");
        }
    }

    fn begin(&self, session: &AgentSession, now_ms: i64) {
        let now = now_ms / 1000;
        let project = self.project_for(&session.cwd);
        self.stats.record_quietly_at(
            now,
            Event::new(Kind::SessionStart)
                .with_session(session.id)
                .with_agent(&session.cli)
                .with_project(&project)
                .with_meta(serde_json::json!({ "cwd": session.cwd })),
        );
        let mut t = Tracked {
            agent: session.cli.clone(),
            cwd: session.cwd.clone(),
            project,
            started_at: now,
            baseline: git_delta::baseline(&session.cwd),
            state: classify(now_ms, session.last_output_at),
            state_since: now,
            span_row: 0,
            last_output_ms: session.last_output_at,
            reply_logged: false,
        };
        t.span_row = self.open_span(session.id, &t);
        self.tracked.lock().unwrap().insert(session.id, t);
    }

    fn log_end(&self, id: u64, t: &Tracked, ending: &Ending, now: i64) {
        let mut meta = serde_json::json!({ "reason": ending.reason(), "cwd": t.cwd });
        let delta = t
            .baseline
            .as_ref()
            .and_then(|baseline| git_delta::delta_since(&t.cwd, baseline));
        if let (Some(delta), Some(fields)) = (delta, meta.as_object_mut()) {
            fields.insert("commits".into(), delta.commits.into());
            fields.insert("lines_added".into(), delta.lines_added.into());
            fields.insert("lines_removed".into(), delta.lines_removed.into());
        }
        self.stats.record_quietly_at(
            now,
            Event::new(Kind::SessionEnd)
                .with_session(id)
                .with_agent(&t.agent)
                .with_project(&t.project)
                .with_value((now - t.started_at).max(0))
                .with_meta(meta),
        );
    }

    /// The project a folder belongs to: the cached project holding it (the deepest, for nested
    /// ones), else the folder's own name.
    fn project_for(&self, cwd: &str) -> String {
        let projects = self.db.all_projects().unwrap_or_default();
        projects
            .iter()
            .filter(|p| path_contains(&p.path, cwd))
            .max_by_key(|p| p.path.len())
            .map_or_else(|| project_name(cwd), |p| p.name.clone())
    }
}

fn path_contains(root: &str, path: &str) -> bool {
    path == root || path.starts_with(&format!("{}/", root.trim_end_matches('/')))
}

fn ending_of(sessions: &[AgentSession], live: &HashMap<u64, &AgentSession>, id: u64) -> Ending {
    if live.contains_key(&id) {
        return Ending::AgentChanged;
    }
    match sessions.iter().find(|s| s.id == id) {
        Some(s) if s.status == SessionStatus::Exited => Ending::Exited,
        Some(_) => Ending::AgentChanged,
        None => Ending::Closed,
    }
}

/// Follow the sessions for as long as the app runs, and keep the heartbeat that dates a crash.
pub fn spawn_sampler(procs: SharedProcs, tracker: Arc<SessionTracker>, stats: Arc<Stats>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(SAMPLE_EVERY);
        let now = chrono::Utc::now();
        tracker.tick(&procs.list(), now.timestamp_millis());
        if let Err(e) = stats.beat(now.timestamp()) {
            eprintln!("[terp] could not write the stats heartbeat: {e:#}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(tag: &str) -> (Arc<Stats>, SessionTracker) {
        let path =
            std::env::temp_dir().join(format!("terp-sampler-{tag}-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let db = Arc::new(Db::open_at(&path).unwrap());
        let stats = Arc::new(Stats::new(db.clone()).unwrap());
        (stats.clone(), SessionTracker::new(stats, db))
    }

    fn session(id: u64, cli: &str, status: SessionStatus, last_output_ms: i64) -> AgentSession {
        AgentSession {
            id,
            cli: cli.into(),
            is_agent: terp_core::foreground::is_agent_cli(cli),
            cwd: std::env::temp_dir().to_string_lossy().into_owned(),
            pid: None,
            started_at: 0,
            status,
            goal: None,
            last_output_at: last_output_ms,
            conversation_id: None,
            model: None,
        }
    }

    fn kinds(stats: &Stats) -> Vec<String> {
        stats
            .events_in_year(year_of(T0))
            .unwrap()
            .into_iter()
            .map(|e| e.kind)
            .collect()
    }

    const T0: i64 = 1_800_000_000_000;

    #[test]
    fn the_states_follow_the_ui_thresholds() {
        assert_eq!(classify(T0 + 4_999, T0), AgentState::Working);
        assert_eq!(classify(T0 + 5_000, T0), AgentState::Idle);
        assert_eq!(classify(T0 + 11_999, T0), AgentState::Idle);
        assert_eq!(classify(T0 + 12_000, T0), AgentState::Waiting);
    }

    #[test]
    fn a_plain_shell_is_not_followed() {
        let (stats, tracker) = setup("shell");
        tracker.tick(&[session(1, "fish", SessionStatus::Running, T0)], T0);
        assert!(kinds(&stats).is_empty());
    }

    #[test]
    fn an_agent_session_is_logged_from_start_to_end() {
        let (stats, tracker) = setup("lifecycle");
        let running = session(1, "claude", SessionStatus::Running, T0);
        tracker.tick(std::slice::from_ref(&running), T0);
        tracker.tick(&[running], T0 + 60_000);
        let gone = session(1, "claude", SessionStatus::Exited, T0);
        tracker.tick(&[gone], T0 + 90_000);

        let events = stats.events_in_year(year_of(T0 + 90_000)).unwrap();
        let end = events.iter().find(|e| e.kind == "session_end").unwrap();
        assert_eq!(end.agent.as_deref(), Some("claude"));
        assert_eq!(end.value, Some(90));
        assert_eq!(end.meta.as_ref().unwrap()["reason"], "exited");
        assert!(events.iter().any(|e| e.kind == "session_start"));
    }

    #[test]
    fn a_killed_session_ends_as_closed() {
        let (stats, tracker) = setup("closed");
        tracker.tick(&[session(1, "codex", SessionStatus::Running, T0)], T0);
        tracker.tick(&[], T0 + 10_000);
        let events = stats.events_in_year(year_of(T0)).unwrap();
        let end = events.iter().find(|e| e.kind == "session_end").unwrap();
        assert_eq!(end.meta.as_ref().unwrap()["reason"], "closed");
    }

    #[test]
    fn state_spans_grow_and_split_when_the_state_changes() {
        let (stats, tracker) = setup("spans");
        let mut s = session(1, "claude", SessionStatus::Running, T0);
        tracker.tick(&[s.clone()], T0 + 1_000);
        tracker.tick(&[s.clone()], T0 + 3_000);
        s.last_output_at = T0 + 3_000;
        tracker.tick(&[s.clone()], T0 + 20_000);

        let spans: Vec<_> = stats
            .events_in_year(year_of(T0))
            .unwrap()
            .into_iter()
            .filter(|e| e.kind == "state_span")
            .collect();
        assert_eq!(spans.len(), 2);
        assert_eq!(spans[0].meta.as_ref().unwrap()["state"], "working");
        assert_eq!(spans[0].value, Some(19));
        assert_eq!(spans[1].meta.as_ref().unwrap()["state"], "waiting");
    }

    #[test]
    fn a_reply_after_waiting_is_logged_once() {
        let (stats, tracker) = setup("reply");
        let s = session(1, "claude", SessionStatus::Running, T0);
        tracker.tick(std::slice::from_ref(&s), T0 + 30_000);

        tracker.on_input(1, "\x1b[I", T0 + 40_000);
        tracker.on_input(1, "y\r", T0 + 42_000);
        tracker.on_input(1, "again", T0 + 43_000);

        let replies: Vec<_> = stats
            .events_in_year(year_of(T0))
            .unwrap()
            .into_iter()
            .filter(|e| e.kind == "reply_latency")
            .collect();
        assert_eq!(replies.len(), 1);
        assert_eq!(replies[0].value, Some(30_000));
    }

    #[test]
    fn typing_into_a_working_agent_is_not_a_reply() {
        let (stats, tracker) = setup("noreply");
        let s = session(1, "claude", SessionStatus::Running, T0);
        tracker.tick(&[s], T0 + 1_000);
        tracker.on_input(1, "hi", T0 + 2_000);
        assert!(!kinds(&stats).contains(&"reply_latency".to_string()));
    }

    #[test]
    fn switching_collection_off_closes_open_sessions_and_stops_logging() {
        let (stats, tracker) = setup("off");
        let s = session(1, "claude", SessionStatus::Running, T0);
        tracker.tick(std::slice::from_ref(&s), T0);

        tracker.stop_following(T0 + 20_000);
        stats.set_enabled(false).unwrap();
        tracker.tick(std::slice::from_ref(&s), T0 + 40_000);

        let events = stats.events_in_year(year_of(T0)).unwrap();
        let ends: Vec<_> = events.iter().filter(|e| e.kind == "session_end").collect();
        assert_eq!(ends.len(), 1);
        assert_eq!(
            ends[0].meta.as_ref().unwrap()["reason"],
            "collecting-stopped"
        );
        assert_eq!(ends[0].value, Some(20));

        stats.set_enabled(true).unwrap();
        tracker.tick(std::slice::from_ref(&s), T0 + 60_000);
        let starts = stats
            .events_in_year(year_of(T0))
            .unwrap()
            .into_iter()
            .filter(|e| e.kind == "session_start")
            .count();
        assert_eq!(starts, 2, "the running session is picked up again");
    }

    #[test]
    fn nested_folders_belong_to_the_enclosing_path() {
        assert!(path_contains("/code/terp", "/code/terp"));
        assert!(path_contains("/code/terp", "/code/terp/src"));
        assert!(!path_contains("/code/terp", "/code/terp-two"));
    }

    fn year_of(ms: i64) -> i32 {
        use chrono::Datelike;
        chrono::Local
            .timestamp_millis_opt(ms)
            .single()
            .unwrap()
            .year()
    }

    use chrono::TimeZone;
}
