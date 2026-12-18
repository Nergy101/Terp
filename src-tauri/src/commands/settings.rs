//! Config / settings commands: config text, roots, bookmarks, agent modes,
//! integrations, presets, and opening paths in external apps.
use serde::Serialize;
use tauri::State;

use super::AppState;
use terp_core::{config, procs};

// ---------- Open in external apps ----------

#[tauri::command]
pub async fn open_in_terminal(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    #[cfg(target_os = "macos")]
    {
        // Pass directory as argv to `open -a Terminal` — avoids AppleScript and shell interpolation.
        let status = std::process::Command::new("open")
            .args(["-a", "Terminal", &path])
            .status()
            .map_err(|e| format!("open Terminal: {e}"))?;
        if !status.success() {
            return Err(format!("open Terminal exited with {status}"));
        }
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        if std::process::Command::new("wt")
            .args(["-d", &path])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "/D", &path, "cmd"])
            .spawn()
            .map(drop)
            .map_err(|e| format!("open terminal: {e}"))
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let candidates: &[(&str, &[&str])] = &[
            ("gnome-terminal", &["--working-directory"]),
            ("konsole", &["--workdir"]),
            ("kitty", &["--directory"]),
            ("alacritty", &["--working-directory"]),
            ("x-terminal-emulator", &[]),
            ("xterm", &[]),
        ];
        for (bin, args) in candidates {
            let mut cmd = std::process::Command::new(bin);
            if let Some(flag) = args.first() {
                cmd.args([*flag, &path]);
            } else {
                cmd.current_dir(&path);
            }
            if cmd.spawn().is_ok() {
                return Ok(());
            }
        }
        Err("no supported terminal emulator found on PATH".to_string())
    }
}

/// Show a folder in the system file manager (Finder / Explorer / the desktop's default).
#[tauri::command]
pub async fn reveal_in_file_manager(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).is_dir() {
        return Err(format!("not a directory: {path}"));
    }
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener)
        .arg(&path)
        .spawn()
        .map(drop)
        .map_err(|e| format!("{opener}: {e}"))
}

#[tauri::command]
pub async fn open_in_editor(path: String, editor: Option<String>) -> Result<(), String> {
    let editor = editor.unwrap_or_else(|| "code".to_string());
    let out = std::process::Command::new(&editor)
        .arg(&path)
        .spawn()
        .map_err(|e| format!("spawn {editor}: {e}"))?;
    drop(out);
    Ok(())
}

// ---------- Config text ----------

