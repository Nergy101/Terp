//! Multi-agent workflows: named sequences of agent steps in a shared worktree,
//! and races (the same prompt through several agents in twin worktrees).
//! Spec: `docs/workflows-spec.md`.
//!
//! The engine is a watcher thread (like `attention::Attention`): every tick it
//! looks at each live run's current step session and decides — via the pure
//! [`decide_step`] — whether the step looks done, needs the user, or timed out.
//! Side effects (spawning the next step, running verify commands, persisting,
//! emitting `workflow://changed`) happen in the engine around `decide_step`.
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{
    begin_work,
    config::{self, Advance, WorkflowDef, WorkflowKind, WorkflowStepDef},
    db::Db,
    events::EventSink,
    git,
    procs::SessionStatus,
    sessions,
    summarize::{self, Kind as SummaryKind},
    worktrees, Core,
};

const TICK: Duration = Duration::from_millis(1500);
const DEFAULT_TIMEOUT_MINS: u64 = 60;
const DEFAULT_IDLE_MS: i64 = 30_000;
const VERIFY_TIMEOUT: Duration = Duration::from_secs(600);
const SCREEN_TAIL_LINES: usize = 60;

/// Template variables available in step prompts. Unknown variables are a
/// validation error, never silently empty.
pub const TEMPLATE_VARS: &[&str] = &[
    "goal",
    "ticket",
    "branch",
    "worktree",
    "context",
    "agent",
    "role",
    "prev_diffstat",
    "prev_commits",
    "prev_screen",
    "prev_screens",
    "prev_summary",
    "verify_output",
];

