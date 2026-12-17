//! "Needs you": deciding which agent sessions wait for the user, and telling the UI, the tray and the CLI.
//!
//! Every [`TICK`] the service looks at the running agent sessions. A session needs you when it went quiet
//! for [`QUIET_BEFORE_ATTENTION_MS`] or when its virtual screen shows the agent's own "waiting for input"
//! marker, unless you are looking at it. The decision table is [`decide`]; [`AttentionTracker`] keeps the
//! per-session memory so one silence or prompt raises only once.
use std::collections::{HashMap, HashSet};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::common::root_key_for;
use crate::db::Db;
use crate::events::EventSink;
use crate::foreground::is_agent_cli;
use crate::procs::{AgentSession, SessionStatus, SharedProcs};
use crate::summarize;

/// Silence this long after output means the agent stopped and waits for you.
pub const QUIET_BEFORE_ATTENTION_MS: i64 = 12_000;
/// How often running agents are looked at.
pub const TICK: Duration = Duration::from_millis(1500);
/// Longest a notification waits for the agent's summary; after that the on-screen text is used.
const SUMMARY_WAIT: Duration = Duration::from_secs(10);
/// A marker must be seen on this many scans in a row, so a flash of text doesn't count.
const SCANS_TO_CONFIRM: u32 = 2;
/// Snooze length offered by the UI (30 minutes); the backend just stores the end time.
const ALERT_POLICY_KEY: &str = "alert_policy";

// ---- the decision table ------------------------------------------------------------------------

/// What the watcher knows about one agent session at one tick.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AttentionInput {
    /// The user is looking at this terminal right now.
    pub watched: bool,
    /// Already flagged "needs attention".
    pub flagged: bool,
    /// Silent long enough that the agent is presumably waiting.
    pub quiet: bool,
    /// The screen itself says the agent waits for input.
    pub asking: bool,
    /// This silence / this prompt was already notified or seen: never repeat it.
    pub already_handled: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    MarkSeen,
    Clear,
    Raise,
    None,
}

pub fn decide(input: AttentionInput) -> Action {
    if input.watched {
        return Action::MarkSeen;
    }
    if !input.quiet && !input.asking {
        return if input.flagged {
            Action::Clear
        } else {
            Action::None
        };
    }
    if input.already_handled {
        Action::None
    } else {
        Action::Raise
    }
}

// ---- on-screen "waiting for input" markers -----------------------------------------------------

/// Agents that announce on screen that they wait for you. That is a far better signal than silence:
/// such screens often keep animating, so they never go quiet.
fn input_prompt_markers(cli: &str) -> Option<Vec<Regex>> {
    match cli {
        "vibe" => Some(vec![
            Regex::new(r"(?i)user input required").expect("valid marker")
        ]),
        _ => None,
    }
}

pub fn has_input_prompt_markers(cli: &str) -> bool {
    input_prompt_markers(cli).is_some()
}

/// The screen shows the agent's own "waiting for input" marker.
pub fn shows_input_prompt(cli: &str, screen_lines: &[String]) -> bool {
    input_prompt_markers(cli).is_some_and(|markers| {
        screen_lines
            .iter()
            .any(|line| markers.iter().any(|m| m.is_match(line)))
    })
}

// ---- the tracker -------------------------------------------------------------------------------

/// The part of a session the tracker needs.
#[derive(Debug, Clone)]
pub struct SessionView {
    pub id: u64,
    pub cli: String,
    pub last_output_at: i64,
}

#[derive(Default)]
struct ScanState {
    /// `last_output_at` of the screen we last read.
    read_at: i64,
    /// Consecutive scans that showed the marker.
    hits: u32,
}

/// What one tick changed.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct TickOutcome {
    /// Sessions that need you from now on.
    pub raised: Vec<u64>,
    /// The set of flagged sessions changed (raised, cleared or a session ended).
    pub flags_changed: bool,
}

