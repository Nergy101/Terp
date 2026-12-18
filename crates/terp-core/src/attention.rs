//! "Needs you": deciding which agent sessions wait for the user, and telling the UI, the tray and the CLI.
//!
//! Signals are combined in priority order:
//! 1. Explicit lifecycle hook signals (`terp signal` / IPC `attention.signal`) — zero latency, zero false positives.
//! 2. Bottom-of-screen prompt / permission markers (precompiled with `OnceLock` per agent CLI, scanned only in the
//!    bottom [`PROMPT_LOOKBACK_LINES`] non-empty lines so scrolled-up history never false-triggers).
//! 3. Busy/working suppression — when the bottom [`BUSY_LOOKBACK_LINES`] show a spinner or active status line,
//!    normal silence detection is suppressed (up to [`STALE_BUSY_MS`] so a wedged session still alerts).
//! 4. Silence fallback ([`QUIET_BEFORE_ATTENTION_MS`]) when no explicit prompt or working indicator is active.
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::mpsc;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::common::root_key_for;
use crate::config::agent_base;
use crate::db::Db;
use crate::events::EventSink;
use crate::procs::{AgentSession, SessionStatus, SharedProcs};
use crate::summarize;

/// Silence this long after output means the agent stopped and waits for you.
pub const QUIET_BEFORE_ATTENTION_MS: i64 = 12_000;
/// Hard safety cap while an agent displays a working indicator (prevents silent hangs going unnoticed).
pub const STALE_BUSY_MS: i64 = 5 * 60 * 1000;
/// Explicit hook "working" override TTL in case a hook never sends a follow-up event.
const HOOK_WORKING_TTL_MS: i64 = 10 * 60 * 1000;
/// How often running agents are looked at.
pub const TICK: Duration = Duration::from_millis(1500);
/// Longest a notification waits for the agent's summary; after that the on-screen text is used.
const SUMMARY_WAIT: Duration = Duration::from_secs(10);
/// A marker must be seen on this many scans in a row, so a flash of text doesn't count.
const SCANS_TO_CONFIRM: u32 = 2;
/// Only inspect the bottom lines of the screen for prompts/busy cues (ignores scrolled-up history).
const PROMPT_LOOKBACK_LINES: usize = 14;
const BUSY_LOOKBACK_LINES: usize = 10;
/// Snooze length offered by the UI (30 minutes); the backend just stores the end time.
const ALERT_POLICY_KEY: &str = "alert_policy";

// ---- reasons and hook states -------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AttentionReason {
    Prompt,
    Permission,
    Finished,
    Quiet,
    Hook,
}

