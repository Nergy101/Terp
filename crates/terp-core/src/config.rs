//! Terp configuration — `~/.terp/config.toml`
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TerpConfig {
    #[serde(default)]
    pub roots: HashMap<String, RootConfig>,
    /// First-run workspace folder onboarding. `None` marks configs that predate
    /// onboarding, so existing installations are not asked to set up again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub onboarding_completed: Option<bool>,
    /// First-run guided tour of the Home cards. `None` marks configs that
    /// predate the tutorial, so existing installations are not shown it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tutorial_completed: Option<bool>,
    /// Per-project deviations from the root's tracker / agent / args, keyed by the project's absolute path:
    /// `[projects."/Users/me/code/api"] tracker = "linear"`. Anything left out falls back to the root.
    #[serde(default)]
    pub projects: HashMap<String, ProjectOverride>,
    /// Optional integrations — all off by default.
    #[serde(default)]
    pub integrations: Integrations,
    /// Tracker credentials (optional — GitHub/ADO use the gh/az CLIs).
    #[serde(default)]
    pub trackers: Trackers,
    /// Default CLI mode / permission policy per coding agent, e.g.
    /// `vibe = "smart-approve"`, `claude = "acceptEdits"`. Applied to every
    /// session Terp starts for that agent (spawn, resume, plan, agent tasks).
    #[serde(default)]
    pub agent_modes: HashMap<String, String>,
    /// Additional coding agents the user added to the Settings → Agent modes
    /// list (and folder/root agent pickers) from the extended catalog
    /// (awesome-cli-coding-agents). The 8 defaults are always shown.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_agents: Vec<String>,
    /// Agents shown in “Open with…” menus. `None` keeps the automatic
    /// detected/known list; `Some([])` intentionally shows no agent choices.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open_with_agents: Option<Vec<String>>,
    /// Optional executable overrides, keyed by agent ID. For example,
    /// `agent_executables.my-agent = "/opt/my-agent/bin/run"`.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub agent_executables: HashMap<String, String>,
    /// User-added modes per coding agent, on top of the built-in list:
    /// `[[agent_modes_custom.vibe]] name = "think hard" args = "--thinking high"`.
    /// Selecting such a mode stores its `name` in `agent_modes.<agent>`.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub agent_modes_custom: HashMap<String, Vec<AgentModeDef>>,
    /// Named multi-agent workflows (sequences and races). See `docs/workflows-spec.md`.
    /// `[[workflows]] name = "review-fix"` with `[[workflows.steps]]` tables.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub workflows: Vec<WorkflowDef>,
    /// Extra environment variables per agent CLI, applied to every session
    /// Terp spawns for that agent: `[agent_env.opencode] OPENCODE_CLI_CONFIG_CONTENT = "{...}"`.
    /// Keys are agent IDs (matched by base name, like `agent_executables`).
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub agent_env: HashMap<String, HashMap<String, String>>,
}

/// Whether a workflow's steps run one after another (`sequence`) or the same
/// prompt races through several agents in twin worktrees (`race`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum WorkflowKind {
    #[default]
    Sequence,
    Race,
}

/// When the next step may start: `gate` waits for the user to press Continue,
/// `auto` advances on a strong done signal (hook/exit, or sustained idle).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Advance {
    #[default]
    Gate,
    Auto,
}

/// A named multi-agent workflow: see `docs/workflows-spec.md`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct WorkflowDef {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub kind: WorkflowKind,
    #[serde(default)]
    pub advance: Advance,
    /// Root keys this workflow is offered under; empty = every root.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub roots: Vec<String>,
    /// Sequence steps (empty for races).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<WorkflowStepDef>,
    /// Race lanes: one agent CLI per lane (empty for sequences).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub agents: Vec<String>,
    /// Race prompt template (`{goal}` etc.).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
}

