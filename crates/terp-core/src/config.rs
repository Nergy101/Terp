//! Terp configuration — `~/.terp/config.toml`
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TerpConfig {
    #[serde(default)]
    pub roots: HashMap<String, RootConfig>,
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
    /// User-added modes per coding agent, on top of the built-in list:
    /// `[[agent_modes_custom.vibe]] name = "think hard" args = "--thinking high"`.
    /// Selecting such a mode stores its `name` in `agent_modes.<agent>`.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub agent_modes_custom: HashMap<String, Vec<AgentModeDef>>,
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
            // Migration: older configs predate `agent_modes` — materialize the
            // built-in defaults (vibe → smart-approve) so they take effect.
            if cfg.agent_modes.is_empty() {
                cfg.agent_modes = default_agent_modes();
                let _ = save_config(&cfg);
            }
            Ok(cfg)
        }
        Err(e) => {
            eprintln!("[terp] config parse error, using defaults: {e}");
            std::fs::write(
                path.with_extension("toml.broken"),
                std::fs::read_to_string(&path).unwrap_or_default(),
            )
            .ok();
            Ok(default_config())
        }
    }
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
    let dir = terp_dir()?;
    std::fs::create_dir_all(&dir)?;
    let path = config_path()?;
    let text = toml::to_string_pretty(cfg)?;
    std::fs::write(&path, text)?;
    Ok(())
}

/// Sensible defaults matching the handover: ~/repos → ADO + claude, ~/code → Linear + vibe.
pub fn default_config() -> TerpConfig {
    let mut roots = HashMap::new();
    roots.insert(
        "~/repos".to_string(),
        RootConfig {
            tracker: Some("azure-devops".into()),
            agent: Some("claude".into()),
            team: None,
            args: None,
        },
    );
    roots.insert(
        "~/code".to_string(),
        RootConfig {
            tracker: Some("linear".into()),
            agent: Some("vibe".into()),
            team: Some("NER".into()),
            args: None,
        },
    );
    TerpConfig {
        roots,
        integrations: Integrations::default(),
        trackers: Trackers::default(),
        agent_modes: default_agent_modes(),
        agent_modes_custom: HashMap::new(),
        extra_agents: Vec::new(),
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
    let base = cli.rsplit('/').next().unwrap_or(cli).to_lowercase();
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
    cli.rsplit('/').next().unwrap_or(cli).to_lowercase()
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
    for a in &cfg.extra_agents {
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
        return def.args.split_whitespace().map(|s| s.to_string()).collect();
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
    let dir = terp_dir()?;
    std::fs::create_dir_all(&dir)?;
    std::fs::write(config_path()?, text)?;
    Ok(())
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
    fn claude_permission_mode_and_default() {
        let cfg = default_config();
        assert_eq!(
            agent_mode_args(&cfg, "claude", Some("acceptEdits")),
            vec!["--permission-mode".to_string(), "acceptEdits".to_string()]
        );
        assert!(agent_mode_args(&cfg, "claude", None).is_empty());
        assert!(agent_mode_args(&cfg, "zsh", Some("smart-approve")).is_empty());
    }
}