impl AttentionReason {
    pub fn as_str(self) -> &'static str {
        match self {
            AttentionReason::Prompt => "prompt",
            AttentionReason::Permission => "permission",
            AttentionReason::Finished => "finished",
            AttentionReason::Quiet => "quiet",
            AttentionReason::Hook => "hook",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HookState {
    NeedsInput,
    Working,
    Idle,
    Done,
}

impl HookState {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "needs-input" | "needs_input" | "input" | "prompt" | "permission" | "asking" => {
                Some(HookState::NeedsInput)
            }
            "working" | "busy" | "running" => Some(HookState::Working),
            "idle" | "clear" | "seen" => Some(HookState::Idle),
            "done" | "finished" | "complete" | "completed" | "stop" => Some(HookState::Done),
            _ => None,
        }
    }
}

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
    /// The screen itself says the agent waits for input / permission.
    pub asking: bool,
    /// The screen (or hook) indicates active work — suppresses the silence fallback.
    pub busy: bool,
    /// Silent past [`STALE_BUSY_MS`] even though a busy indicator stayed on screen.
    pub stale_busy: bool,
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
    let quiet_fires = input.quiet && (!input.busy || input.stale_busy);
    if !quiet_fires && !input.asking {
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

// ---- precompiled per-agent screen patterns -----------------------------------------------------

struct PatternSet {
    permission: Vec<Regex>,
    prompt: Vec<Regex>,
    working: Vec<Regex>,
}

fn compile(list: &[&str]) -> Vec<Regex> {
    list.iter()
        .map(|pat| Regex::new(pat).expect("valid attention regex"))
        .collect()
}

fn generic_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bpermission required\b",
            r"(?i)\ballow (once|always|for this session|execution)\b",
            r"(?i)\bapprove (this )?(command|patch|change|action|tool)\b",
            r"(?i)\bapprove\?",
            r"(?i)\bdangerous command\b",
            r"(?i)\bdo you want to (proceed|make this edit|create|run|allow|overwrite|delete)\b",
            r"(?i)\bwould you like to (run|make|apply|allow|proceed)\b",
        ]),
        prompt: compile(&[
            r"(?i)\buser input required\b",
            r"(?i)\bwaiting for (user |your )?(input|response|answer|confirmation|approval)\b",
            r"(?i)\bneeds your input\b",
            r"(?i)\benter to confirm\b",
            r"(?i)\bpress enter to continue\b",
            r"(?i)\besc to cancel\b",
            r"(?i)\[y/n\]|\(y/n\)",
            r"(?i)\btype .+ to (confirm|continue)\b",
        ]),
        working: compile(&[
            r"(?i)\besc to interrupt\b",
            r"(?i)\bctrl\+c to interrupt\b",
            r"(?i)\b(thinking|working|generating|streaming|compiling|building|installing|fetching|searching|analyzing)\s*(\.{2,3}|…)",
            r"(?i)\brunning tests\b",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn claude_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bdo you want to (proceed|make this edit|create|run|allow|overwrite|delete)\b",
            r"(?i)\byes,\s*(allow|and don't ask|don't ask again)\b",
            r"(?i)\ballow (once|for this session)\b",
            r"(?i)\bpermission required\b",
        ]),
        prompt: compile(&[
            r"(?i)\benter to confirm\b",
            r"(?i)\besc to cancel\b",
            r"(?i)\bpress enter to continue\b",
            r"(?i)\bwaiting for (your |user )?(input|response|answer)\b",
            r"(?i)\bneeds your input\b",
            r"(?i)\[y/n\]|\(y/n\)",
            r"^\s*[❯>]\s*1\.\s",
        ]),
        working: compile(&[
            r"(?i)\besc to interrupt\b",
            r"(?i)\b(thinking|working|generating|reading|searching|running|compact(ing)?)\s*(\.{2,3}|…)",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn vibe_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bapprove (once|always|this|command|tool)?\b",
            r"(?i)\ballow (once|always|for this session)\b",
            r"(?i)\bpermission required\b",
        ]),
        prompt: compile(&[
            r"(?i)\buser input required\b",
            r"(?i)\bwaiting for (your |user )?(input|response|approval)\b",
            r"(?i)\[y/n\]|\(y/n\)",
            r"(?i)\benter to confirm\b",
            r"^\s*[❯>]\s*1\.\s",
        ]),
        working: compile(&[
            r"(?i)\besc to interrupt\b",
            r"(?i)\b(thinking|working|generating|running)\s*(\.{2,3}|…)",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn codex_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bapprove (this )?(command|patch|change|action)\b",
            r"(?i)\bwould you like to (run|make|apply|allow)\b",
            r"(?i)\ballow (once|for (this )?session)\b",
        ]),
        prompt: compile(&[
            r"(?i)\bpress enter to confirm\b",
            r"(?i)\besc to cancel\b",
            r"(?i)\bwaiting for (user |your )?input\b",
            r"(?i)\[y/n\]|\(y/n\)",
        ]),
        working: compile(&[
            r"(?i)\besc to interrupt\b",
            r"(?i)\b(thinking|working|running|executing)\s*(\.{2,3}|…)",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn gemini_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bwaiting for (user )?confirmation\b",
            r"(?i)\ballow execution\b",
            r"(?i)\byes,\s*allow once\b",
            r"(?i)\bapply this change\?",
            r"(?i)\bdo you want to proceed\b",
        ]),
        prompt: compile(&[
            r"(?i)\besc to cancel\b",
            r"(?i)\[y/n\]|\(y/n\)",
            r"(?i)\bpress enter to continue\b",
        ]),
        working: compile(&[
            r"(?i)\besc to cancel\b.*\b(running|generating)\b",
            r"(?i)\b(thinking|working|generating|loading)\s*(\.{2,3}|…)",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn opencode_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bpermission required\b",
            r"(?i)\ballow (once|always)\b",
            r"(?i)\baccept\b.*\breject\b",
        ]),
        prompt: compile(&[
            r"(?i)\bwaiting for (user |your )?input\b",
            r"(?i)\bpress enter to confirm\b",
            r"(?i)\[y/n\]|\(y/n\)",
        ]),
        working: compile(&[
            r"(?i)\besc (to )?(interrupt|abort)\b",
            r"(?i)\b(thinking|working|generating)\s*(\.{2,3}|…)",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn hermes_patterns() -> &'static PatternSet {
    static PATTERNS: OnceLock<PatternSet> = OnceLock::new();
    PATTERNS.get_or_init(|| PatternSet {
        permission: compile(&[
            r"(?i)\bdangerous command\b",
            r"(?i)\bapprove\?",
            r"(?i)\ballow (once|always|for this session)\b",
            r"(?i)\bapproval (required|needed)\b",
        ]),
        prompt: compile(&[
            r"(?i)\bneeds your input\b",
            r"(?i)\bwaiting for (your |user )?(input|response|approval|answer)\b",
            r"(?i)\btype .+ to (confirm|continue)\b",
            r"(?i)\[y/n\]|\(y/n\)",
            r"^\s*[❯>]\s*1\.\s",
        ]),
        working: compile(&[
            r"(?i)\besc to interrupt\b",
            r"(?i)\bctrl\+c to interrupt\b",
            r"(?i)\b(thinking|working|calling|running|searching|analyzing)\s*(\.{2,3}|…)",
            r"[\u{2800}-\u{28FF}]",
        ]),
    })
}

fn patterns_for(cli: &str) -> &'static PatternSet {
    match agent_base(cli).as_str() {
        "claude" => claude_patterns(),
        "vibe" => vibe_patterns(),
        "codex" => codex_patterns(),
        "gemini" => gemini_patterns(),
        "opencode" => opencode_patterns(),
        "hermes" => hermes_patterns(),
        _ => generic_patterns(),
    }
}