#[derive(Default)]
pub struct AttentionTracker {
    flagged: HashSet<u64>,
    /// Per session: the `last_output_at` we already flagged or that you already saw.
    handled_output_at: HashMap<u64, i64>,
    /// Sessions whose current on-screen prompt was already notified or seen.
    prompt_notified: HashSet<u64>,
    scans: HashMap<u64, ScanState>,
    asking: HashSet<u64>,
}

impl AttentionTracker {
    pub fn flagged(&self) -> Vec<u64> {
        let mut ids: Vec<u64> = self.flagged.iter().copied().collect();
        ids.sort_unstable();
        ids
    }

    pub fn dismiss(&mut self, id: u64, last_output_at: i64) -> bool {
        self.handled_output_at.insert(id, last_output_at);
        self.flagged.remove(&id)
    }

    /// Look at every running agent once. `read_screen` returns the session's current screen lines.
    pub fn tick(
        &mut self,
        now_ms: i64,
        watched: Option<u64>,
        sessions: &[SessionView],
        mut read_screen: impl FnMut(u64) -> Vec<String>,
    ) -> TickOutcome {
        let mut outcome = TickOutcome::default();
        self.forget_ended(sessions, &mut outcome);
        for session in sessions {
            let asking = self.update_asking(session, &mut read_screen);
            if !asking {
                self.prompt_notified.remove(&session.id);
            }
            let flagged = self.flagged.contains(&session.id);
            let already_handled = if asking {
                self.prompt_notified.contains(&session.id)
            } else {
                self.handled_output_at
                    .get(&session.id)
                    .is_some_and(|at| *at >= session.last_output_at)
            };
            let action = decide(AttentionInput {
                watched: watched == Some(session.id),
                flagged,
                quiet: now_ms - session.last_output_at > QUIET_BEFORE_ATTENTION_MS,
                asking,
                already_handled,
            });
            self.apply(action, session, asking, flagged, &mut outcome);
        }
        outcome
    }

    fn apply(
        &mut self,
        action: Action,
        session: &SessionView,
        asking: bool,
        flagged: bool,
        outcome: &mut TickOutcome,
    ) {
        let id = session.id;
        if matches!(action, Action::MarkSeen | Action::Raise) {
            self.handled_output_at.insert(id, session.last_output_at);
            if asking {
                self.prompt_notified.insert(id);
            }
        }
        match action {
            Action::Clear => outcome.flags_changed |= self.flagged.remove(&id),
            Action::MarkSeen if flagged => outcome.flags_changed |= self.flagged.remove(&id),
            Action::Raise => {
                outcome.flags_changed |= self.flagged.insert(id);
                outcome.raised.push(id);
            }
            _ => {}
        }
    }

    /// Drop the memory of sessions that are gone (and their flags).
    fn forget_ended(&mut self, running: &[SessionView], outcome: &mut TickOutcome) {
        let live: HashSet<u64> = running.iter().map(|s| s.id).collect();
        let before = self.flagged.len();
        self.flagged.retain(|id| live.contains(id));
        outcome.flags_changed |= self.flagged.len() != before;
        self.handled_output_at.retain(|id, _| live.contains(id));
        self.prompt_notified.retain(|id| live.contains(id));
        self.scans.retain(|id, _| live.contains(id));
        self.asking.retain(|id| live.contains(id));
    }

    /// Does this session's screen show the agent's "waiting" marker? A screen is only read when it changed
    /// (or while a first hit awaits confirmation).
    fn update_asking(
        &mut self,
        session: &SessionView,
        read_screen: &mut impl FnMut(u64) -> Vec<String>,
    ) -> bool {
        if !has_input_prompt_markers(&session.cli) {
            return false;
        }
        let previous = self.scans.entry(session.id).or_insert(ScanState {
            read_at: -1,
            hits: 0,
        });
        let changed = previous.read_at != session.last_output_at;
        let awaiting_confirmation = previous.hits > 0 && previous.hits < SCANS_TO_CONFIRM;
        if !changed && !awaiting_confirmation {
            return self.asking.contains(&session.id); // same screen as last time: same answer
        }
        let hit = shows_input_prompt(&session.cli, &read_screen(session.id));
        let hits = if hit { previous.hits + 1 } else { 0 };
        *previous = ScanState {
            read_at: session.last_output_at,
            hits,
        };
        if hits >= SCANS_TO_CONFIRM {
            self.asking.insert(session.id);
        } else {
            self.asking.remove(&session.id);
        }
        self.asking.contains(&session.id)
    }
}