fn now_s() -> i64 {
    chrono::Utc::now().timestamp()
}
fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ---- run/step records (persisted in workflow_runs / workflow_steps) --------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkflowRun {
    pub id: String,
    pub workflow: String,
    pub kind: String,
    pub state: String,
    pub project_path: String,
    pub root_key: Option<String>,
    pub branch: String,
    pub worktree_path: String,
    pub base_branch: Option<String>,
    pub base_head: Option<String>,
    pub winner_lane: Option<String>,
    pub goal: String,
    pub ticket: Option<String>,
    /// Handoff context gathered at start (ticket bundle / repo summary). DB-only.
    #[serde(skip)]
    pub context: String,
    /// Resolved `WorkflowDef` JSON captured at start. DB-only.
    #[serde(skip)]
    pub config_snapshot: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub steps: Vec<WorkflowStepRun>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkflowStepRun {
    pub run_id: String,
    pub idx: usize,
    pub group_idx: usize,
    pub def_idx: usize,
    pub role: Option<String>,
    pub agent: String,
    pub lane: Option<String>,
    pub session_id: Option<u64>,
    pub conversation_id: Option<String>,
    pub branch: Option<String>,
    pub worktree_path: String,
    pub baseline_head: Option<String>,
    pub state: String,
    pub detail: Option<String>,
    pub verify_output: Option<String>,
    pub verify_ok: Option<bool>,
    pub retried: bool,
    pub summary: Option<String>,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
}

impl Default for WorkflowStepRun {
    fn default() -> Self {
        Self {
            run_id: String::new(),
            idx: 0,
            group_idx: 0,
            def_idx: 0,
            role: None,
            agent: String::new(),
            lane: None,
            session_id: None,
            conversation_id: None,
            branch: None,
            worktree_path: String::new(),
            baseline_head: None,
            state: "pending".to_string(),
            detail: None,
            verify_output: None,
            verify_ok: None,
            retried: false,
            summary: None,
            started_at: None,
            ended_at: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkflowStepSummary {
    pub role: String,
    pub agent: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkflowSummary {
    pub name: String,
    pub description: Option<String>,
    pub kind: String,
    pub advance: String,
    pub roots: Vec<String>,
    pub agents: Vec<String>,
    pub steps: Vec<WorkflowStepSummary>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StartRequest {
    pub workflow: String,
    pub project_path: String,
    #[serde(default)]
    pub goal: Option<String>,
    #[serde(default)]
    pub ticket: Option<String>,
    #[serde(default)]
    pub root_key: Option<String>,
}

// ---- the pure transition decision ------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StepInput {
    /// Explicit hook said done, or the process exited.
    pub strong_ready: bool,
    /// Silent long enough, not busy, not asking.
    pub idle_ready: bool,
    /// The attention tracker has this session flagged needs-you. Always wins.
    pub flagged: bool,
    pub elapsed_ms: i64,
    /// 0 = no timeout.
    pub timeout_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepAction {
    KeepWaiting,
    ReadyStrong,
    ReadyIdle,
    PauseTimeout,
}

pub fn decide_step(input: StepInput) -> StepAction {
    if input.timeout_ms > 0 && input.elapsed_ms > input.timeout_ms {
        return StepAction::PauseTimeout;
    }
    if input.flagged {
        return StepAction::KeepWaiting;
    }
    if input.strong_ready {
        return StepAction::ReadyStrong;
    }
    if input.idle_ready {
        return StepAction::ReadyIdle;
    }
    StepAction::KeepWaiting
}

// ---- templates --------------------------------------------------------------------------------

/// `{ident}` variables a template references (`{{`/`}}` are literal braces).
pub fn template_vars_in(tpl: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = tpl.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '{' {
            if chars.peek() == Some(&'{') {
                chars.next();
                continue;
            }
            let mut name = String::new();
            for c in chars.by_ref() {
                if c == '}' {
                    break;
                }
                name.push(c);
            }
            out.push(name.trim().to_string());
        } else if c == '}' && chars.peek() == Some(&'}') {
            chars.next();
        }
    }
    out
}

pub fn render_template(tpl: &str, vars: &HashMap<String, String>) -> Result<String, String> {
    let mut out = String::with_capacity(tpl.len());
    let mut chars = tpl.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' => {
                if chars.peek() == Some(&'{') {
                    chars.next();
                    out.push('{');
                    continue;
                }
                let mut name = String::new();
                let mut closed = false;
                for c in chars.by_ref() {
                    if c == '}' {
                        closed = true;
                        break;
                    }
                    name.push(c);
                }
                if !closed {
                    return Err("unterminated `{` in prompt template".to_string());
                }
                let name = name.trim();
                match vars.get(name) {
                    Some(v) => out.push_str(v),
                    None => {
                        return Err(format!(
                            "unknown template variable {{{name}}} (known: {})",
                            TEMPLATE_VARS.join(", ")
                        ))
                    }
                }
            }
            '}' => {
                if chars.peek() == Some(&'}') {
                    chars.next();
                }
                out.push('}');
            }
            _ => out.push(c),
        }
    }
    Ok(out)
}

/// Built-in prompt skeletons keyed by step role (used when `prompt` is omitted).
pub fn role_prompt(role: &str) -> Option<String> {
    Some(
        match role.trim().to_ascii_lowercase().as_str() {
            "implement" | "build" | "code" => {
                "Implement the following:\n\n{goal}\n\n{context}\n".to_string()
            }
            "review" | "reviewer" => {
                "Review the changes on branch {branch} against the goal: {goal}\n\n\
                 Commits since the previous step:\n{prev_commits}\n\nDiffstat:\n{prev_diffstat}\n\n\
                 Report blocking issues first, then nits (file:line where you can). Do not edit files."
                    .to_string()
            }
            "apply-review" | "fix" | "address-review" => {
                "Address the review/feedback from the previous session. Its final screen:\n\n\
                 {prev_screen}\n\nOriginal goal: {goal}\n\nMake the fixes, then summarize what you changed."
                    .to_string()
            }
            "test-fix" | "verify-fixes" => {
                "Run the test suite for this change and fix any failures it shows.\n\nGoal: {goal}\n\n{context}"
                    .to_string()
            }
            "plan" | "planning" => {
                "Plan the implementation for:\n\n{goal}\n\n{context}\n\n\
                 Do NOT edit files. Produce a concrete, ordered plan: affected files, approach, risks, open questions."
                    .to_string()
            }
            _ => return None,
        },
    )
}

// ---- validation --------------------------------------------------------------------------------

fn check_agent(cfg: &config::TerpConfig, agent: &str) -> Result<String, String> {
    if agent == "shell" {
        return Err("workflows run agents, not shells".to_string());
    }
    sessions::allowed_agent(cfg, agent)
}

fn validate_template(tpl: &str, what: &str) -> Result<(), String> {
    for var in template_vars_in(tpl) {
        if !TEMPLATE_VARS.contains(&var.as_str()) {
            return Err(format!(
                "{what}: unknown template variable {{{var}}} (known: {})",
                TEMPLATE_VARS.join(", ")
            ));
        }
    }
    Ok(())
}

pub fn validate_workflow(cfg: &config::TerpConfig, def: &WorkflowDef) -> Result<(), String> {
    if def.name.trim().is_empty() {
        return Err("workflow has an empty name".to_string());
    }
    match def.kind {
        WorkflowKind::Sequence => {
            if def.steps.is_empty() {
                return Err(format!("workflow {:?} has no steps", def.name));
            }
            if !def.agents.is_empty() {
                return Err(format!(
                    "workflow {:?} is a sequence but sets race `agents`",
                    def.name
                ));
            }
            for (i, step) in def.steps.iter().enumerate() {
                let what = format!("workflow {:?} step {}", def.name, i + 1);
                for a in &step.fan_out_agents {
                    check_agent(cfg, a).map_err(|e| format!("{what}: {e}"))?;
                }
                if let Some(agent) = &step.agent {
                    if !agent.trim().is_empty() {
                        check_agent(cfg, agent).map_err(|e| format!("{what}: {e}"))?;
                    }
                }
                let has_prompt = step.prompt.as_deref().is_some_and(|p| !p.trim().is_empty());
                if !has_prompt && role_prompt(&step.role).is_none() {
                    return Err(format!(
                        "{what}: no prompt and unknown role {:?} (built-ins: implement, review, apply-review, test-fix, plan)",
                        step.role
                    ));
                }
                if let Some(tpl) = &step.prompt {
                    validate_template(tpl, &what)?;
                }
                if let Some(session) = &step.session {
                    if !matches!(session.as_str(), "fresh" | "continue") {
                        return Err(format!("{what}: session must be \"fresh\" or \"continue\""));
                    }
                }
                if let Some(on_fail) = &step.on_fail {
                    if on_fail != "retry-once" {
                        return Err(format!("{what}: on_fail must be \"retry-once\""));
                    }
                    if step.verify.is_none() {
                        return Err(format!(
                            "{what}: on_fail needs a `verify` command to retry on"
                        ));
                    }
                }
                if let Some(args) = &step.args {
                    config::split_args(args).map_err(|e| format!("{what}: args: {e}"))?;
                }
            }
        }
        WorkflowKind::Race => {
            if !def.steps.is_empty() {
                return Err(format!(
                    "workflow {:?} is a race but sets sequence `steps`",
                    def.name
                ));
            }
            if def.agents.len() < 2 {
                return Err(format!(
                    "workflow {:?} is a race but has fewer than 2 agents",
                    def.name
                ));
            }
            for a in &def.agents {
                check_agent(cfg, a).map_err(|e| format!("workflow {:?}: {e}", def.name))?;
            }
            match &def.prompt {
                Some(tpl) if !tpl.trim().is_empty() => validate_template(tpl, "race prompt")?,
                _ => {
                    return Err(format!(
                        "workflow {:?} is a race without a prompt",
                        def.name
                    ))
                }
            }
        }
    }
    Ok(())
}

pub fn validate_workflows(cfg: &config::TerpConfig) -> Result<(), String> {
    let mut seen: HashSet<&str> = HashSet::new();
    for def in &cfg.workflows {
        if !seen.insert(def.name.as_str()) {
            return Err(format!("duplicate workflow name {:?}", def.name));
        }
        validate_workflow(cfg, def)?;
    }
    Ok(())
}

/// Workflow definitions for display, each annotated with its validation error
/// (if any) so one bad definition doesn't hide the rest. Filtered by root when
/// `root_key` is given and the workflow only surfaces under specific roots.
pub fn list_workflows(cfg: &config::TerpConfig, root_key: Option<&str>) -> Vec<WorkflowSummary> {
    let mut seen: HashSet<&str> = HashSet::new();
    cfg.workflows
        .iter()
        .filter_map(|def| {
            if !def.roots.is_empty() {
                match root_key {
                    Some(k) if def.roots.iter().any(|r| r == k) => {}
                    Some(_) => return None,
                    None => {}
                }
            }
            let mut error = validate_workflow(cfg, def).err();
            if error.is_none() && !seen.insert(def.name.as_str()) {
                error = Some(format!("duplicate workflow name {:?}", def.name));
            } else {
                seen.insert(def.name.as_str());
            }
            let folder_agent = root_key
                .and_then(|k| cfg.roots.get(k))
                .and_then(|r| r.agent.clone());
            let resolve = |step: &WorkflowStepDef| -> String {
                step.agent
                    .clone()
                    .filter(|a| !a.trim().is_empty())
                    .or_else(|| folder_agent.clone())
                    .unwrap_or_else(|| "claude".to_string())
            };
            let steps = match def.kind {
                WorkflowKind::Sequence => {
                    let mut out = Vec::new();
                    for s in &def.steps {
                        if !s.fan_out_agents.is_empty() {
                            for a in &s.fan_out_agents {
                                out.push(WorkflowStepSummary {
                                    role: s.role.clone(),
                                    agent: a.clone(),
                                });
                            }
                        } else {
                            out.push(WorkflowStepSummary {
                                role: s.role.clone(),
                                agent: resolve(s),
                            });
                        }
                    }
                    out
                }
                WorkflowKind::Race => def
                    .agents
                    .iter()
                    .map(|a| WorkflowStepSummary {
                        role: "race".to_string(),
                        agent: a.clone(),
                    })
                    .collect(),
            };
            Some(WorkflowSummary {
                name: def.name.clone(),
                description: def.description.clone(),
                kind: match def.kind {
                    WorkflowKind::Sequence => "sequence".to_string(),
                    WorkflowKind::Race => "race".to_string(),
                },
                advance: match def.advance {
                    Advance::Gate => "gate".to_string(),
                    Advance::Auto => "auto".to_string(),
                },
                roots: def.roots.clone(),
                agents: def.agents.clone(),
                steps,
                error,
            })
        })
        .collect()
}

// ---- engine ------------------------------------------------------------------------------------

type VerifySlot = Arc<Mutex<Option<(bool, String)>>>;

#[derive(Default)]
struct Inner {
    runs: HashMap<String, WorkflowRun>,
    verifying: HashMap<(String, usize), VerifySlot>,
    summarizing: HashSet<(String, usize)>,
    restored_checked: bool,
}

pub struct Workflows {
    inner: Mutex<Inner>,
    db: Arc<Db>,
    sink: Arc<dyn EventSink>,
}

impl Workflows {
    pub fn new(db: Arc<Db>, sink: Arc<dyn EventSink>) -> Arc<Self> {
        let mut runs = HashMap::new();
        if let Ok(active) = db.active_workflow_runs() {
            for run in active {
                runs.insert(run.id.clone(), run);
            }
        }
        Arc::new(Self {
            inner: Mutex::new(Inner {
                runs,
                ..Inner::default()
            }),
            db,
            sink,
        })
    }

    /// Start the watcher thread (call once, with the fully-built `Core`).
    pub fn start(core: Arc<Core>) {
        let service = core.workflows.clone();
        std::thread::spawn(move || loop {
            service.tick(&core);
            std::thread::sleep(TICK);
        });
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn persist(&self, run: &WorkflowRun) {
        let _ = self.db.insert_workflow_run(run);
        for step in &run.steps {
            let _ = self.db.insert_workflow_step(step);
        }
        self.sink.emit(
            "workflow://changed",
            json!({ "run_id": run.id, "state": run.state }),
        );
    }

    fn mutate(&self, id: &str, f: impl FnOnce(&mut WorkflowRun)) -> Option<WorkflowRun> {
        let mut inner = self.lock();
        let run = inner.runs.get_mut(id)?;
        f(run);
        run.updated_at = now_s();
        let cloned = run.clone();
        drop(inner);
        self.persist(&cloned);
        Some(cloned)
    }

    pub fn get_run(&self, id_or_prefix: &str) -> Option<WorkflowRun> {
        let inner = self.lock();
        if let Some(run) = inner.runs.get(id_or_prefix) {
            return Some(run.clone());
        }
        // Unique-prefix match (what `terp workflow … <id>` accepts), then the DB.
        let matches: Vec<&WorkflowRun> = inner
            .runs
            .values()
            .filter(|r| r.id.starts_with(id_or_prefix))
            .collect();
        if matches.len() == 1 {
            return Some(matches[0].clone());
        }
        drop(inner);
        if let Ok(Some(run)) = self.db.workflow_run(id_or_prefix) {
            let mut locked = self.lock();
            locked.runs.insert(run.id.clone(), run.clone());
            return Some(run);
        }
        // Prefix against the DB, newest first.
        self.db
            .workflow_runs(None)
            .ok()?
            .into_iter()
            .find(|r| r.id.starts_with(id_or_prefix))
    }

    pub fn list_runs(&self, project_path: Option<&str>) -> Vec<WorkflowRun> {
        let mut by_id: HashMap<String, WorkflowRun> = HashMap::new();
        if let Ok(rows) = self.db.workflow_runs(project_path) {
            for run in rows {
                by_id.insert(run.id.clone(), run);
            }
        }
        {
            let inner = self.lock();
            for run in inner.runs.values() {
                if project_path.is_none_or(|p| run.project_path == p) {
                    by_id.insert(run.id.clone(), run.clone());
                }
            }
        }
        let mut out: Vec<WorkflowRun> = by_id.into_values().collect();
        out.sort_by_key(|r| std::cmp::Reverse(r.created_at));
        out
    }

    fn def_of(run: &WorkflowRun) -> WorkflowDef {
        serde_json::from_str(&run.config_snapshot).unwrap_or_default()
    }

    // -- starting a run ---------------------------------------------------------------------------

    pub fn start_run(&self, core: &Core, req: StartRequest) -> Result<WorkflowRun, String> {
        let cfg = config::load_config().map_err(|e| e.to_string())?;
        let matches: Vec<&WorkflowDef> = cfg
            .workflows
            .iter()
            .filter(|d| d.name == req.workflow)
            .collect();
        if matches.is_empty() {
            return Err(format!("no workflow named {:?}", req.workflow));
        }
        if matches.len() > 1 {
            return Err(format!("duplicate workflow name {:?}", req.workflow));
        }
        let def = matches[0].clone();
        validate_workflow(&cfg, &def)?;

        let root_key = req
            .root_key
            .filter(|k| cfg.roots.contains_key(k))
            .or_else(|| crate::common::root_key_for(&req.project_path));
        if !def.roots.is_empty() {
            match &root_key {
                Some(k) if def.roots.iter().any(|r| r == k) => {}
                _ => {
                    return Err(format!(
                        "workflow {:?} is only offered under roots: {}",
                        def.name,
                        def.roots.join(", ")
                    ))
                }
            }
        }
        let project = sessions::allowed_dir(core, &cfg, &req.project_path)?;
        let project_str = project.to_string_lossy().into_owned();
        let goal_raw = req.goal.clone().unwrap_or_default();
        let base_branch = git::current_branch(&project);
        let base_head = git::head_sha(&project);

        let (_branch, worktree_path, run_branch, context, goal, steps) = match def.kind {
            WorkflowKind::Sequence => {
                let (branch, wt, context, goal) = if let Some(ticket) =
                    req.ticket.as_deref().filter(|t| !t.trim().is_empty())
                {
                    let res = begin_work::run(&project_str, ticket).map_err(|e| e.to_string())?;
                    let goal = if !goal_raw.trim().is_empty() {
                        goal_raw.clone()
                    } else {
                        res.ticket_title
                            .clone()
                            .unwrap_or_else(|| format!("ticket {ticket}"))
                    };
                    (
                        res.branch.clone(),
                        PathBuf::from(&res.worktree_path),
                        context_from_bundle(&res.context_bundle),
                        goal,
                    )
                } else {
                    if goal_raw.trim().is_empty() {
                        return Err("a goal is required (or a ticket number)".to_string());
                    }
                    let mut branch = begin_work::branch_name("wf", &goal_raw);
                    branch = branch
                        .chars()
                        .take(80)
                        .collect::<String>()
                        .trim_end_matches('-')
                        .to_string();
                    let (wt, _) = worktrees::ensure(&project, &branch)?;
                    let context = simple_context(&wt);
                    (branch.clone(), wt, context, goal_raw.clone())
                };
                let folder_agent = root_key
                    .as_deref()
                    .and_then(|k| cfg.roots.get(k))
                    .and_then(|r| r.agent.clone());
                let mut steps: Vec<WorkflowStepRun> = Vec::new();
                for (gi, step_def) in def.steps.iter().enumerate() {
                    let agents: Vec<String> = if !step_def.fan_out_agents.is_empty() {
                        step_def.fan_out_agents.clone()
                    } else {
                        vec![step_def
                            .agent
                            .clone()
                            .filter(|a| !a.trim().is_empty())
                            .or_else(|| folder_agent.clone())
                            .unwrap_or_else(|| "claude".to_string())]
                    };
                    for agent in agents {
                        steps.push(WorkflowStepRun {
                            idx: steps.len(),
                            group_idx: gi,
                            def_idx: gi,
                            role: Some(step_def.role.clone()).filter(|r| !r.is_empty()),
                            agent,
                            branch: Some(branch.clone()),
                            worktree_path: wt.to_string_lossy().into_owned(),
                            ..WorkflowStepRun::default()
                        });
                    }
                }
                (branch.clone(), wt, branch, context, goal, steps)
            }
            WorkflowKind::Race => {
                if goal_raw.trim().is_empty() && req.ticket.is_none() {
                    return Err("a goal is required for a race".to_string());
                }
                let goal = if goal_raw.trim().is_empty() {
                    format!("ticket {}", req.ticket.as_deref().unwrap_or_default())
                } else {
                    goal_raw.clone()
                };
                let base = match req.ticket.as_deref().filter(|t| !t.trim().is_empty()) {
                    Some(ticket) => begin_work::branch_name(ticket, &goal),
                    None => begin_work::branch_name("wf", &goal),
                };
                let mut steps = Vec::new();
                let mut first_wt: Option<PathBuf> = None;
                for agent in &def.agents {
                    let (wt, lane_branch) =
                        worktrees::create_unique(&project, &format!("{base}-{agent}"))?;
                    if first_wt.is_none() {
                        first_wt = Some(wt.clone());
                    }
                    steps.push(WorkflowStepRun {
                        idx: steps.len(),
                        group_idx: 0,
                        def_idx: 0,
                        role: Some("race".to_string()),
                        agent: agent.clone(),
                        lane: Some(agent.clone()),
                        branch: Some(lane_branch),
                        worktree_path: wt.to_string_lossy().into_owned(),
                        ..WorkflowStepRun::default()
                    });
                }
                (
                    base.clone(),
                    first_wt.unwrap_or_else(|| project.clone()),
                    base,
                    String::new(),
                    goal,
                    steps,
                )
            }
        };

        let run_id = uuid::Uuid::new_v4().to_string();
        let mut steps = steps;
        for s in &mut steps {
            s.run_id = run_id.clone();
        }
        let mut run = WorkflowRun {
            id: run_id.clone(),
            workflow: def.name.clone(),
            kind: match def.kind {
                WorkflowKind::Sequence => "sequence".to_string(),
                WorkflowKind::Race => "race".to_string(),
            },
            state: "running".to_string(),
            project_path: project_str,
            root_key: root_key.clone(),
            branch: run_branch,
            worktree_path: worktree_path.to_string_lossy().into_owned(),
            base_branch,
            base_head,
            winner_lane: None,
            goal,
            ticket: req.ticket,
            context,
            config_snapshot: serde_json::to_string(&def).unwrap_or_default(),
            created_at: now_s(),
            updated_at: now_s(),
            steps,
        };
        {
            let mut inner = self.lock();
            inner.runs.insert(run_id.clone(), run.clone());
        }
        self.persist(&run);
        match self.spawn_group(core, &run_id, 0) {
            Ok(()) => {}
            Err(e) => {
                if let Some(r) = self.mutate(&run_id, |r| {
                    r.state = "failed".to_string();
                    r.steps.iter_mut().for_each(|s| {
                        if s.state == "pending" {
                            s.state = "failed".to_string();
                            s.detail = Some(e.clone());
                        }
                    });
                }) {
                    run = r;
                }
            }
        }
        Ok(self.get_run(&run_id).unwrap_or(run))
    }

    // -- spawning steps ----------------------------------------------------------------------------

    fn spawn_group(&self, core: &Core, run_id: &str, group_idx: usize) -> Result<(), String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        let def = Self::def_of(&run);
        let cfg = config::load_config().map_err(|e| e.to_string())?;
        let prev_steps: Vec<WorkflowStepRun> = if group_idx == 0 {
            Vec::new()
        } else {
            run.steps
                .iter()
                .filter(|s| s.group_idx == group_idx - 1)
                .cloned()
                .collect()
        };
        let folder_root = config::effective_root(&cfg, run.root_key.as_deref(), &run.project_path);
        let folder_agent = folder_root.as_ref().and_then(|r| r.agent.clone());

        let targets: Vec<usize> = run
            .steps
            .iter()
            .filter(|s| s.group_idx == group_idx && s.state == "pending")
            .map(|s| s.idx)
            .collect();
        for idx in targets {
            let step = run.steps.iter().find(|s| s.idx == idx).unwrap().clone();
            let step_def: Option<WorkflowStepDef> = match def.kind {
                WorkflowKind::Sequence => def.steps.get(step.def_idx).cloned(),
                WorkflowKind::Race => None,
            };
            let role = step.role.clone().unwrap_or_default();
            let context = if step.worktree_path == run.worktree_path && !run.context.is_empty() {
                run.context.clone()
            } else {
                simple_context(Path::new(&step.worktree_path))
            };
            let vars = self.handoff_vars(core, &run, &prev_steps, &step, &context);
            let template = match (&def.kind, &step_def) {
                (WorkflowKind::Race, _) => def.prompt.clone().unwrap_or_default(),
                (_, Some(sd)) => sd
                    .prompt
                    .clone()
                    .filter(|p| !p.trim().is_empty())
                    .or_else(|| role_prompt(&role))
                    .ok_or_else(|| format!("step {} has no prompt", idx + 1))?,
                _ => return Err(format!("step {} has no definition", idx + 1)),
            };
            let prompt = render_template(&template, &vars)?;
            let baseline = git::head_sha(Path::new(&step.worktree_path));

            // Same-session continuation: write the prompt into the previous
            // step's still-running session instead of spawning a fresh one.
            let continue_into: Option<u64> = match &step_def {
                Some(sd) if sd.session.as_deref() == Some("continue") && prev_steps.len() == 1 => {
                    let prev = &prev_steps[0];
                    prev.session_id.filter(|id| {
                        config::agent_base(&prev.agent) == config::agent_base(&step.agent)
                            && core
                                .procs
                                .list()
                                .iter()
                                .any(|s| s.id == *id && s.status == SessionStatus::Running)
                    })
                }
                _ => None,
            };

            let (session_id, conversation_id) = if let Some(prev_id) = continue_into {
                let prev_conv = prev_steps[0].conversation_id.clone();
                core.procs
                    .write(prev_id, &prompt)
                    .map_err(|e| e.to_string())?;
                core.procs.write(prev_id, "\r").map_err(|e| e.to_string())?;
                (Some(prev_id), prev_conv)
            } else {
                let mode = step_def.as_ref().and_then(|sd| sd.mode.clone());
                let extra: Vec<String> = step_def
                    .as_ref()
                    .and_then(|sd| sd.args.as_deref())
                    .map(|raw| config::split_args(raw).unwrap_or_default())
                    .unwrap_or_default();
                let folder_args = if folder_agent.as_deref() == Some(step.agent.as_str()) {
                    folder_root.as_ref().and_then(|r| r.args.as_deref())
                } else {
                    None
                };
                let args = sessions::build_step_args(
                    &cfg,
                    &step.agent,
                    folder_args,
                    &extra,
                    mode.as_deref(),
                    &prompt,
                )?;
                let goal = format!(
                    "{} · {}: {}",
                    def.name,
                    if role.is_empty() { "step" } else { &role },
                    crate::common::summarize_goal(&run.goal)
                );
                let id = sessions::spawn_pinned(
                    core,
                    &cfg,
                    &step.agent,
                    &step.worktree_path,
                    &args,
                    Some(goal),
                )?;
                let conv = core
                    .procs
                    .list()
                    .into_iter()
                    .find(|s| s.id == id)
                    .and_then(|s| s.conversation_id);
                (Some(id), conv)
            };

            let started = now_s();
            self.mutate(run_id, |r| {
                if let Some(s) = r.steps.iter_mut().find(|s| s.idx == idx) {
                    s.session_id = session_id;
                    s.conversation_id = conversation_id;
                    s.baseline_head = baseline;
                    s.started_at = Some(started);
                    s.ended_at = None;
                    s.detail = None;
                    s.state = "running".to_string();
                }
            });
        }
        Ok(())
    }

    fn handoff_vars(
        &self,
        core: &Core,
        run: &WorkflowRun,
        prev_steps: &[WorkflowStepRun],
        step: &WorkflowStepRun,
        context: &str,
    ) -> HashMap<String, String> {
        let mut vars: HashMap<String, String> = HashMap::new();
        vars.insert("goal".into(), run.goal.clone());
        vars.insert("ticket".into(), run.ticket.clone().unwrap_or_default());
        vars.insert(
            "branch".into(),
            step.branch.clone().unwrap_or_else(|| run.branch.clone()),
        );
        vars.insert("worktree".into(), step.worktree_path.clone());
        vars.insert("context".into(), context.to_string());
        vars.insert("agent".into(), step.agent.clone());
        vars.insert("role".into(), step.role.clone().unwrap_or_default());

        if prev_steps.is_empty() {
            vars.insert("prev_diffstat".into(), "(clean — no previous step)".into());
            vars.insert("prev_commits".into(), "(none)".into());
            vars.insert("prev_screen".into(), String::new());
            vars.insert("prev_screens".into(), String::new());
            vars.insert("prev_summary".into(), String::new());
            vars.insert("verify_output".into(), String::new());
            return vars;
        }
        let wt = Path::new(&step.worktree_path);
        let baseline = prev_steps
            .iter()
            .filter_map(|s| s.baseline_head.clone())
            .next();
        vars.insert(
            "prev_diffstat".into(),
            baseline
                .as_deref()
                .and_then(|b| git::delta::diffstat_since(wt, b).ok())
                .unwrap_or_else(|| "(diffstat unavailable)".to_string()),
        );
        vars.insert(
            "prev_commits".into(),
            baseline
                .as_deref()
                .and_then(|b| git::delta::commits_since(wt, b).ok())
                .map(|lines| {
                    if lines.is_empty() {
                        "(none)".to_string()
                    } else {
                        lines
                            .iter()
                            .map(|l| format!("- {l}"))
                            .collect::<Vec<_>>()
                            .join("\n")
                    }
                })
                .unwrap_or_else(|| "(none)".to_string()),
        );
        let mut screen_parts: Vec<String> = Vec::new();
        let mut summaries: Vec<String> = Vec::new();
        let mut verifies: Vec<String> = Vec::new();
        for prev in prev_steps {
            if let Some(sum) = &prev.summary {
                summaries.push(sum.clone());
            }
            if let Some(out) = &prev.verify_output {
                verifies.push(out.clone());
            }
        }
        let mut parts: Vec<String> = Vec::new();
        for prev in prev_steps {
            if let Some(id) = prev.session_id {
                if let Some(lines) = core.procs.screen_lines(id) {
                    let nonempty: Vec<String> =
                        lines.into_iter().filter(|l| !l.trim().is_empty()).collect();
                    let start = nonempty.len().saturating_sub(SCREEN_TAIL_LINES);
                    let text = nonempty[start..].join("\n");
                    if !text.trim().is_empty() {
                        let label = prev.role.clone().unwrap_or_else(|| prev.agent.clone());
                        parts.push(format!("--- {} ({}) ---\n{text}", prev.agent, label));
                    }
                }
            }
        }
        screen_parts.append(&mut parts);
        let joined = screen_parts.join("\n\n");
        vars.insert("prev_screen".into(), joined.clone());
        vars.insert("prev_screens".into(), joined);
        vars.insert("prev_summary".into(), summaries.join("\n"));
        vars.insert("verify_output".into(), verifies.join("\n\n"));
        vars
    }

    // -- steering -------------------------------------------------------------------------------

    fn current_group(run: &WorkflowRun) -> Option<usize> {
        run.steps
            .iter()
            .filter(|s| {
                !matches!(
                    s.state.as_str(),
                    "done" | "skipped" | "failed" | "cancelled" | "discarded"
                )
            })
            .map(|s| s.group_idx)
            .min()
    }

    fn finish_group_and_advance(
        &self,
        core: &Core,
        run_id: &str,
        end_state: &str,
    ) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        let group = Self::current_group(&run).ok_or("run has no current step")?;
        let now = now_s();
        self.mutate(run_id, |r| {
            for s in &mut r.steps {
                if s.group_idx == group
                    && !matches!(
                        s.state.as_str(),
                        "done" | "skipped" | "failed" | "cancelled" | "discarded"
                    )
                {
                    s.state = end_state.to_string();
                    s.ended_at = Some(now);
                }
            }
        });
        let fresh = self.get_run(run_id).unwrap();
        let next = fresh
            .steps
            .iter()
            .filter(|s| s.state == "pending")
            .map(|s| s.group_idx)
            .min();
        match next {
            Some(g) => {
                self.mutate(run_id, |r| r.state = "running".to_string());
                if let Err(e) = self.spawn_group(core, run_id, g) {
                    self.mutate(run_id, |r| {
                        r.state = "failed".to_string();
                        for s in &mut r.steps {
                            if s.state == "pending" {
                                s.state = "failed".to_string();
                                s.detail = Some(e.clone());
                            }
                        }
                    });
                }
            }
            None => {
                self.mutate(run_id, |r| r.state = "completed".to_string());
            }
        }
        // Drop any in-flight verify bookkeeping for this run.
        self.lock().verifying.retain(|(id, _), _| id != run_id);
        self.get_run(run_id)
            .ok_or_else(|| "run vanished".to_string())
    }

    /// Continue past the gate (or manually past a still-running step).
    pub fn advance(&self, core: &Core, run_id: &str) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        if matches!(run.state.as_str(), "completed" | "failed" | "cancelled") {
            return Err(format!("run is already {}", run.state));
        }
        self.finish_group_and_advance(core, &run.id, "done")
    }

    pub fn skip_step(&self, core: &Core, run_id: &str) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        if matches!(run.state.as_str(), "completed" | "failed" | "cancelled") {
            return Err(format!("run is already {}", run.state));
        }
        self.finish_group_and_advance(core, &run.id, "skipped")
    }

    pub fn cancel(&self, core: &Core, run_id: &str, kill: bool) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        if kill {
            for s in &run.steps {
                if let Some(id) = s.session_id {
                    if core
                        .procs
                        .list()
                        .iter()
                        .any(|x| x.id == id && x.status == SessionStatus::Running)
                    {
                        let _ = core.procs.kill(id);
                    }
                }
            }
        }
        self.lock().verifying.retain(|(id, _), _| id != run_id);
        self.mutate(&run.id, |r| {
            r.state = "cancelled".to_string();
            for s in &mut r.steps {
                if matches!(s.state.as_str(), "pending" | "running" | "ready" | "paused") {
                    s.state = "cancelled".to_string();
                    s.ended_at = Some(now_s());
                }
            }
        })
        .ok_or_else(|| "run vanished".to_string())
    }

    /// Resume an interrupted step's agent conversation in a fresh session
    /// (after an app restart killed the PTY) and put the run back to running.
    pub fn resume_step(&self, core: &Core, run_id: &str) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        let step = run
            .steps
            .iter()
            .find(|s| s.state == "paused")
            .ok_or_else(|| "no paused step to resume".to_string())?
            .clone();
        let conversation_id = step
            .conversation_id
            .clone()
            .ok_or_else(|| "step has no conversation to resume".to_string())?;
        let new_id = sessions::resume_conversation(
            core,
            step.agent.clone(),
            step.worktree_path.clone(),
            conversation_id,
            None,
        )?;
        let idx = step.idx;
        self.mutate(&run.id, |r| {
            r.state = "running".to_string();
            for s in &mut r.steps {
                if s.idx == idx {
                    s.session_id = Some(new_id);
                    s.state = "running".to_string();
                    s.detail = None;
                    s.started_at = Some(now_s());
                    s.ended_at = None;
                }
            }
        })
        .ok_or_else(|| "run vanished".to_string())
    }

    /// Mark a race lane as the winner (display + cherry-pick precondition).
    pub fn keep_lane(&self, run_id: &str, lane: &str) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        if !run.steps.iter().any(|s| s.lane.as_deref() == Some(lane)) {
            return Err(format!("run has no lane {lane:?}"));
        }
        self.mutate(&run.id, |r| r.winner_lane = Some(lane.to_string()))
            .ok_or_else(|| "run vanished".to_string())
    }

    /// Remove a race lane's worktree (branch is kept; use git to delete it).
    pub fn discard_lane(&self, run_id: &str, lane: &str) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        let step = run
            .steps
            .iter()
            .find(|s| s.lane.as_deref() == Some(lane))
            .ok_or_else(|| format!("run has no lane {lane:?}"))?
            .clone();
        git::run_op(
            Path::new(&run.project_path),
            &["worktree", "remove", "--force", &step.worktree_path],
        )
        .map_err(|e| format!("git worktree remove: {e}"))?;
        self.mutate(&run.id, |r| {
            for s in &mut r.steps {
                if s.idx == step.idx {
                    s.state = "discarded".to_string();
                    s.ended_at = Some(now_s());
                }
            }
            if r.winner_lane.as_deref() == Some(lane) {
                r.winner_lane = None;
            }
        })
        .ok_or_else(|| "run vanished".to_string())
    }

    /// Cherry-pick a winning race lane's commits onto the run's base.
    pub fn cherry_pick(&self, run_id: &str, lane: &str) -> Result<WorkflowRun, String> {
        let run = self
            .get_run(run_id)
            .ok_or_else(|| format!("no such workflow run {run_id}"))?;
        let step = run
            .steps
            .iter()
            .find(|s| s.lane.as_deref() == Some(lane))
            .ok_or_else(|| format!("run has no lane {lane:?}"))?
            .clone();
        let base = run
            .base_head
            .clone()
            .ok_or_else(|| "run has no recorded base commit".to_string())?;
        let branch = step
            .branch
            .clone()
            .ok_or_else(|| "lane has no branch".to_string())?;
        let range = format!("{base}..{branch}");
        git::run_op(Path::new(&run.project_path), &["cherry-pick", &range]).map_err(|e| {
            format!(
                "cherry-pick stopped ({e}) — resolve it in {} with git cherry-pick --continue/--abort",
                run.project_path
            )
        })?;
        self.mutate(&run.id, |r| {
            r.winner_lane = Some(lane.to_string());
            for s in &mut r.steps {
                if s.idx == step.idx {
                    s.detail = Some(format!(
                        "cherry-picked onto {}",
                        r.base_branch.clone().unwrap_or_else(|| "base".to_string())
                    ));
                }
            }
        })
        .ok_or_else(|| "run vanished".to_string())
    }

    // -- background verify + summary --------------------------------------------------------------

    fn start_verify(&self, run_id: &str, idx: usize, worktree: String, cmd: String) {
        let key = (run_id.to_string(), idx);
        let slot: VerifySlot = Arc::new(Mutex::new(None));
        {
            let mut inner = self.lock();
            if inner.verifying.contains_key(&key) {
                return;
            }
            inner.verifying.insert(key, slot.clone());
        }
        std::thread::spawn(move || {
            let result = run_shell_capture(&worktree, &cmd, VERIFY_TIMEOUT);
            if let Ok(mut guard) = slot.lock() {
                *guard = Some(result);
            }
        });
    }

    fn start_summary(self: &Arc<Self>, run_id: &str, idx: usize, agent: String, screen: String) {
        let key = (run_id.to_string(), idx);
        {
            let mut inner = self.lock();
            if !inner.summarizing.insert(key.clone()) {
                return;
            }
        }
        let service = self.clone();
        std::thread::spawn(move || {
            let summary = summarize::summarize(&agent, SummaryKind::Summary, &screen).ok();
            service.set_step_summary(&key.0, key.1, summary);
            service.lock().summarizing.remove(&key);
        });
    }

    fn set_step_summary(&self, run_id: &str, idx: usize, summary: Option<String>) {
        let Some(summary) = summary.filter(|s| !s.trim().is_empty()) else {
            return;
        };
        // Persist to the DB (authoritative) and patch the in-memory run if present.
        if let Ok(Some(mut run)) = self.db.workflow_run(run_id) {
            for s in &mut run.steps {
                if s.idx == idx {
                    s.summary = Some(summary.clone());
                }
            }
            let _ = self.db.insert_workflow_run(&run);
            for s in &run.steps {
                let _ = self.db.insert_workflow_step(s);
            }
        }
        let mut inner = self.lock();
        if let Some(run) = inner.runs.get_mut(run_id) {
            for s in &mut run.steps {
                if s.idx == idx {
                    s.summary = Some(summary.clone());
                }
            }
        }
    }

    // -- tick ------------------------------------------------------------------------------------

    fn tick(self: &Arc<Self>, core: &Core) {
        // One-time: runs restored from the DB whose sessions died with the old app.
        let first = {
            let mut inner = self.lock();
            if inner.restored_checked {
                false
            } else {
                inner.restored_checked = true;
                true
            }
        };
        if first {
            let live: HashSet<u64> = core.procs.list().iter().map(|s| s.id).collect();
            let ids: Vec<String> = self.lock().runs.keys().cloned().collect();
            for id in ids {
                let needs_pause = {
                    let inner = self.lock();
                    session_missing(&inner, &id, &live)
                };
                if needs_pause {
                    self.mutate(&id, |r| {
                        r.state = "paused-gate".to_string();
                        for s in &mut r.steps {
                            if s.state == "running" {
                                s.state = "paused".to_string();
                                s.detail = Some(
                                    "session ended (app restarted?) — resume the session, or skip/cancel"
                                        .to_string(),
                                );
                            }
                        }
                    });
                }
            }
        }

        let ids: Vec<String> = {
            let inner = self.lock();
            inner
                .runs
                .values()
                .filter(|r| r.state == "running")
                .map(|r| r.id.clone())
                .collect()
        };
        for id in ids {
            self.tick_run(core, &id);
        }
    }

    fn tick_run(self: &Arc<Self>, core: &Core, run_id: &str) {
        let run = match self.get_run(run_id) {
            Some(r) => r,
            None => return,
        };
        if run.state != "running" {
            return;
        }
        let def = Self::def_of(&run);
        let Some(group) = Self::current_group(&run) else {
            return;
        };
        let group_steps: Vec<WorkflowStepRun> = run
            .steps
            .iter()
            .filter(|s| s.group_idx == group && s.state == "running")
            .cloned()
            .collect();
        if group_steps.is_empty() {
            return;
        }

        // Collect any finished verify results.
        let mut verify_changed = false;
        for step in &group_steps {
            let key = (run_id.to_string(), step.idx);
            let slot = self.lock().verifying.get(&key).cloned();
            if let Some(slot) = slot {
                let done = slot.lock().map(|g| g.clone()).unwrap_or(None);
                if let Some((ok, tail)) = done {
                    self.mutate(run_id, |r| {
                        if let Some(s) = r.steps.iter_mut().find(|s| s.idx == step.idx) {
                            s.verify_ok = Some(ok);
                            s.verify_output = Some(tail);
                        }
                    });
                    self.lock().verifying.remove(&key);
                    verify_changed = true;
                }
            }
        }
        let _ = verify_changed;

        let sessions = core.procs.list();
        let flagged = core.attention.list();
        let mut all_ready = true;
        let mut any_verifying = false;
        let mut failed_step: Option<WorkflowStepRun> = None;

        for step in &group_steps {
            let step_def = def.steps.get(step.def_idx);
            let timeout_ms: i64 = match step_def.and_then(|s| s.timeout_mins) {
                Some(0) => 0,
                Some(m) => (m as i64) * 60_000,
                None => {
                    if def.kind == WorkflowKind::Race {
                        0
                    } else {
                        DEFAULT_TIMEOUT_MINS as i64 * 60_000
                    }
                }
            };
            let idle_ms: i64 = step_def
                .and_then(|s| s.idle_secs)
                .map(|s| s as i64 * 1000)
                .unwrap_or(DEFAULT_IDLE_MS);
            let elapsed_ms = step.started_at.map(|t| now_ms() - t * 1000).unwrap_or(0);

            let Some(session_id) = step.session_id else {
                all_ready = false;
                continue;
            };
            let session = sessions.iter().find(|s| s.id == session_id);
            let Some(session) = session else {
                // Session vanished entirely: treat like an app restart interruption.
                self.mutate(run_id, |r| {
                    r.state = "paused-gate".to_string();
                    for s in &mut r.steps {
                        if s.state == "running" {
                            s.state = "paused".to_string();
                            s.detail = Some("session ended — resume, skip, or cancel".to_string());
                        }
                    }
                });
                return;
            };

            let is_flagged = flagged.contains(&session_id);
            let hook_done = core.attention.reason(session_id)
                == Some(crate::attention::AttentionReason::Finished);
            let exited = session.status != SessionStatus::Running;
            let busy = !exited
                && crate::attention::shows_working(
                    &session.cli,
                    &core.procs.screen_lines(session_id).unwrap_or_default(),
                );
            let silent_ms = now_ms() - session.last_output_at;
            let idle_ready = !busy && silent_ms >= idle_ms;

            if is_flagged {
                self.mutate(run_id, |r| {
                    if let Some(s) = r.steps.iter_mut().find(|s| s.idx == step.idx) {
                        if s.detail.as_deref() != Some("waiting for you") {
                            s.detail = Some("waiting for you".to_string());
                        }
                    }
                });
            }

            let action = decide_step(StepInput {
                strong_ready: hook_done || exited,
                idle_ready,
                flagged: is_flagged,
                elapsed_ms,
                timeout_ms,
            });
            match action {
                StepAction::PauseTimeout => {
                    self.mutate(run_id, |r| {
                        r.state = "paused-gate".to_string();
                        for s in &mut r.steps {
                            if s.group_idx == group && s.state == "running" {
                                s.state = "paused".to_string();
                                s.detail = Some(format!(
                                    "step timed out after {} min — session left running",
                                    timeout_ms / 60_000
                                ));
                            }
                        }
                    });
                    return;
                }
                StepAction::KeepWaiting => {
                    all_ready = false;
                }
                StepAction::ReadyStrong | StepAction::ReadyIdle => {
                    // Kick off the handoff summary once (best-effort, async).
                    if step.summary.is_none() {
                        if let Some(lines) = core.procs.screen_lines(session_id) {
                            let text = lines.join("\n");
                            if !text.trim().is_empty() {
                                self.start_summary(run_id, step.idx, session.cli.clone(), text);
                            }
                        }
                    }
                    // Kick off verify once.
                    if let Some(cmd) = step_def.and_then(|s| s.verify.clone()) {
                        if step.verify_ok.is_none() {
                            let verifying = self
                                .lock()
                                .verifying
                                .contains_key(&(run_id.to_string(), step.idx));
                            if verifying {
                                any_verifying = true;
                                all_ready = false;
                            } else {
                                self.start_verify(
                                    run_id,
                                    step.idx,
                                    step.worktree_path.clone(),
                                    cmd,
                                );
                                any_verifying = true;
                                all_ready = false;
                            }
                        } else if step.verify_ok == Some(false) {
                            failed_step = failed_step.or_else(|| Some(step.clone()));
                        }
                    }
                }
            }
        }

        if !any_verifying {
            if let Some(step) = failed_step {
                let step_def = def.steps.get(step.def_idx).cloned().unwrap_or_default();
                if step_def.on_fail.as_deref() == Some("retry-once") && !step.retried {
                    // Send the fix prompt to the same agent (same session if alive) and re-verify.
                    let retry_tpl = step_def.retry_prompt.clone().unwrap_or_else(|| {
                    "The verify command failed:\n```\n{verify_output}\n```\nFix the failures, then stop."
                        .to_string()
                });
                    let mut vars: HashMap<String, String> = HashMap::new();
                    vars.insert(
                        "verify_output".into(),
                        step.verify_output.clone().unwrap_or_default(),
                    );
                    vars.insert("goal".into(), run.goal.clone());
                    match render_template(&retry_tpl, &vars) {
                        Ok(prompt) => {
                            let sent = step.session_id.is_some_and(|id| {
                                core.procs
                                    .list()
                                    .iter()
                                    .any(|s| s.id == id && s.status == SessionStatus::Running)
                                    && core.procs.write(id, &prompt).is_ok()
                                    && core.procs.write(id, "\r").is_ok()
                            });
                            self.mutate(run_id, |r| {
                                if let Some(s) = r.steps.iter_mut().find(|s| s.idx == step.idx) {
                                    s.retried = true;
                                    s.verify_ok = None;
                                    s.state = "running".to_string();
                                    s.started_at = Some(now_s());
                                    s.detail = Some(
                                        "verify failed — fix sent, will re-verify".to_string(),
                                    );
                                }
                            });
                            if !sent {
                                // Session gone: mark failed rather than silently retrying nothing.
                                self.mutate(run_id, |r| {
                                    r.state = "paused-gate".to_string();
                                    if let Some(s) = r.steps.iter_mut().find(|s| s.idx == step.idx)
                                    {
                                        s.state = "paused".to_string();
                                        s.detail = Some(
                                            "verify failed and the session is gone".to_string(),
                                        );
                                    }
                                });
                            }
                            return;
                        }
                        Err(e) => {
                            self.mutate(run_id, |r| {
                                r.state = "paused-gate".to_string();
                                if let Some(s) = r.steps.iter_mut().find(|s| s.idx == step.idx) {
                                    s.state = "paused".to_string();
                                    s.detail =
                                        Some(format!("verify failed; retry prompt invalid: {e}"));
                                }
                            });
                            return;
                        }
                    }
                }
                self.mutate(run_id, |r| {
                    r.state = "paused-gate".to_string();
                    if let Some(s) = r.steps.iter_mut().find(|s| s.idx == step.idx) {
                        s.state = "paused".to_string();
                        s.detail = Some(
                            "verify failed — see output, fix it, or Continue anyway".to_string(),
                        );
                    }
                });
                return;
            }
        }

        if !all_ready || any_verifying {
            return;
        }

        // Whole group ready (and verified, if configured).
        let policy = def.advance;
        let gate = group_steps.iter().any(|s| {
            def.steps
                .get(s.def_idx)
                .and_then(|sd| sd.advance)
                .unwrap_or(policy)
                == Advance::Gate
        });
        if gate {
            self.mutate(run_id, |r| {
                r.state = "paused-gate".to_string();
                for s in &mut r.steps {
                    if s.group_idx == group && s.state == "running" {
                        s.state = "ready".to_string();
                        s.ended_at = Some(now_s());
                        if s.detail.as_deref() == Some("waiting for you") {
                            s.detail = None;
                        }
                    }
                }
            });
        } else {
            let _ = self.finish_group_and_advance(core, run_id, "done");
        }
    }
}