/// Non-empty lines from the bottom `limit` rows of the screen (keeps scrolled-up output from false-triggering).
fn bottom_non_empty(screen_lines: &[String], limit: usize) -> Vec<&str> {
    let mut picked: Vec<&str> = screen_lines
        .iter()
        .rev()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .take(limit)
        .collect();
    picked.reverse();
    picked
}

pub fn has_input_prompt_markers(_cli: &str) -> bool {
    true
}

/// If the bottom of the screen shows an explicit permission or input prompt, return its reason.
pub fn prompt_reason(cli: &str, screen_lines: &[String]) -> Option<AttentionReason> {
    let patterns = patterns_for(cli);
    let tail = bottom_non_empty(screen_lines, PROMPT_LOOKBACK_LINES);
    if tail
        .iter()
        .any(|line| patterns.permission.iter().any(|re| re.is_match(line)))
    {
        return Some(AttentionReason::Permission);
    }
    if tail
        .iter()
        .any(|line| patterns.prompt.iter().any(|re| re.is_match(line)))
    {
        return Some(AttentionReason::Prompt);
    }
    None
}

/// The screen shows the agent's own "waiting for input" or permission marker.
pub fn shows_input_prompt(cli: &str, screen_lines: &[String]) -> bool {
    prompt_reason(cli, screen_lines).is_some()
}