// ---- alert policy (do not disturb, snooze, summaries) ------------------------------------------

/// When may Terp interrupt you? Persisted in the DB so it holds with the window hidden or no window at all.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct AlertPolicy {
    pub do_not_disturb: bool,
    /// Let an agent write the notification summary (otherwise the on-screen question is used).
    pub ai_summaries: bool,
    /// Session id → unix ms until which that session's alerts stay silent. Not persisted.
    #[serde(skip)]
    pub snoozed_until: HashMap<u64, i64>,
}

impl AlertPolicy {
    pub fn is_snoozed(&self, session_id: u64, now_ms: i64) -> bool {
        self.snoozed_until.get(&session_id).copied().unwrap_or(0) > now_ms
    }

    /// Popups, system notifications and sounds all follow this; the entry still lands in the notification list.
    pub fn may_interrupt(&self, session_id: u64, now_ms: i64) -> bool {
        !self.do_not_disturb && !self.is_snoozed(session_id, now_ms)
    }
}

// ---- what the question looks like --------------------------------------------------------------

const MAX_LINE_CHARS: usize = 160;
const MAX_SUMMARY_LINES: usize = 6;
const QUESTION_LOOKBACK_LINES: usize = 14;

fn is_box_drawing(c: char) -> bool {
    ('\u{2500}'..='\u{257F}').contains(&c) || ('\u{2580}'..='\u{259F}').contains(&c)
}

/// Readable lines: box borders removed, blank and decoration-only lines dropped, repeats collapsed.
pub fn clean_lines(screen: &[String]) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for raw in screen {
        let spaced: String = raw
            .chars()
            .map(|c| if is_box_drawing(c) { ' ' } else { c })
            .collect();
        let text = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
        if !text.chars().any(char::is_alphanumeric) || lines.last() == Some(&text) {
            continue;
        }
        if text.chars().count() > MAX_LINE_CHARS {
            let cut: String = text.chars().take(MAX_LINE_CHARS - 1).collect();
            lines.push(format!("{cut}…"));
        } else {
            lines.push(text);
        }
    }
    lines
}

/// What the agent is waiting on: the last question (with the line before it and any options after),
/// else the last few lines.
pub fn quick_question(screen: &[String]) -> Vec<String> {
    let lines = clean_lines(screen);
    let recent_start = lines.len().saturating_sub(QUESTION_LOOKBACK_LINES);
    let recent = &lines[recent_start..];
    let asked = recent.iter().rposition(|l| l.contains('?'));
    let picked: &[String] = match asked {
        None => &lines[lines.len().saturating_sub(4)..],
        Some(i) => &recent[i.saturating_sub(1)..],
    };
    picked.iter().take(MAX_SUMMARY_LINES).cloned().collect()
}

// ---- the service -------------------------------------------------------------------------------

struct Inner {
    tracker: AttentionTracker,
    watched: Option<u64>,
    policy: AlertPolicy,
}