/// One step of a sequence workflow: a single agent session in the run's worktree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct WorkflowStepDef {
    /// Label shown in the run view; also selects the built-in prompt when `prompt` is omitted.
    #[serde(default)]
    pub role: String,
    /// Agent CLI for this step; `None` = the folder's configured agent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// Fan-out: run this same step concurrently with each of these agents
    /// (e.g. several reviewers), then continue with the next step.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fan_out_agents: Vec<String>,
    /// Prompt template (`{goal}`, `{prev_diffstat}`, … — see `workflows::TEMPLATE_VARS`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    /// Per-step advance override; `None` = the workflow's `advance`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advance: Option<Advance>,
    /// Agent-mode override name (Settings → Agent modes); `None` = configured default mode.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    /// Extra CLI args for the agent, e.g. `--model opus`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args: Option<String>,
    /// Optional shell command run as a gate after this step (phase 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verify: Option<String>,
    /// On verify failure: `"retry-once"` sends `retry_prompt` to the same agent once, then re-verifies.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_fail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_prompt: Option<String>,
    /// Minutes a step may run before the run pauses at the gate (default 60, 0 = none).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_mins: Option<u64>,
    /// Seconds of silence (not busy, not asking) that count as "looks done" (default 30).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_secs: Option<u64>,
    /// `"fresh"` (default: new session per step) or `"continue"` (write into the previous session).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
}

/// A user-defined mode for an agent: `name` is what appears in Settings and is
/// stored in `agent_modes`, `args` is the raw CLI arguments passed to the agent.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AgentModeDef {
    pub name: String,
    pub args: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Trackers {
    #[serde(default)]
    pub linear: LinearConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LinearConfig {
    /// Linear personal API key (else LINEAR_API_KEY env var).
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Integrations {
    /// swrm (swarmboard) kanban: reads `~/.swarmboard/boards.json` and
    /// `~/.kanban/kanban.db`. Off by default.
    #[serde(default)]
    pub swrm: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RootConfig {
    /// "azure-devops" | "linear" | "github"
    pub tracker: Option<String>,
    /// agent CLI to spawn for planning: "claude" | "vibe" | any CLI name
    pub agent: Option<String>,
    /// team / project prefix for issues, e.g. "NER"
    pub team: Option<String>,
    /// extra CLI args passed to the planning agent, e.g. "--model opus"
    #[serde(default)]
    pub args: Option<String>,
}

/// A project's own tracker / agent / args; each is `None` when the project follows its root.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ProjectOverride {
    pub tracker: Option<String>,
    pub agent: Option<String>,
    pub args: Option<String>,
    /// Which `.ico` from the project to show as its logo in the session lists.
    /// `None` = auto-pick the best candidate, `Some("")` = "none — use the agent
    /// icon", `Some(path)` = that specific file (absolute path).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
}

impl ProjectOverride {
    pub fn is_empty(&self) -> bool {
        self.tracker.is_none() && self.agent.is_none() && self.args.is_none() && self.logo.is_none()
    }
}

/// The root's settings for a path inside it, with the project's own overrides laid over them.
/// `None` when the path is in no configured root and has no override.
pub fn effective_root(cfg: &TerpConfig, root_key: Option<&str>, path: &str) -> Option<RootConfig> {
    let base = root_key.and_then(|k| cfg.roots.get(k)).cloned();
    let Some(over) = project_override(cfg, path) else {
        return base;
    };
    let mut merged = base.unwrap_or_default();
    merged.tracker = over.tracker.clone().or(merged.tracker);
    merged.agent = over.agent.clone().or(merged.agent);
    merged.args = over.args.clone().or(merged.args);
    Some(merged)
}

/// The override of the project that contains `path` (the deepest one wins).
fn project_override<'a>(cfg: &'a TerpConfig, path: &str) -> Option<&'a ProjectOverride> {
    let target = Path::new(path);
    cfg.projects
        .iter()
        .filter(|(project, _)| target.starts_with(project))
        .max_by_key(|(project, _)| project.len())
        .map(|(_, over)| over)
}

pub fn terp_dir() -> Result<PathBuf> {
    let home = dirs::home_dir().context("no home dir")?;
    Ok(home.join(".terp"))
}

pub fn config_path() -> Result<PathBuf> {
    Ok(terp_dir()?.join("config.toml"))
}

pub fn db_path() -> Result<PathBuf> {
    Ok(terp_dir()?.join("terp.db"))
}