/// The bottom of the screen shows active progress/spinner cues, so silence is likely a running tool.
pub fn shows_working(cli: &str, screen_lines: &[String]) -> bool {
    let patterns = patterns_for(cli);
    let tail = bottom_non_empty(screen_lines, BUSY_LOOKBACK_LINES);
    tail.iter()
        .any(|line| patterns.working.iter().any(|re| re.is_match(line)))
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

/// What one tick (or hook signal) raised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RaisedAlert {
    pub id: u64,
    pub reason: AttentionReason,
    pub message: Option<String>,
}

/// What one tick changed.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct TickOutcome {
    /// Sessions that need you from now on.
    pub raised: Vec<u64>,
    /// Detailed alert metadata (reason + optional hook summary message).
    pub alerts: Vec<RaisedAlert>,
    /// The set of flagged sessions changed (raised, cleared or a session ended).
    pub flags_changed: bool,
}

#[derive(Default)]
pub struct AttentionTracker {
    flagged: HashSet<u64>,
    reasons: HashMap<u64, AttentionReason>,
    /// Per session: the `last_output_at` we already flagged or that you already saw.
    handled_output_at: HashMap<u64, i64>,
    /// Sessions whose current on-screen prompt was already notified or seen.
    prompt_notified: HashSet<u64>,
    scans: HashMap<u64, ScanState>,
    asking: HashMap<u64, AttentionReason>,
    /// Sessions explicitly marked working by a lifecycle hook (value = expiry unix ms).
    hook_working_until: HashMap<u64, i64>,
}

impl AttentionTracker {
    pub fn flagged(&self) -> Vec<u64> {
        let mut ids: Vec<u64> = self.flagged.iter().copied().collect();
        ids.sort_unstable();
        ids
    }

    pub fn reason(&self, id: u64) -> Option<AttentionReason> {
        self.reasons.get(&id).copied()
    }

    pub fn dismiss(&mut self, id: u64, last_output_at: i64) -> bool {
        self.handled_output_at.insert(id, last_output_at);
        self.reasons.remove(&id);
        self.flagged.remove(&id)
    }