/// Does a restored run have a running step whose session is not live anymore?
fn session_missing(inner: &Inner, run_id: &str, live: &HashSet<u64>) -> bool {
    match inner.runs.get(run_id) {
        Some(run) => run
            .steps
            .iter()
            .any(|s| s.state == "running" && s.session_id.is_some_and(|id| !live.contains(&id))),
        None => false,
    }
}

fn context_from_bundle(b: &begin_work::ContextBundle) -> String {
    let mut lines: Vec<String> = Vec::new();
    if let Some(t) = &b.ticket {
        lines.push(format!("\nTicket description:\n{t}"));
    }
    if !b.comments.is_empty() {
        lines.push(format!(
            "\nTicket comments:\n{}",
            b.comments
                .iter()
                .map(|c| format!("- {c}"))
                .collect::<Vec<_>>()
                .join("\n")
        ));
    }
    if !b.linked_prs.is_empty() {
        lines.push(format!(
            "\nLinked PRs:\n{}",
            b.linked_prs
                .iter()
                .map(|c| format!("- {c}"))
                .collect::<Vec<_>>()
                .join("\n")
        ));
    }
    if let Some(card) = &b.board_card {
        lines.push(format!("\nBoard card:\n{card}"));
    }
    if !b.docs.is_empty() {
        lines.push(format!("\nProject docs to read: {}", b.docs.join(", ")));
    }
    if !b.git_log.is_empty() {
        lines.push(format!(
            "\nRecent commits:\n{}",
            b.git_log
                .iter()
                .map(|c| format!("- {c}"))
                .collect::<Vec<_>>()
                .join("\n")
        ));
    }
    if !b.status.is_empty() {
        lines.push(format!("\nWorking tree status:\n```\n{}\n```", b.status));
    }
    let text = lines.join("\n").trim().to_string();
    if text.is_empty() {
        "(no extra context)".to_string()
    } else {
        text
    }
}