/// Load config, materializing the defaults onto disk the first time so the
/// config file is always the single source of truth (and hand-editable).
/// If the file exists but fails to parse we fall back to defaults rather than
/// bricking the app — the raw editor in Settings can then repair it.
pub fn load_config() -> Result<TerpConfig> {
    let path = config_path()?;
    if !path.exists() {
        let cfg = default_config();
        if let Err(e) = save_config(&cfg) {
            eprintln!("[terp] could not write default config: {e}");
        }
        return Ok(cfg);
    }
    match load_config_from(&path) {
        Ok(mut cfg) => {
            let mut dirty = false;
            // Migration: older configs predate `agent_modes` — materialize the
            // built-in defaults (vibe → smart-approve) so they take effect.
            if cfg.agent_modes.is_empty() {
                cfg.agent_modes = default_agent_modes();
                dirty = true;
            }
            // Best-effort migration: move plaintext Linear API key into the OS keychain.
            // Only clear the TOML entry after verifying the keychain round-trip succeeds.
            if let Some(key) = cfg
                .trackers
                .linear
                .api_key
                .as_deref()
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .map(str::to_string)
            {
                if set_linear_api_key(Some(&key)).is_ok()
                    && read_keyring_linear_key().as_deref() == Some(key.as_str())
                {
                    cfg.trackers.linear.api_key = None;
                    dirty = true;
                }
            }
            if dirty {
                let _ = save_config(&cfg);
            }
            Ok(cfg)
        }
        Err(e) => {
            eprintln!("[terp] config parse error, using defaults: {e}");
            let _ = write_atomic(
                &path.with_extension("toml.broken"),
                std::fs::read_to_string(&path)
                    .unwrap_or_default()
                    .as_bytes(),
            );
            Ok(default_config())
        }
    }
}

const KEYRING_SERVICE: &str = "terp";
const LINEAR_KEY_ACCOUNT: &str = "linear_api_key";

fn read_keyring_linear_key() -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, LINEAR_KEY_ACCOUNT)
        .ok()?
        .get_password()
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Resolve the Linear API key: `LINEAR_API_KEY` env var → OS keychain → legacy config field.
pub fn linear_api_key(cfg: &TerpConfig) -> Option<String> {
    std::env::var("LINEAR_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(read_keyring_linear_key)
        .or_else(|| {
            cfg.trackers
                .linear
                .api_key
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
}

/// Store (or clear when `None`/empty) the Linear API key in the OS keychain.
pub fn set_linear_api_key(key: Option<&str>) -> Result<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, LINEAR_KEY_ACCOUNT)
        .context("open OS keychain entry")?;
    match key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(secret) => entry
            .set_password(secret)
            .context("save Linear API key to OS keychain")?,
        None => {
            let _ = entry.delete_password();
        }
    }
    Ok(())
}

/// Parse a CLI argument string respecting single quotes, double quotes, and backslash escapes.
pub fn split_args(raw: &str) -> Result<Vec<String>, String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_token = false;
    let mut quote: Option<char> = None;
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match quote {
            Some('\'') => {
                if c == '\'' {
                    quote = None;
                } else {
                    current.push(c);
                }
            }
            Some('"') => match c {
                '"' => quote = None,
                '\\' => {
                    if let Some(&next) = chars.peek() {
                        if matches!(next, '"' | '\\' | '$' | '`') {
                            current.push(chars.next().unwrap());
                        } else {
                            current.push('\\');
                        }
                    } else {
                        current.push('\\');
                    }
                }
                _ => current.push(c),
            },
            None => match c {
                c if c.is_whitespace() => {
                    if in_token {
                        args.push(std::mem::take(&mut current));
                        in_token = false;
                    }
                }
                '\'' | '"' => {
                    quote = Some(c);
                    in_token = true;
                }
                '\\' => {
                    in_token = true;
                    if let Some(next) = chars.next() {
                        current.push(next);
                    }
                }
                _ => {
                    current.push(c);
                    in_token = true;
                }
            },
            Some(_) => unreachable!(),
        }
    }
    if quote.is_some() {
        return Err("unterminated quote in extra arguments".to_string());
    }
    if in_token {
        args.push(current);
    }
    Ok(args)
}

fn config_lock() -> &'static std::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| std::sync::Mutex::new(()))
}