#[tauri::command]
pub async fn get_config_text() -> Result<String, String> {
    config::config_text().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_config_text(text: String) -> Result<(), String> {
    config::save_config_text(&text).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_config() -> Result<config::TerpConfig, String> {
    config::load_config().map_err(|e| e.to_string())
}

/// Find installed agent executables without starting them. The frontend sends
/// the known catalog; configured and custom-path agents are included automatically.
#[tauri::command]
pub async fn detect_agents(agents: Vec<String>) -> Result<Vec<procs::DetectedAgent>, String> {
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    Ok(procs::detect_agents(&cfg, &agents))
}

/// Set the agents shown in “Open with…” menus. `None` restores the automatic
/// detected/known list; an empty list deliberately shows no agent choices.
#[tauri::command]
pub async fn set_open_with_agents(agents: Option<Vec<String>>) -> Result<(), String> {
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    cfg.open_with_agents = agents.map(|list| {
        let mut normalized: Vec<String> = Vec::new();
        for agent in list {
            let id = config::agent_base(agent.trim());
            if !id.is_empty() && !normalized.contains(&id) {
                normalized.push(id);
            }
        }
        normalized
    });
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Expand a config root key (`~/repos`, `/abs/path`) to its absolute path.
#[tauri::command]
pub async fn expand_root_path(key: String) -> Result<Option<String>, String> {
    Ok(config::expand_root(&key).map(|p| p.display().to_string()))
}

/// Normalize a picked absolute path to a `~/...` key when it's under the home dir,
/// so it merges with the default roots instead of duplicating them.
fn normalize_root_key(path: &str) -> String {
    if let Some(home) = dirs::home_dir() {
        if let Ok(rel) = std::path::Path::new(path).strip_prefix(&home) {
            return format!("~/{}", rel.display());
        }
    }
    path.to_string()
}

/// Finish first-run folder setup, adding any selected roots in one config write.
/// Choosing folders starts the Home tour; skipping setup skips the tour too.
#[tauri::command]
pub async fn complete_onboarding(folders: Vec<String>) -> Result<(), String> {
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    let has_folders = folders.iter().any(|path| !path.trim().is_empty());
    for path in folders {
        let path = path.trim();
        if path.is_empty() {
            continue;
        }
        cfg.roots.entry(normalize_root_key(path)).or_default();
    }
    cfg.onboarding_completed = Some(true);
    cfg.tutorial_completed = Some(if has_folders {
        cfg.tutorial_completed.unwrap_or(false)
    } else {
        true
    });
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Mark the guided Home tour as complete, whether finished or skipped.
#[tauri::command]
pub async fn complete_tutorial() -> Result<(), String> {
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    cfg.onboarding_completed = Some(true);
    cfg.tutorial_completed = Some(true);
    config::save_config(&cfg).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_root(
    path: String,
    tracker: Option<String>,
    agent: Option<String>,
    args: Option<String>,
) -> Result<(), String> {
    let key = normalize_root_key(&path);
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    let mut rc = cfg.roots.remove(&key).unwrap_or_default();
    rc.tracker = tracker.filter(|s| !s.is_empty());
    rc.agent = agent.filter(|s| !s.is_empty());
    rc.args = args.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    cfg.roots.insert(key, rc);
    config::save_config(&cfg).map_err(|e| e.to_string())?;
    Ok(())
}

/// Set (or, with all fields empty, clear) a project's own tracker / agent / args /
/// logo, deviating from its root. `logo` follows the `ProjectOverride::logo`
/// convention: `None` = auto-pick, `Some("")` = no logo (agent icon), else a path.
#[tauri::command]
pub async fn set_project_override(
    path: String,
    tracker: Option<String>,
    agent: Option<String>,
    args: Option<String>,
    logo: Option<String>,
) -> Result<(), String> {
    let clean = |s: Option<String>| s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let over = config::ProjectOverride {
        tracker: clean(tracker),
        agent: clean(agent),
        args: clean(args),
        // `Some("")` ("none — use the agent icon") must survive `clean`, which
        // only strips whitespace-only *paths*; keep it verbatim.
        logo: match logo {
            Some(l) if l.trim().is_empty() => Some(String::new()),
            other => clean(other),
        },
    };
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    if over.is_empty() {
        cfg.projects.remove(&path);
    } else {
        cfg.projects.insert(path, over);
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_root(path: String) -> Result<(), String> {
    let key = normalize_root_key(&path);
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    cfg.roots.remove(&key);
    config::save_config(&cfg).map_err(|e| e.to_string())
}

// ---------- Bookmarks ----------

#[tauri::command]
pub async fn get_bookmarks(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let raw = state
        .db
        .get_kv("bookmarks")
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "[]".to_string());
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

#[tauri::command]
pub async fn set_bookmarks(state: State<'_, AppState>, paths: Vec<String>) -> Result<(), String> {
    let raw = serde_json::to_string(&paths).map_err(|e| e.to_string())?;
    state
        .db
        .set_kv("bookmarks", &raw)
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Agent modes ----------

#[derive(serde::Serialize)]
pub struct AgentModeOption {
    pub value: String,
    pub label: String,
}

#[derive(serde::Serialize)]
pub struct AgentModesInfo {
    pub agent: String,
    pub choices: Vec<AgentModeOption>,
    /// User-defined modes for this agent (name + raw CLI args).
    pub custom: Vec<config::AgentModeDef>,
}

/// Mode choices per coding agent (for the Settings UI): the built-in list
/// (default first) plus any user-defined modes for that agent.
#[tauri::command]
pub async fn agent_mode_choices() -> Result<Vec<AgentModesInfo>, String> {
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    Ok(config::agent_list(&cfg)
        .into_iter()
        .map(|agent| {
            let choices = config::mode_choices_for(&cfg, &agent)
                .into_iter()
                .map(|(value, label)| AgentModeOption { value, label })
                .collect();
            let custom = config::custom_modes(&cfg, &agent);
            AgentModesInfo {
                agent,
                choices,
                custom,
            }
        })
        .collect())
}

/// Add an agent from the extended CLI catalog (awesome-cli-coding-agents) to
/// the Agent modes list / folder agent pickers.
#[tauri::command]
pub async fn add_extra_agent(agent: String, executable: Option<String>) -> Result<(), String> {
    let a = config::agent_base(&agent);
    if a.is_empty() {
        return Err("agent name is required".into());
    }
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    if !config::DEFAULT_AGENTS.contains(&a.as_str()) && !cfg.extra_agents.contains(&a) {
        cfg.extra_agents.push(a.clone());
    }
    if let Some(path) = executable
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
    {
        cfg.agent_executables.insert(a, path);
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Remove an extra agent (back to the 8 defaults).
#[tauri::command]
pub async fn remove_extra_agent(agent: String) -> Result<(), String> {
    let a = config::agent_base(&agent);
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    cfg.extra_agents.retain(|x| x != &a);
    cfg.agent_executables.remove(&a);
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Set or clear the executable used for an agent. This also makes a custom
/// agent available to detection and session spawning.
#[tauri::command]
pub async fn set_agent_executable(agent: String, executable: Option<String>) -> Result<(), String> {
    let a = config::agent_base(&agent);
    if a.is_empty() {
        return Err("agent name is required".into());
    }
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    if let Some(path) = executable
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
    {
        if !config::DEFAULT_AGENTS.contains(&a.as_str()) && !cfg.extra_agents.contains(&a) {
            cfg.extra_agents.push(a.clone());
        }
        cfg.agent_executables.insert(a, path);
    } else {
        cfg.agent_executables.remove(&a);
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Set the default mode for a coding agent (`None`/"" → its own default).
#[tauri::command]
pub async fn set_agent_mode(agent: String, mode: Option<String>) -> Result<(), String> {
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    // `None`/"" → keep the key with an empty value, meaning "the agent's own
    // default" (no mode flag). (A missing key would fall back to built-ins.)
    let v = mode.map(|m| m.trim().to_string()).unwrap_or_default();
    cfg.agent_modes.insert(agent, v);
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Set (or clear, when empty) the extra environment variables for a coding
/// agent's sessions (`[agent_env.<agent>]` in the config).
#[tauri::command]
pub async fn set_agent_env(
    agent: String,
    env: std::collections::HashMap<String, String>,
) -> Result<(), String> {
    let base = config::agent_base(&agent);
    if base.is_empty() {
        return Err("agent is required".into());
    }
    for (key, value) in &env {
        if key.trim().is_empty() || key.contains('=') || key.contains('\0') {
            return Err(format!("invalid environment variable name {key:?}"));
        }
        if value.contains('\0') {
            return Err(format!("value for {key} contains a NUL byte"));
        }
    }
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    if env.is_empty() {
        cfg.agent_env.remove(&base);
        cfg.agent_env.remove(&agent);
    } else {
        cfg.agent_env.insert(base, env);
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Add (or replace) a user-defined mode for a coding agent: a `name` shown in
/// Settings and the raw CLI `args` passed to the agent when that mode is on.
#[tauri::command]
pub async fn add_agent_mode(agent: String, name: String, args: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("mode name is required".into());
    }
    let base = config::agent_base(&agent);
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    let list = cfg.agent_modes_custom.entry(base).or_default();
    if let Some(existing) = list.iter_mut().find(|m| m.name == name) {
        existing.args = args.trim().to_string();
    } else {
        list.push(config::AgentModeDef {
            name,
            args: args.trim().to_string(),
        });
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

/// Remove a user-defined mode. If it was the selected mode for that agent,
/// fall back to the agent's own default.
#[tauri::command]
pub async fn remove_agent_mode(agent: String, name: String) -> Result<(), String> {
    let base = config::agent_base(&agent);
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    if let Some(list) = cfg.agent_modes_custom.get_mut(&base) {
        list.retain(|m| m.name != name);
        if list.is_empty() {
            cfg.agent_modes_custom.remove(&base);
        }
    }
    if cfg.agent_modes.get(&base).map(String::as_str) == Some(name.as_str()) {
        cfg.agent_modes.insert(base, String::new());
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_integration(name: String, enabled: bool) -> Result<(), String> {
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    match name.as_str() {
        "swrm" => cfg.integrations.swrm = enabled,
        other => return Err(format!("unknown integration: {other}")),
    }
    config::save_config(&cfg).map_err(|e| e.to_string())
}

// ---------- Command presets ----------

/// A user-pinned command for a project (Home → Quick actions).
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct CommandPreset {
    pub id: String,
    /// The project directory, or the folder (workspace root) when `scope` is "folder".
    pub project: String,
    pub label: String,
    /// Shell command, or the prompt text when `kind` is "prompt".
    pub command: String,
    /// "command" (default) runs in a shell; "prompt" starts an agent CLI with the text as its prompt.
    #[serde(default)]
    pub kind: Option<String>,
    /// Agent CLI for prompts (default: the folder's configured agent).
    #[serde(default)]
    pub agent: Option<String>,
    /// "project" (default) or "folder": the whole folder, i.e. every project in a workspace root.
    #[serde(default)]
    pub scope: Option<String>,
}

#[tauri::command]
pub async fn list_presets(state: State<'_, AppState>) -> Result<Vec<CommandPreset>, String> {
    let raw = state
        .db
        .get_kv("presets")
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "[]".to_string());
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

#[tauri::command]
pub async fn set_presets(
    state: State<'_, AppState>,
    presets: Vec<CommandPreset>,
) -> Result<(), String> {
    let raw = serde_json::to_string(&presets).map_err(|e| e.to_string())?;
    state
        .db
        .set_kv("presets", &raw)
        .map_err(|e| e.to_string())?;
    Ok(())
}