    /// Apply an explicit external lifecycle hook signal (`terp signal` / IPC `attention.signal`).
    pub fn signal(
        &mut self,
        id: u64,
        state: HookState,
        message: Option<String>,
        watched: Option<u64>,
        now_ms: i64,
        last_output_at: i64,
    ) -> TickOutcome {
        let mut outcome = TickOutcome::default();
        match state {
            HookState::Working => {
                self.hook_working_until
                    .insert(id, now_ms + HOOK_WORKING_TTL_MS);
                self.asking.remove(&id);
                self.prompt_notified.remove(&id);
                self.reasons.remove(&id);
                outcome.flags_changed |= self.flagged.remove(&id);
            }
            HookState::Idle => {
                self.hook_working_until.remove(&id);
                self.handled_output_at.insert(id, last_output_at);
                self.reasons.remove(&id);
                outcome.flags_changed |= self.flagged.remove(&id);
            }
            HookState::NeedsInput | HookState::Done => {
                self.hook_working_until.remove(&id);
                let reason = if state == HookState::Done {
                    AttentionReason::Finished
                } else {
                    AttentionReason::Hook
                };
                self.handled_output_at.insert(id, last_output_at);
                self.prompt_notified.insert(id);
                if watched == Some(id) {
                    self.reasons.remove(&id);
                    outcome.flags_changed |= self.flagged.remove(&id);
                } else {
                    self.reasons.insert(id, reason);
                    outcome.flags_changed |= self.flagged.insert(id);
                    outcome.raised.push(id);
                    outcome.alerts.push(RaisedAlert {
                        id,
                        reason,
                        message: message.filter(|m| !m.trim().is_empty()),
                    });
                }
            }
        }
        outcome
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
            let mut cached_screen: Option<Vec<String>> = None;
            let asking_reason = self.update_asking(session, &mut cached_screen, &mut read_screen);
            let asking = asking_reason.is_some();
            if !asking {
                self.prompt_notified.remove(&session.id);
            }
            let silent_ms = now_ms - session.last_output_at;
            let quiet = silent_ms > QUIET_BEFORE_ATTENTION_MS;
            let stale_busy = silent_ms > STALE_BUSY_MS;
            let hook_busy = self
                .hook_working_until
                .get(&session.id)
                .is_some_and(|until| *until > now_ms);
            if !hook_busy {
                self.hook_working_until.remove(&session.id);
            }
            // Only probe screen for busy cues when silence would otherwise trigger.
            let busy = hook_busy
                || (!asking && quiet && !stale_busy && {
                    let screen = cached_screen.get_or_insert_with(|| read_screen(session.id));
                    shows_working(&session.cli, screen)
                });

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
                quiet,
                asking,
                busy,
                stale_busy,
                already_handled,
            });
            let reason = asking_reason.unwrap_or(AttentionReason::Quiet);
            self.apply(action, session, asking, reason, flagged, &mut outcome);
        }
        outcome
    }

    fn apply(
        &mut self,
        action: Action,
        session: &SessionView,
        asking: bool,
        reason: AttentionReason,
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
            Action::Clear => {
                self.reasons.remove(&id);
                outcome.flags_changed |= self.flagged.remove(&id);
            }
            Action::MarkSeen if flagged => {
                self.reasons.remove(&id);
                outcome.flags_changed |= self.flagged.remove(&id);
            }
            Action::Raise => {
                self.reasons.insert(id, reason);
                outcome.flags_changed |= self.flagged.insert(id);
                outcome.raised.push(id);
                outcome.alerts.push(RaisedAlert {
                    id,
                    reason,
                    message: None,
                });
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
        self.reasons.retain(|id, _| live.contains(id));
        self.handled_output_at.retain(|id, _| live.contains(id));
        self.prompt_notified.retain(|id| live.contains(id));
        self.scans.retain(|id, _| live.contains(id));
        self.asking.retain(|id, _| live.contains(id));
        self.hook_working_until.retain(|id, _| live.contains(id));
    }

    /// Does the bottom of this session's screen show a prompt/permission marker?
    fn update_asking(
        &mut self,
        session: &SessionView,
        cached_screen: &mut Option<Vec<String>>,
        read_screen: &mut impl FnMut(u64) -> Vec<String>,
    ) -> Option<AttentionReason> {
        let previous = self.scans.entry(session.id).or_insert(ScanState {
            read_at: -1,
            hits: 0,
        });
        let changed = previous.read_at != session.last_output_at;
        let awaiting_confirmation = previous.hits > 0 && previous.hits < SCANS_TO_CONFIRM;
        if !changed && !awaiting_confirmation {
            return self.asking.get(&session.id).copied();
        }
        let screen = cached_screen.get_or_insert_with(|| read_screen(session.id));
        let detected = prompt_reason(&session.cli, screen);
        let hits = if detected.is_some() {
            previous.hits + 1
        } else {
            0
        };
        *previous = ScanState {
            read_at: session.last_output_at,
            hits,
        };
        if hits >= SCANS_TO_CONFIRM {
            let reason = detected.unwrap_or(AttentionReason::Prompt);
            self.asking.insert(session.id, reason);
            Some(reason)
        } else {
            self.asking.remove(&session.id);
            None
        }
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

fn project_display_name(cwd: &str) -> String {
    Path::new(cwd)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| cwd.to_string())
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

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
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
        self.lock().tracker.flagged()
    }

    /// Why a session is flagged, if it is (prompt / permission / finished / quiet / hook).
    pub fn reason(&self, id: u64) -> Option<AttentionReason> {
        self.lock().tracker.reason(id)
    }

    /// The user looks at `session` (a focused window on the Sessions tab), or at nothing.
    /// With no window (CLI only) nothing is watched.
    pub fn set_watched(&self, session: Option<u64>, window_focused: bool) {
        self.lock().watched = if window_focused { session } else { None };
    }

    pub fn dismiss(&self, id: u64) {
        let last_output_at = self
            .procs
            .list()
            .iter()
            .find(|s| s.id == id)
            .map_or(0, |s| s.last_output_at);
        let changed = self.lock().tracker.dismiss(id, last_output_at);
        if changed {
            self.emit_changed();
        }
    }

    /// Handle an explicit lifecycle hook signal sent via `terp signal` or IPC `attention.signal`.
    pub fn signal(
        self: &Arc<Self>,
        id: u64,
        state: HookState,
        message: Option<String>,
    ) -> Result<bool, String> {
        let session = self
            .procs
            .list()
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| format!("no session with id {id}"))?;
        let outcome = {
            let mut inner = self.lock();
            let watched = inner.watched;
            inner.tracker.signal(
                id,
                state,
                message,
                watched,
                now_ms(),
                session.last_output_at,
            )
        };
        if outcome.flags_changed {
            self.emit_changed();
        }
        for alert in outcome.alerts {
            self.raise(session.clone(), alert.reason, alert.message);
        }
        Ok(outcome.flags_changed)
    }

    pub fn policy(&self) -> AlertPolicy {
        self.lock().policy.clone()
    }

    pub fn set_policy(&self, do_not_disturb: bool, ai_summaries: bool) {
        let mut inner = self.lock();
        inner.policy.do_not_disturb = do_not_disturb;
        inner.policy.ai_summaries = ai_summaries;
        if let Ok(json) = serde_json::to_string(&inner.policy) {
            let _ = self.db.set_kv(ALERT_POLICY_KEY, &json);
        }
    }

    pub fn snooze(&self, session: u64, until_ms: i64) {
        self.lock().policy.snoozed_until.insert(session, until_ms);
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
            let mut inner = self.lock();
            let watched = inner.watched;
            inner.tracker.tick(now_ms(), watched, &views, |id| {
                self.procs.screen_lines(id).unwrap_or_default()
            })
        };
        if outcome.flags_changed {
            self.emit_changed();
        }
        for alert in outcome.alerts {
            if let Some(session) = sessions.iter().find(|s| s.id == alert.id) {
                self.raise(session.clone(), alert.reason, alert.message);
            }
        }
    }

    fn running_agents(&self) -> Vec<AgentSession> {
        self.procs
            .list()
            .into_iter()
            .filter(|s| s.status == SessionStatus::Running && s.is_agent)
            .collect()
    }

    /// Write the question's summary (hook message, agent's own summary, else on-screen text), then announce it.
    fn raise(
        self: &Arc<Self>,
        session: AgentSession,
        reason: AttentionReason,
        hook_message: Option<String>,
    ) {
        let service = self.clone();
        std::thread::spawn(move || {
            let screen = service.procs.screen_lines(session.id).unwrap_or_default();
            let mut summary = match hook_message {
                Some(msg) => msg.lines().map(str::to_string).collect(),
                None => {
                    let mut lines = quick_question(&screen);
                    if service.policy().ai_summaries {
                        let agent = summary_agent_for(&session);
                        if let Some(written) = write_summary(&agent, &screen) {
                            lines = written.lines().map(str::to_string).collect();
                        }
                    }
                    lines
                }
            };
            if summary.is_empty() {
                summary.push(match reason {
                    AttentionReason::Permission => "Approval required".to_string(),
                    AttentionReason::Finished => "Task finished".to_string(),
                    _ => "Waiting for your input".to_string(),
                });
            }
            let loud = service.policy().may_interrupt(session.id, now_ms());
            let project = project_display_name(&session.cwd);
            let body = match reason {
                AttentionReason::Permission => format!("{project} — approval required"),
                AttentionReason::Finished => format!("{project} — finished"),
                _ => format!("{project} — waiting for your input"),
            };
            service.sink.emit(
                "attention://raised",
                serde_json::json!({
                    "session_id": session.id,
                    "cwd": session.cwd,
                    "cli": session.cli,
                    "reason": reason.as_str(),
                    "title": format!("{} in {} needs attention", session.cli, project),
                    "body": body,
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
        if session.is_agent {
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
        busy: false,
        stale_busy: false,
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
    fn quiet_suppressed_while_busy_unless_stale_or_asking() {
        assert_eq!(
            decide(AttentionInput {
                quiet: true,
                busy: true,
                ..BASE
            }),
            Action::None
        );
        assert_eq!(
            decide(AttentionInput {
                quiet: true,
                busy: true,
                stale_busy: true,
                ..BASE
            }),
            Action::Raise
        );
        assert_eq!(
            decide(AttentionInput {
                quiet: true,
                busy: true,
                asking: true,
                ..BASE
            }),
            Action::Raise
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
    fn markers_match_all_major_agents() {
        assert_eq!(
            prompt_reason("vibe", &["│ User input required │".into()]),
            Some(AttentionReason::Prompt)
        );
        assert_eq!(
            prompt_reason("claude", &["Do you want to proceed?".into()]),
            Some(AttentionReason::Permission)
        );
        assert_eq!(
            prompt_reason("codex", &["Approve this command?".into()]),
            Some(AttentionReason::Permission)
        );
        assert_eq!(
            prompt_reason("gemini", &["Waiting for user confirmation".into()]),
            Some(AttentionReason::Permission)
        );
        assert_eq!(
            prompt_reason("opencode", &["Permission required".into()]),
            Some(AttentionReason::Permission)
        );
        assert_eq!(
            prompt_reason("hermes", &["Approve? [y/n]".into()]),
            Some(AttentionReason::Permission)
        );
        assert_eq!(
            prompt_reason("custom-agent", &["Press enter to continue".into()]),
            Some(AttentionReason::Prompt)
        );
    }

    #[test]
    fn scrolled_up_prompt_is_ignored() {
        let mut screen = vec!["Do you want to proceed?".to_string()];
        for i in 0..20 {
            screen.push(format!("log line {i}"));
        }
        assert_eq!(prompt_reason("claude", &screen), None);
    }

    #[test]
    fn working_indicator_suppresses_quiet_alert_until_stale() {
        let mut tracker = AttentionTracker::default();
        let sessions = [view(1, "claude", 0)];
        let screen = vec!["Thinking… (esc to interrupt)".to_string()];
        let silent = QUIET_BEFORE_ATTENTION_MS + 1;
        let suppressed = tracker.tick(silent, None, &sessions, |_| screen.clone());
        assert!(suppressed.raised.is_empty());
        assert!(tracker.flagged().is_empty());

        let stale = tracker.tick(STALE_BUSY_MS + 1, None, &sessions, |_| screen.clone());
        assert_eq!(stale.raised, vec![1]);
    }

    #[test]
    fn hook_signal_raises_and_clears_immediately() {
        let mut tracker = AttentionTracker::default();
        let raised = tracker.signal(
            42,
            HookState::NeedsInput,
            Some("Allow running cargo test?".into()),
            None,
            1_000,
            500,
        );
        assert_eq!(raised.raised, vec![42]);
        assert_eq!(raised.alerts[0].reason, AttentionReason::Hook);
        assert_eq!(
            raised.alerts[0].message.as_deref(),
            Some("Allow running cargo test?")
        );
        assert_eq!(tracker.flagged(), vec![42]);

        let working = tracker.signal(42, HookState::Working, None, None, 2_000, 500);
        assert!(working.flags_changed);
        assert!(tracker.flagged().is_empty());

        let sessions = [view(42, "claude", 500)];
        let quiet = tracker.tick(
            QUIET_BEFORE_ATTENTION_MS + 5_000,
            None,
            &sessions,
            |_| vec![],
        );
        assert!(quiet.raised.is_empty());

        let done = tracker.signal(
            42,
            HookState::Done,
            Some("All green".into()),
            None,
            3_000,
            500,
        );
        assert_eq!(done.raised, vec![42]);
        assert_eq!(done.alerts[0].reason, AttentionReason::Finished);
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