/// Runs the watcher thread, owns the flags and raises notifications. Shared by terp-app and the CLI server.
pub struct Attention {
    inner: Mutex<Inner>,
    procs: SharedProcs,
    db: Arc<Db>,
    sink: Arc<dyn EventSink>,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Attention {
    pub fn new(procs: SharedProcs, db: Arc<Db>, sink: Arc<dyn EventSink>) -> Arc<Self> {
        let policy = load_policy(&db);
        Arc::new(Self {
            inner: Mutex::new(Inner {
                tracker: AttentionTracker::default(),
                watched: None,
                policy,
            }),
            procs,
            db,
            sink,
        })
    }

    /// Start the watcher thread.
    pub fn start(self: &Arc<Self>) {
        let service = self.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(TICK);
            service.tick();
        });
    }

    /// Ids of the sessions that need the user right now.
    pub fn list(&self) -> Vec<u64> {
        self.inner.lock().unwrap().tracker.flagged()
    }

    /// The user looks at `session` (a focused window on the Sessions tab), or at nothing.
    /// With no window (CLI only) nothing is watched.
    pub fn set_watched(&self, session: Option<u64>, window_focused: bool) {
        self.inner.lock().unwrap().watched = if window_focused { session } else { None };
    }

    pub fn dismiss(&self, id: u64) {
        let last_output_at = self
            .procs
            .list()
            .iter()
            .find(|s| s.id == id)
            .map_or(0, |s| s.last_output_at);
        let changed = self
            .inner
            .lock()
            .unwrap()
            .tracker
            .dismiss(id, last_output_at);
        if changed {
            self.emit_changed();
        }
    }

    pub fn policy(&self) -> AlertPolicy {
        self.inner.lock().unwrap().policy.clone()
    }

    pub fn set_policy(&self, do_not_disturb: bool, ai_summaries: bool) {
        let mut inner = self.inner.lock().unwrap();
        inner.policy.do_not_disturb = do_not_disturb;
        inner.policy.ai_summaries = ai_summaries;
        if let Ok(json) = serde_json::to_string(&inner.policy) {
            let _ = self.db.set_kv(ALERT_POLICY_KEY, &json);
        }
    }

    pub fn snooze(&self, session: u64, until_ms: i64) {
        self.inner
            .lock()
            .unwrap()
            .policy
            .snoozed_until
            .insert(session, until_ms);
    }

    fn emit_changed(&self) {
        self.sink.emit(
            "attention://changed",
            serde_json::json!({ "ids": self.list() }),
        );
    }

    fn tick(self: &Arc<Self>) {
        let sessions = self.running_agents();
        let views: Vec<SessionView> = sessions
            .iter()
            .map(|s| SessionView {
                id: s.id,
                cli: s.cli.clone(),
                last_output_at: s.last_output_at,
            })
            .collect();
        let outcome = {
            let mut inner = self.inner.lock().unwrap();
            let watched = inner.watched;
            inner.tracker.tick(now_ms(), watched, &views, |id| {
                self.procs.screen_lines(id).unwrap_or_default()
            })
        };
        if outcome.flags_changed {
            self.emit_changed();
        }
        for id in outcome.raised {
            if let Some(session) = sessions.iter().find(|s| s.id == id) {
                self.raise(session.clone());
            }
        }
    }

    fn running_agents(&self) -> Vec<AgentSession> {
        self.procs
            .list()
            .into_iter()
            .filter(|s| s.status == SessionStatus::Running && is_agent_cli(&s.cli))
            .collect()
    }

    /// Write the question's summary (the agent's own, else the on-screen text), then announce it.
    /// Runs off the watcher thread: the agent can take seconds.
    fn raise(self: &Arc<Self>, session: AgentSession) {
        let service = self.clone();
        std::thread::spawn(move || {
            let screen = service.procs.screen_lines(session.id).unwrap_or_default();
            let mut summary = quick_question(&screen);
            if service.policy().ai_summaries {
                let agent = summary_agent_for(&session);
                if let Some(written) = write_summary(&agent, &screen) {
                    summary = written.lines().map(str::to_string).collect();
                }
            }
            let loud = service.policy().may_interrupt(session.id, now_ms());
            let project = session
                .cwd
                .rsplit('/')
                .find(|part| !part.is_empty())
                .unwrap_or(&session.cwd)
                .to_string();
            service.sink.emit(
                "attention://raised",
                serde_json::json!({
                    "session_id": session.id,
                    "cwd": session.cwd,
                    "cli": session.cli,
                    "title": format!("{} in {} needs attention", session.cli, project),
                    "body": format!("{project} — waiting for your input"),
                    "summary": summary,
                    "loud": loud,
                }),
            );
        });
    }
}