/// Write bytes via a sibling temporary file, flush to disk, and atomically rename into place.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write as _;
    let parent = path.parent().context("config path has no parent")?;
    std::fs::create_dir_all(parent)?;
    let tmp = parent.join(format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("config"),
        uuid::Uuid::new_v4()
    ));
    let mut file = std::fs::File::create(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

pub fn load_config_from(path: &Path) -> Result<TerpConfig> {
    if !path.exists() {
        return Ok(default_config());
    }
    let text = std::fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    let cfg: TerpConfig =
        toml::from_str(&text).with_context(|| format!("parse {}", path.display()))?;
    Ok(cfg)
}

pub fn save_config(cfg: &TerpConfig) -> Result<()> {
    let _guard = config_lock().lock().unwrap_or_else(|e| e.into_inner());
    let text = toml::to_string_pretty(cfg)?;
    write_atomic(&config_path()?, text.as_bytes())
}

/// Fresh configs start with no workspace folders. The first-run UI asks the
/// user to choose folders, or skips setup and leaves this map empty.
pub fn default_config() -> TerpConfig {
    TerpConfig {
        roots: HashMap::new(),
        onboarding_completed: Some(false),
        tutorial_completed: Some(false),
        projects: HashMap::new(),
        integrations: Integrations::default(),
        trackers: Trackers::default(),
        agent_modes: default_agent_modes(),
        agent_modes_custom: HashMap::new(),
        extra_agents: Vec::new(),
        open_with_agents: None,
        agent_executables: HashMap::new(),
        workflows: Vec::new(),
        agent_env: HashMap::new(),
    }
}

/// Built-in default modes per agent. Vibe defaults to smart-approve: safe tool
/// calls run automatically, risky ones still prompt.
pub fn default_agent_modes() -> HashMap<String, String> {
    let mut m = HashMap::new();
    m.insert("vibe".to_string(), "smart-approve".to_string());
    m
}

/// Modes offered per coding agent in Settings (value = what is stored in
/// `agent_modes`, displayed as the first item is the agent's own default).
/// `("", "default")` means "pass no flag — leave the agent's own default".
pub fn agent_mode_choices() -> Vec<(&'static str, Vec<(&'static str, &'static str)>)> {
    vec![
        (
            "claude",
            vec![
                ("", "default"),
                ("acceptEdits", "accept edits"),
                ("plan", "plan only"),
                ("auto", "auto"),
                ("bypassPermissions", "bypass permissions"),
                ("dontAsk", "don't ask"),
                ("manual", "manual"),
            ],
        ),
        (
            "vibe",
            vec![
                ("", "default (accept edits)"),
                ("ask", "ask"),
                ("accept-edits", "accept edits"),
                ("smart-approve", "smart approve"),
                ("auto-approve", "auto approve (yolo)"),
            ],
        ),
        (
            "codex",
            vec![
                ("", "default"),
                ("on-request", "on request"),
                ("never", "never ask"),
                ("full-auto", "full auto"),
                ("bypass", "bypass approvals + sandbox"),
            ],
        ),
        (
            "gemini",
            vec![
                ("", "default"),
                ("auto_edit", "auto edit"),
                ("yolo", "yolo"),
                ("plan", "plan"),
            ],
        ),
        ("opencode", vec![("", "default"), ("auto", "auto approve")]),
        (
            "hermes",
            vec![("", "default"), ("yolo", "yolo (bypass approvals)")],
        ),
        (
            "copilot",
            vec![
                ("", "default (interactive)"),
                ("plan", "plan"),
                ("autopilot", "autopilot"),
                ("assisted", "assisted approval"),
                ("yolo", "yolo (allow all)"),
            ],
        ),
        (
            "pi",
            vec![
                ("", "default"),
                ("approve", "approve trusted project files"),
                ("read-only", "read-only (read, grep, find, ls)"),
            ],
        ),
    ]
}

/// Configured mode for an agent: `Some("")` means the agent's own default (no
/// flag); a missing key falls back to the built-in default modes.
pub fn mode_for_agent(cfg: &TerpConfig, cli: &str) -> Option<String> {
    let base = agent_base(cli);
    match cfg
        .agent_modes
        .get(&base)
        .or_else(|| cfg.agent_modes.get(cli))
    {
        Some(m) => Some(m.clone()),
        None => default_agent_modes().get(&base).cloned(),
    }
}

/// Normalise an agent name to its CLI base (`/usr/bin/vibe` → `vibe`).
pub fn agent_base(cli: &str) -> String {
    cli.rsplit(['/', '\\']).next().unwrap_or(cli).to_lowercase()
}

/// Resolve an agent ID to its configured executable. Agents without an
/// override keep their original ID so normal PATH lookup still applies.
pub fn executable_for_agent(cfg: &TerpConfig, cli: &str) -> String {
    if let Some(executable) = cfg.agent_executables.get(cli) {
        return executable.clone();
    }
    if !cli.contains('/') && !cli.contains('\\') {
        let base = agent_base(cli);
        if let Some(executable) = cfg.agent_executables.get(&base) {
            return executable.clone();
        }
    }
    cli.to_string()
}

/// Extra environment variables configured for an agent (exact ID first, then
/// its base name), sorted by key. Empty when the agent has none.
pub fn env_for_agent(cfg: &TerpConfig, cli: &str) -> Vec<(String, String)> {
    let base = agent_base(cli);
    let Some(map) = cfg.agent_env.get(cli).or_else(|| cfg.agent_env.get(&base)) else {
        return Vec::new();
    };
    let mut out: Vec<(String, String)> = map.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    out.sort();
    out
}

/// User-defined modes for an agent (empty when none were added).
pub fn custom_modes(cfg: &TerpConfig, cli: &str) -> Vec<AgentModeDef> {
    let base = agent_base(cli);
    cfg.agent_modes_custom
        .get(&base)
        .or_else(|| cfg.agent_modes_custom.get(cli))
        .cloned()
        .unwrap_or_default()
}

/// The 8 default agents always shown in Settings → Agent modes.
pub const DEFAULT_AGENTS: [&str; 8] = [
    "claude", "vibe", "codex", "gemini", "opencode", "hermes", "copilot", "pi",
];

/// All agents to show: the 8 defaults followed by any `extra_agents` added by
/// the user (deduplicated, preserving order).
pub fn agent_list(cfg: &TerpConfig) -> Vec<String> {
    let mut out: Vec<String> = DEFAULT_AGENTS.iter().map(|s| s.to_string()).collect();
    for a in cfg.extra_agents.iter().chain(cfg.agent_executables.keys()) {
        let a = agent_base(a);
        if !a.is_empty() && !out.contains(&a) {
            out.push(a);
        }
    }
    out
}

/// All mode choices for an agent: the built-in list plus any user-defined ones.
pub fn mode_choices_for(cfg: &TerpConfig, agent: &str) -> Vec<(String, String)> {
    let base = agent_base(agent);
    let mut out: Vec<(String, String)> = agent_mode_choices()
        .into_iter()
        .find(|(a, _)| *a == base)
        .map(|(_, choices)| {
            choices
                .into_iter()
                .map(|(v, l)| (v.to_string(), l.to_string()))
                .collect()
        })
        .unwrap_or_else(|| vec![("".to_string(), "default".to_string())]);
    for c in custom_modes(cfg, &base) {
        let label = if c.args.trim().is_empty() {
            format!("{} (custom)", c.name)
        } else {
            format!("{} (custom: {})", c.name, c.args.trim())
        };
        out.push((c.name, label));
    }
    out
}

/// CLI arguments implementing the configured mode for an agent (empty when
/// the agent has no configured mode or it is the agent's own default).
/// A mode matching a user-defined mode passes that mode's raw `args`; otherwise
/// the built-in mapping below applies.
pub fn agent_mode_args(cfg: &TerpConfig, cli: &str, mode: Option<&str>) -> Vec<String> {
    let Some(mode) = mode.map(str::trim).filter(|m| !m.is_empty()) else {
        return Vec::new();
    };
    let base = agent_base(cli);
    // User-defined mode first (by name).
    if let Some(def) = custom_modes(cfg, &base)
        .into_iter()
        .find(|d| d.name == mode)
    {
        return split_args(&def.args)
            .unwrap_or_else(|_| def.args.split_whitespace().map(|s| s.to_string()).collect());
    }
    let flag = |args: &[&str]| args.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    match base.as_str() {
        "vibe" => flag(&["--approval-policy", mode]),
        "claude" => flag(&["--permission-mode", mode]),
        "codex" => match mode {
            "full-auto" => flag(&["--full-auto"]),
            "bypass" => flag(&["--dangerously-bypass-approvals-and-sandbox"]),
            other => flag(&["--ask-for-approval", other]),
        },
        "gemini" => flag(&["--approval-mode", mode]),
        "opencode" => match mode {
            "auto" => flag(&["--auto"]),
            _ => Vec::new(),
        },
        "hermes" => match mode {
            "yolo" => flag(&["--yolo"]),
            _ => Vec::new(),
        },
        "copilot" => match mode {
            "plan" => flag(&["--mode", "plan"]),
            "autopilot" => flag(&["--mode", "autopilot"]),
            "assisted" => flag(&["--assisted-approval"]),
            "yolo" => flag(&["--yolo"]),
            _ => Vec::new(),
        },
        "pi" => match mode {
            "approve" => flag(&["--approve"]),
            "read-only" => flag(&["--tools", "read,grep,find,ls"]),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

/// Expand `~/...` in a root key to an absolute path.
pub fn expand_root(key: &str) -> Option<PathBuf> {
    if let Some(rest) = key.strip_prefix("~/") {
        dirs::home_dir().map(|h| h.join(rest))
    } else if key.starts_with('/') {
        Some(PathBuf::from(key))
    } else {
        None
    }
}

pub fn config_text() -> Result<String> {
    let path = config_path()?;
    if path.exists() {
        Ok(std::fs::read_to_string(&path)?)
    } else {
        Ok(toml::to_string_pretty(&default_config())?)
    }
}

pub fn save_config_text(text: &str) -> Result<()> {
    // Validate first.
    let _: TerpConfig = toml::from_str(text).context("invalid TOML")?;
    let _guard = config_lock().lock().unwrap_or_else(|e| e.into_inner());
    write_atomic(&config_path()?, text.as_bytes())
}

#[cfg(test)]
mod mode_tests {
    use super::*;

    #[test]
    fn vibe_smart_approve_default() {
        let cfg = default_config();
        assert_eq!(
            cfg.agent_modes.get("vibe").map(String::as_str),
            Some("smart-approve")
        );
        assert_eq!(
            agent_mode_args(&cfg, "vibe", Some("smart-approve")),
            vec!["--approval-policy".to_string(), "smart-approve".to_string()]
        );
    }

    #[test]
    fn split_args_preserves_quotes_and_escapes() {
        assert_eq!(
            split_args(r#"--system-prompt "be brief" --dir '/My Folder' --flag\ val"#).unwrap(),
            vec![
                "--system-prompt",
                "be brief",
                "--dir",
                "/My Folder",
                "--flag val"
            ]
        );
        assert!(split_args("--msg \"unterminated").is_err());
    }

    #[test]
    fn fresh_config_starts_empty_and_requests_workspace_onboarding() {
        let cfg = default_config();
        assert!(cfg.roots.is_empty());
        assert_eq!(cfg.onboarding_completed, Some(false));
        assert_eq!(cfg.tutorial_completed, Some(false));
        assert!(toml::to_string(&cfg)
            .unwrap()
            .contains("onboarding_completed = false"));
    }

    #[test]
    fn configs_without_an_onboarding_flag_are_left_alone() {
        let cfg: TerpConfig = toml::from_str("").unwrap();
        assert_eq!(cfg.onboarding_completed, None);
        assert_eq!(cfg.tutorial_completed, None);
        assert_eq!(cfg.open_with_agents, None);
    }

    #[test]
    fn open_with_agents_distinguishes_automatic_from_an_empty_list() {
        let automatic: TerpConfig = toml::from_str("").unwrap();
        assert_eq!(automatic.open_with_agents, None);

        let empty: TerpConfig = toml::from_str("open_with_agents = []").unwrap();
        assert_eq!(empty.open_with_agents, Some(Vec::new()));

        let configured: TerpConfig =
            toml::from_str("open_with_agents = [\"vibe\", \"codex\"]").unwrap();
        assert_eq!(
            configured.open_with_agents,
            Some(vec!["vibe".to_string(), "codex".to_string()])
        );
    }

    #[test]
    fn claude_permission_mode_and_default() {
        let cfg = default_config();
        assert_eq!(
            agent_mode_args(&cfg, "claude", Some("acceptEdits")),
            vec!["--permission-mode".to_string(), "acceptEdits".to_string()]
        );
        assert!(agent_mode_args(&cfg, "claude", None).is_empty());
        assert!(agent_mode_args(&cfg, "zsh", Some("smart-approve")).is_empty());
    }

    #[test]
    fn agent_env_resolves_by_id_and_base_and_round_trips() {
        let text = r#"
[agent_env.opencode]
OPENCODE_CLI_CONFIG_CONTENT = '{"tabs":{"mode":"off"}}'
B = "2"
A = "1"
"#;
        let cfg: TerpConfig = toml::from_str(text).unwrap();
        let expected = vec![
            ("A".to_string(), "1".to_string()),
            ("B".to_string(), "2".to_string()),
            (
                "OPENCODE_CLI_CONFIG_CONTENT".to_string(),
                "{\"tabs\":{\"mode\":\"off\"}}".to_string(),
            ),
        ];
        assert_eq!(env_for_agent(&cfg, "opencode"), expected);
        // Base-name match for a full path, like executable overrides.
        assert_eq!(env_for_agent(&cfg, "/opt/homebrew/bin/opencode"), expected);
        assert!(env_for_agent(&cfg, "claude").is_empty());
        let back: TerpConfig = toml::from_str(&toml::to_string(&cfg).unwrap()).unwrap();
        assert_eq!(back.agent_env, cfg.agent_env);
    }

    #[test]
    fn executable_overrides_are_resolved_and_registered_as_agents() {
        let mut cfg = TerpConfig::default();
        cfg.agent_executables
            .insert("my-agent".to_string(), "/opt/my-agent/bin/run".to_string());
        assert_eq!(
            executable_for_agent(&cfg, "my-agent"),
            "/opt/my-agent/bin/run"
        );
        assert_eq!(agent_base("/opt/my-agent/bin/my-agent"), "my-agent");
        assert!(agent_list(&cfg).contains(&"my-agent".to_string()));
    }
}

#[cfg(test)]
mod project_override_tests {
    use super::*;

    fn cfg() -> TerpConfig {
        let mut cfg = TerpConfig::default();
        cfg.roots.insert(
            "~/code".into(),
            RootConfig {
                tracker: Some("github".into()),
                agent: Some("claude".into()),
                team: Some("NER".into()),
                args: Some("--model opus".into()),
            },
        );
        cfg
    }

    #[test]
    fn a_project_without_an_override_follows_its_root() {
        let got = effective_root(&cfg(), Some("~/code"), "/x/api").unwrap();
        assert_eq!(got.tracker.as_deref(), Some("github"));
        assert_eq!(got.agent.as_deref(), Some("claude"));
    }

    #[test]
    fn an_override_replaces_only_what_it_sets() {
        let mut cfg = cfg();
        cfg.projects.insert(
            "/x/api".into(),
            ProjectOverride {
                tracker: Some("linear".into()),
                ..ProjectOverride::default()
            },
        );
        let got = effective_root(&cfg, Some("~/code"), "/x/api").unwrap();
        assert_eq!(got.tracker.as_deref(), Some("linear"));
        assert_eq!(got.agent.as_deref(), Some("claude"));
        assert_eq!(got.team.as_deref(), Some("NER"));
        assert_eq!(got.args.as_deref(), Some("--model opus"));
    }

    #[test]
    fn the_override_covers_the_project_directory_and_not_its_neighbours() {
        let mut cfg = cfg();
        cfg.projects.insert(
            "/x/api".into(),
            ProjectOverride {
                agent: Some("vibe".into()),
                ..ProjectOverride::default()
            },
        );
        let inside = effective_root(&cfg, Some("~/code"), "/x/api/src").unwrap();
        let sibling = effective_root(&cfg, Some("~/code"), "/x/api-docs").unwrap();
        assert_eq!(inside.agent.as_deref(), Some("vibe"));
        assert_eq!(sibling.agent.as_deref(), Some("claude"));
    }

    #[test]
    fn an_override_works_for_a_project_outside_every_root() {
        let mut cfg = cfg();
        cfg.projects.insert(
            "/elsewhere".into(),
            ProjectOverride {
                agent: Some("vibe".into()),
                ..ProjectOverride::default()
            },
        );
        let got = effective_root(&cfg, None, "/elsewhere").unwrap();
        assert_eq!(got.agent.as_deref(), Some("vibe"));
        assert!(effective_root(&cfg, None, "/nowhere").is_none());
    }

    #[test]
    fn overrides_survive_a_round_trip_through_toml() {
        let mut cfg = cfg();
        cfg.projects.insert(
            "/x/api".into(),
            ProjectOverride {
                tracker: Some("linear".into()),
                agent: None,
                args: Some("--fast".into()),
                logo: Some("".into()), // "none — use the agent icon" must survive serialization
            },
        );
        let text = toml::to_string(&cfg).unwrap();
        let back: TerpConfig = toml::from_str(&text).unwrap();
        assert_eq!(back.projects.get("/x/api"), cfg.projects.get("/x/api"));
    }
}