fn simple_context(worktree: &Path) -> String {
    let bundle = begin_work::gather_context(worktree);
    context_from_bundle(&bundle)
}

fn run_shell_capture(cwd: &str, cmd: &str, timeout: Duration) -> (bool, String) {
    let mut builder = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", cmd]);
        c
    } else {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
        let mut c = Command::new(&shell);
        c.args(["-c", cmd]);
        c
    };
    builder
        .current_dir(cwd)
        .env("PATH", crate::procs::user_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = match builder.spawn() {
        Ok(c) => c,
        Err(e) => return (false, format!("could not run verify command: {e}")),
    };
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let out_thread = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(mut pipe) = stdout.take() {
            let _ = pipe.read_to_string(&mut s);
        }
        s
    });
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(mut pipe) = stderr.take() {
            let _ = pipe.read_to_string(&mut s);
        }
        s
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
            Ok(None) => {
                let _ = child.kill();
                break None;
            }
            Err(_) => break None,
        }
    };
    let out = out_thread.join().unwrap_or_default();
    let err = err_thread.join().unwrap_or_default();
    let mut combined = out;
    if !err.trim().is_empty() {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str(&err);
    }
    let tail: String = combined
        .chars()
        .skip(combined.chars().count().saturating_sub(4000))
        .collect();
    (status.is_some_and(|s| s.success()), tail)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn template_renders_known_vars_and_escapes() {
        let out = render_template(
            "Goal {goal} on {branch} {{literal}}",
            &vars(&[("goal", "fix login"), ("branch", "wf-fix")]),
        )
        .unwrap();
        assert_eq!(out, "Goal fix login on wf-fix {literal}");
    }

    #[test]
    fn template_rejects_unknown_vars_and_unterminated() {
        assert!(render_template("{nope}", &vars(&[]))
            .unwrap_err()
            .contains("unknown"));
        assert!(render_template("{goal", &vars(&[("goal", "x")])).is_err());
        assert_eq!(
            template_vars_in("a {goal} {{x}} {prev_screen}"),
            vec!["goal".to_string(), "prev_screen".to_string()]
        );
    }

    #[test]
    fn decide_table() {
        let base = StepInput {
            strong_ready: false,
            idle_ready: false,
            flagged: false,
            elapsed_ms: 0,
            timeout_ms: 0,
        };
        assert_eq!(decide_step(base), StepAction::KeepWaiting);
        assert_eq!(
            decide_step(StepInput {
                strong_ready: true,
                ..base
            }),
            StepAction::ReadyStrong
        );
        assert_eq!(
            decide_step(StepInput {
                idle_ready: true,
                ..base
            }),
            StepAction::ReadyIdle
        );
        // flagged always wins over ready signals
        assert_eq!(
            decide_step(StepInput {
                strong_ready: true,
                flagged: true,
                ..base
            }),
            StepAction::KeepWaiting
        );
        // timeout wins over everything except nothing
        assert_eq!(
            decide_step(StepInput {
                strong_ready: true,
                elapsed_ms: 100,
                timeout_ms: 50,
                ..base
            }),
            StepAction::PauseTimeout
        );
        // timeout 0 = none
        assert_eq!(
            decide_step(StepInput {
                idle_ready: true,
                elapsed_ms: i64::MAX,
                timeout_ms: 0,
                ..base
            }),
            StepAction::ReadyIdle
        );
    }

    #[test]
    fn validation_catches_bad_defs() {
        let cfg = config::default_config();
        let seq = |steps: Vec<WorkflowStepDef>| WorkflowDef {
            name: "w".into(),
            steps,
            ..WorkflowDef::default()
        };
        // sequence with no steps
        assert!(validate_workflow(&cfg, &seq(vec![])).is_err());
        // unknown role without prompt
        assert!(validate_workflow(
            &cfg,
            &seq(vec![WorkflowStepDef {
                role: "mystery".into(),
                ..WorkflowStepDef::default()
            }])
        )
        .is_err());
        // built-in role ok
        assert!(validate_workflow(
            &cfg,
            &seq(vec![WorkflowStepDef {
                role: "review".into(),
                agent: Some("codex".into()),
                ..WorkflowStepDef::default()
            }])
        )
        .is_ok());
        // unknown agent
        assert!(validate_workflow(
            &cfg,
            &seq(vec![WorkflowStepDef {
                role: "implement".into(),
                agent: Some("definitely-not-an-agent".into()),
                ..WorkflowStepDef::default()
            }])
        )
        .is_err());
        // unknown template var
        assert!(validate_workflow(
            &cfg,
            &seq(vec![WorkflowStepDef {
                role: "implement".into(),
                prompt: Some("do {bogus} things".into()),
                ..WorkflowStepDef::default()
            }])
        )
        .is_err());
        // shell is not an agent
        assert!(validate_workflow(
            &cfg,
            &seq(vec![WorkflowStepDef {
                role: "implement".into(),
                agent: Some("shell".into()),
                ..WorkflowStepDef::default()
            }])
        )
        .is_err());
    }

    #[test]
    fn validation_race_rules() {
        let cfg = config::default_config();
        let race = |agents: Vec<&str>| WorkflowDef {
            name: "r".into(),
            kind: WorkflowKind::Race,
            agents: agents.iter().map(|a| a.to_string()).collect(),
            prompt: Some("fix {goal}".into()),
            ..WorkflowDef::default()
        };
        assert!(validate_workflow(&cfg, &race(vec!["claude"])).is_err());
        assert!(validate_workflow(&cfg, &race(vec!["claude", "codex"])).is_ok());
        assert!(validate_workflow(&cfg, &race(vec!["claude", "nope-agent"])).is_err());
    }

    #[test]
    fn workflows_round_trip_through_toml() {
        let text = r#"
[[workflows]]
name = "review-fix"
description = "implement, review, apply"
advance = "gate"

[[workflows.steps]]
role = "implement"
agent = "claude"
prompt = "Implement:\n\n{goal}"

[[workflows.steps]]
role = "review"
agent = "codex"
advance = "auto"
timeout_mins = 30

[[workflows]]
name = "ab"
kind = "race"
agents = ["claude", "vibe"]
prompt = "Fix: {goal}"
"#;
        let cfg: config::TerpConfig = toml::from_str(text).unwrap();
        assert_eq!(cfg.workflows.len(), 2);
        assert_eq!(cfg.workflows[0].steps.len(), 2);
        assert_eq!(cfg.workflows[0].steps[1].timeout_mins, Some(30));
        assert_eq!(cfg.workflows[1].kind, WorkflowKind::Race);
        let back = toml::to_string(&cfg).unwrap();
        let cfg2: config::TerpConfig = toml::from_str(&back).unwrap();
        assert_eq!(cfg.workflows, cfg2.workflows);
    }

    #[test]
    fn runs_persist_and_reload_from_db() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open_at(&dir.path().join("terp.db")).unwrap();
        let run = WorkflowRun {
            id: "run-1".into(),
            workflow: "review-fix".into(),
            kind: "sequence".into(),
            state: "running".into(),
            project_path: "/x/repo".into(),
            root_key: None,
            branch: "wf-x".into(),
            worktree_path: "/x/repo-wf-x".into(),
            base_branch: None,
            base_head: None,
            winner_lane: None,
            goal: "do it".into(),
            ticket: None,
            context: "ctx".into(),
            config_snapshot: "{}".into(),
            created_at: 10,
            updated_at: 20,
            steps: vec![WorkflowStepRun {
                run_id: "run-1".into(),
                idx: 0,
                agent: "claude".into(),
                worktree_path: "/x/repo-wf-x".into(),
                state: "running".to_string(),
                session_id: Some(7),
                ..WorkflowStepRun::default()
            }],
        };
        db.insert_workflow_run(&run).unwrap();
        db.insert_workflow_step(&run.steps[0]).unwrap();
        let loaded = db.workflow_run("run-1").unwrap().unwrap();
        assert_eq!(loaded.branch, "wf-x");
        assert_eq!(loaded.context, "ctx");
        assert_eq!(loaded.steps.len(), 1);
        assert_eq!(loaded.steps[0].session_id, Some(7));
        assert_eq!(loaded.steps[0].agent, "claude");
        // update path
        let mut updated = loaded.clone();
        updated.state = "completed".into();
        updated.steps[0].state = "done".into();
        db.insert_workflow_run(&updated).unwrap();
        db.insert_workflow_step(&updated.steps[0]).unwrap();
        let reloaded = db.workflow_run("run-1").unwrap().unwrap();
        assert_eq!(reloaded.state, "completed");
        assert_eq!(reloaded.steps[0].state, "done");
        assert!(db.active_workflow_runs().unwrap().is_empty());
    }
}