fn load_policy(db: &Db) -> AlertPolicy {
    db.get_kv(ALERT_POLICY_KEY)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or(AlertPolicy {
            do_not_disturb: false,
            ai_summaries: true,
            snoozed_until: HashMap::new(),
        })
}

/// The agent that writes summaries: the one configured for the session's folder, else the session's own.
fn summary_agent_for(session: &AgentSession) -> String {
    let configured = crate::config::load_config().ok().and_then(|cfg| {
        crate::config::effective_root(&cfg, root_key_for(&session.cwd).as_deref(), &session.cwd)
            .and_then(|root| root.agent)
    });
    configured.unwrap_or_else(|| {
        if is_agent_cli(&session.cli) {
            session.cli.clone()
        } else {
            "claude".to_string()
        }
    })
}

const LINES_FOR_AGENT: usize = 40;

/// Ask `agent` (run headlessly) for a short summary of the screen; None when it can't or won't in time.
fn write_summary(agent: &str, screen: &[String]) -> Option<String> {
    if screen.is_empty() {
        return None;
    }
    let tail = &screen[screen.len().saturating_sub(LINES_FOR_AGENT)..];
    let text = tail.join("\n");
    let agent = agent.to_string();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(summarize::summarize(
            &agent,
            summarize::Kind::Question,
            &text,
        ));
    });
    rx.recv_timeout(SUMMARY_WAIT)
        .ok()
        .and_then(Result::ok)
        .filter(|s| !s.trim().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: AttentionInput = AttentionInput {
        watched: false,
        flagged: false,
        quiet: false,
        asking: false,
        already_handled: false,
    };

    #[test]
    fn busy_agent_does_nothing_and_stale_flag_clears() {
        assert_eq!(decide(BASE), Action::None);
        assert_eq!(
            decide(AttentionInput {
                flagged: true,
                ..BASE
            }),
            Action::Clear
        );
    }

    #[test]
    fn raises_once_when_the_agent_went_quiet() {
        let quiet = AttentionInput {
            quiet: true,
            ..BASE
        };
        assert_eq!(decide(quiet), Action::Raise);
        assert_eq!(
            decide(AttentionInput {
                already_handled: true,
                ..quiet
            }),
            Action::None
        );
    }

    #[test]
    fn raises_when_the_screen_asks_even_though_output_never_stops() {
        let asking = AttentionInput {
            asking: true,
            ..BASE
        };
        assert_eq!(decide(asking), Action::Raise);
        assert_eq!(
            decide(AttentionInput {
                flagged: true,
                ..asking
            }),
            Action::Raise
        );
        assert_eq!(
            decide(AttentionInput {
                already_handled: true,
                ..asking
            }),
            Action::None
        );
    }

    #[test]
    fn never_raises_while_watched() {
        assert_eq!(
            decide(AttentionInput {
                watched: true,
                asking: true,
                ..BASE
            }),
            Action::MarkSeen
        );
        assert_eq!(
            decide(AttentionInput {
                watched: true,
                quiet: true,
                flagged: true,
                ..BASE
            }),
            Action::MarkSeen
        );
    }

    #[test]
    fn markers_match_per_agent() {
        let screen = vec!["working".to_string(), "│ User input required │".to_string()];
        assert!(shows_input_prompt("vibe", &screen));
        assert!(!shows_input_prompt("claude", &screen));
        assert!(has_input_prompt_markers("vibe"));
        assert!(!has_input_prompt_markers("claude"));
    }

    fn view(id: u64, cli: &str, last_output_at: i64) -> SessionView {
        SessionView {
            id,
            cli: cli.to_string(),
            last_output_at,
        }
    }

    #[test]
    fn quiet_agent_raises_once_per_silence() {
        let mut tracker = AttentionTracker::default();
        let sessions = [view(1, "claude", 0)];
        let silent = QUIET_BEFORE_ATTENTION_MS + 1;
        let first = tracker.tick(silent, None, &sessions, |_| vec![]);
        assert_eq!(first.raised, vec![1]);
        assert!(first.flags_changed);
        assert_eq!(tracker.flagged(), vec![1]);
        let second = tracker.tick(silent + 1500, None, &sessions, |_| vec![]);
        assert!(second.raised.is_empty());
        // New output ends the silence and clears the flag; the next silence raises again.
        let busy = [view(1, "claude", silent + 2000)];
        let cleared = tracker.tick(silent + 2100, None, &busy, |_| vec![]);
        assert!(cleared.flags_changed && tracker.flagged().is_empty());
        let again = tracker.tick(silent + 2000 + silent, None, &busy, |_| vec![]);
        assert_eq!(again.raised, vec![1]);
    }

    #[test]
    fn watched_session_is_marked_seen_not_raised() {
        let mut tracker = AttentionTracker::default();
        let sessions = [view(1, "claude", 0)];
        let silent = QUIET_BEFORE_ATTENTION_MS + 1;
        let outcome = tracker.tick(silent, Some(1), &sessions, |_| vec![]);
        assert!(outcome.raised.is_empty());
        // Looking away later does not re-raise the silence that was already seen.
        let later = tracker.tick(silent + 1500, None, &sessions, |_| vec![]);
        assert!(later.raised.is_empty());
    }

    #[test]
    fn prompt_needs_two_scans_and_raises_once_until_it_disappears() {
        let mut tracker = AttentionTracker::default();
        let sessions = [view(1, "vibe", 1_000)];
        let prompt = || vec!["User input required".to_string()];
        let first = tracker.tick(2_000, None, &sessions, |_| prompt());
        assert!(first.raised.is_empty(), "one sighting is not enough");
        let second = tracker.tick(3_500, None, &sessions, |_| prompt());
        assert_eq!(second.raised, vec![1]);
        let third = tracker.tick(5_000, None, &sessions, |_| prompt());
        assert!(third.raised.is_empty());
        // The prompt goes away and later comes back: re-armed.
        let moved = [view(1, "vibe", 6_000)];
        tracker.tick(6_100, None, &moved, |_| vec!["thinking".to_string()]);
        let moved2 = [view(1, "vibe", 7_000)];
        tracker.tick(7_100, None, &moved2, |_| prompt());
        let again = tracker.tick(8_600, None, &moved2, |_| prompt());
        assert_eq!(again.raised, vec![1]);
    }

    #[test]
    fn ended_sessions_lose_their_flag() {
        let mut tracker = AttentionTracker::default();
        let silent = QUIET_BEFORE_ATTENTION_MS + 1;
        tracker.tick(silent, None, &[view(1, "claude", 0)], |_| vec![]);
        let outcome = tracker.tick(silent + 1500, None, &[], |_| vec![]);
        assert!(outcome.flags_changed);
        assert!(tracker.flagged().is_empty());
    }

    #[test]
    fn policy_respects_do_not_disturb_and_snooze() {
        let mut policy = AlertPolicy::default();
        assert!(policy.may_interrupt(1, 1_000));
        policy.snoozed_until.insert(1, 2_000);
        assert!(!policy.may_interrupt(1, 1_000));
        assert!(policy.may_interrupt(1, 2_000));
        assert!(policy.may_interrupt(2, 1_000));
        policy.do_not_disturb = true;
        assert!(!policy.may_interrupt(2, 5_000));
    }

    #[test]
    fn question_summary_picks_the_last_question_with_context() {
        let screen: Vec<String> = [
            "──────────",
            "Reading files",
            "Which database should I use?",
            "1. sqlite",
            "2. postgres",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            quick_question(&screen),
            vec![
                "Reading files",
                "Which database should I use?",
                "1. sqlite",
                "2. postgres"
            ]
        );
        let no_question: Vec<String> = ["a one", "b two", "c three", "d four", "e five"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            quick_question(&no_question),
            vec!["b two", "c three", "d four", "e five"]
        );
    }
}
