//! Starting sessions: agent tasks, planning, free-form prompts, resume. Shared by the app and the CLI.
use crate::{
    common::{
        agent_mode_args, planning_prompt, record_history_with_config, repo_state_summary,
        root_key_for, summarize_goal,
    },
    config, conversations, git, prs, Core,
};

#[derive(serde::Serialize)]
pub struct AgentTaskResult {
    pub session_id: u64,
    pub agent: String,
    pub cwd: String,
    pub prompt: String,
}

#[derive(serde::Serialize)]
pub struct PlanWorkResult {
    pub session_id: u64,
    pub agent: String,
    pub cwd: String,
    pub prompt: String,
}

/// Build CLI args: folder/mode flags first, then `--` if a positional prompt starts with `-`.
fn build_prompt_args(
    cfg: &config::TerpConfig,
    agent: &str,
    folder_args: Option<&str>,
    prompt: &str,
) -> Result<Vec<String>, String> {
    let mut args = match folder_args {
        Some(raw) if !raw.trim().is_empty() => config::split_args(raw)?,
        _ => Vec::new(),
    };
    let mode_flags = agent_mode_args(cfg, agent, &args);
    if !mode_flags.is_empty() {
        let mut combined = mode_flags;
        combined.extend(args);
        args = combined;
    }
    if prompt.starts_with('-') {
        args.push("--".to_string());
    }
    args.push(prompt.to_string());
    Ok(args)
}

fn spawn_recorded_agent(
    core: &Core,
    cfg: &config::TerpConfig,
    agent: &str,
    cwd: &str,
    args: &[String],
    goal: Option<String>,
) -> Result<u64, String> {
    record_history_with_config(&core.db, Some(cfg), agent, cwd, goal.as_deref(), args);
    core.procs
        .spawn_with_goal_with_config(core.sink.clone(), cfg, agent, cwd, args, goal)
        .map_err(|e| e.to_string())
}

/// Spawn an interactive agent session in `cwd` with a task prompt. The
/// configured per-folder agent CLI is used unless `agent` overrides it; the
/// folder's extra CLI args only apply when using that folder's own agent.
/// `kind` selects the task:
///   - "ask":          ask the user clarifying questions about the repo state and what to do next
///   - "decide":       decide and clean up the repo state itself (no questions, act)
pub fn agent_task(
    core: &Core,
    cwd: String,
    kind: String,
    root_key: Option<String>,
    context: Option<String>,
    agent: Option<String>,
) -> Result<AgentTaskResult, String> {
    let repo = std::path::PathBuf::from(&cwd);
    if !repo.is_dir() {
        return Err(format!("not a directory: {cwd}"));
    }
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let root_key = root_key
        .filter(|k| cfg.roots.contains_key(k))
        .or_else(|| root_key_for(&cwd));
    let root = config::effective_root(&cfg, root_key.as_deref(), &cwd);
    let folder_agent = root.as_ref().and_then(|r| r.agent.clone());
    let agent = agent
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty())
        .or_else(|| folder_agent.clone())
        .unwrap_or_else(|| "claude".to_string());
    let folder_args = if folder_agent.as_deref() == Some(agent.as_str()) {
        root.as_ref().and_then(|r| r.args.as_deref())
    } else {
        None
    };

    // When cwd is a workspace folder root (not itself a git repo) — e.g. the
    // worktrees review runs in ~/code — there is no single repo state to
    // summarise; fall back to a plain note and a display name.
    let info = git::scan_project(&repo, &repo).ok();
    let summary = info
        .as_ref()
        .map(|i| repo_state_summary(&repo, i))
        .unwrap_or_else(|| {
            "(not a git repository itself — a folder containing projects)".to_string()
        });
    let display_name = info.as_ref().map(|i| i.name.clone()).unwrap_or_else(|| {
        std::path::Path::new(&cwd)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| cwd.clone())
    });

    let prompt = match kind.as_str() {
        "ask" => format!(
            "You are helping me tidy up the git repository at {cwd}.\n\nCurrent state:\n{summary}\n\nBefore touching anything, ask me clarifying questions about this state and what you should do next — e.g. whether uncommitted changes are intentional, what a good commit message / split would be, whether to push or pull, and anything else you are unsure about. Then propose a concrete sequence of steps and what to do. Do NOT modify files, commit, push or pull until I confirm."
        ),
        "decide" => format!(
            "You are helping me tidy up the git repository at {cwd}. Decide what to do and clean it up yourself, end to end.\n\nCurrent state:\n{summary}\n\nDo what a careful maintainer would: inspect the uncommitted changes, commit them with sensible message(s) (grouping unrelated changes if appropriate), sync with upstream (pull --rebase / merge only if it is safe — never force-push, never reset or discard my work), push if ahead, and leave the repo in a clean, synced state. Use the repo's conventions and history to pick commit messages. If a change looks like leftover scratch/debug work you are unsure about, make a safe call and explain it in the final summary instead of asking me. Report what you did at the end."
        ),
        "worktrees" => {
            // All worktrees (this repo + the others that share its root, if any),
            // with their branch, dirtiness, whether the branch is merged, and
            // how old the last commit is — enough for the agent to judge.
            let mut rows: Vec<String> = Vec::new();
            let mut list: Vec<(std::path::PathBuf, git::WorktreeInfo)> = Vec::new();
            if let Ok(trees) = git::list_worktrees(&repo) {
                for t in trees {
                    list.push((repo.clone(), t));
                }
            }
            for t in &list {
                let wt = &t.1;
                let wp = std::path::Path::new(&wt.path);
                let is_main = wp == repo.as_path();
                let last = git::run_op(wp, &["log", "-1", "--format=%cr|%s"]).unwrap_or_default();
                let merged = if wt.branch.is_empty() || is_main {
                    String::new()
                } else {
                    // Is the branch fully merged into the main worktree's HEAD?
                    match git::run_op(&repo, &["-C", &repo.to_string_lossy(), "branch", "--merged", "HEAD"]) {
                        Ok(o) if o.lines().any(|l| l.trim().trim_start_matches('*').trim() == wt.branch) => {
                            " [branch merged into current HEAD]".to_string()
                        }
                        _ => String::new(),
                    }
                };
                rows.push(format!(
                    "- {}{} — branch `{}`{}{}{}\n  last commit: {}\n  path: {}",
                    wt.path,
                    if is_main { " (main checkout)" } else { "" },
                    if wt.branch.is_empty() { "(detached)" } else { &wt.branch },
                    if wt.dirty { " — DIRTY (uncommitted changes)" } else { " — clean" },
                    merged,
                    if wt.head.is_empty() { String::new() } else { format!(" — head {}", wt.head) },
                    if last.is_empty() { "(no commits)" } else { &last },
                    wt.path
                ));
            }
            format!(
                "You are helping me tidy up git worktrees across the repositories under {cwd}.\n\nWorktrees found:\n{}\n\nInspect them (branches, whether they still have unmerged commits, last activity, whether anything dirty would be lost). Propose which worktrees to REMOVE (outdated: stale, merged, abandoned) and which to KEEP, with one-line reasons. Then list the exact `git worktree remove <path>` (and `git branch -d <branch>`) commands you would run, per worktree. Do NOT actually remove anything yet — wait for my go-ahead.",
                rows.join("\n")
            )
        }
        "prs" => {
            format!(
                "You are helping me get pull requests merged across the repositories under {cwd}."
            )
        }
        other => return Err(format!("unknown agent task kind: {other}")),
    };
    let mut prompt = prompt;
    if let Some(extra_ctx) = context.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        if kind == "decide" {
            prompt
                .push_str("\n\nHere are the repositories under this folder that need attention:\n");
            prompt.push_str(extra_ctx);
            prompt.push_str("\n\nGo through each of these repositories, one by one (cd into it): inspect the uncommitted changes / ahead / behind state and clean it up the same careful way — commit with sensible message(s), sync with upstream if safe (never force-push, never reset or discard work), push if ahead — and leave it clean and synced. Skip any repository that is already clean and in sync. Report what you did per repository at the end.");
        } else if kind == "prs" {
            prompt.push_str("\n\nPull requests to fix:\n");
            prompt.push_str(extra_ctx);
            prompt.push_str(prs::FIX_PRS_GUIDANCE);
        } else {
            prompt.push_str("\n\nContext from Terp (worktrees across all projects):\n");
            prompt.push_str(extra_ctx);
            prompt.push_str("\n\nInspect the actual repositories/worktrees before deciding. Propose which to REMOVE (outdated) and which to KEEP, with one-line reasons, and list the exact commands per worktree. Do not remove anything yet — wait for my go-ahead.");
        }
    }

    let args = build_prompt_args(&cfg, &agent, folder_args, &prompt)?;
    let goal = Some(match kind.as_str() {
        "ask" => format!("ask agent about {}", display_name),
        "decide" => format!("clean up {}", display_name),
        "worktrees" => format!("which worktrees to remove ({})", display_name),
        "prs" => format!("fix pull requests ({})", display_name),
        _ => format!("agent task ({})", display_name),
    });
    let session_id = spawn_recorded_agent(core, &cfg, &agent, &cwd, &args, goal)?;

    Ok(AgentTaskResult {
        session_id,
        agent,
        cwd,
        prompt,
    })
}

/// Options for [`run_agent_prompt_with`]: explicit agent/mode/extra args on top
/// of the folder defaults.
#[derive(Debug, Clone, Default)]
pub struct PromptSpawnOpts {
    pub agent: Option<String>,
    /// Agent-mode override name; `None` = the configured default mode for the agent.
    pub mode: Option<String>,
    /// Extra CLI args (already split), appended after the folder's own args.
    pub extra_args: Vec<String>,
    pub goal: Option<String>,
}

/// Build the full argv for a prompt session: folder args + extra args, the
/// applicable mode flags first, then the prompt (with the `--` guard).
pub(crate) fn build_step_args(
    cfg: &config::TerpConfig,
    agent: &str,
    folder_args: Option<&str>,
    extra: &[String],
    mode: Option<&str>,
    prompt: &str,
) -> Result<Vec<String>, String> {
    let mut args: Vec<String> = match folder_args {
        Some(raw) if !raw.trim().is_empty() => config::split_args(raw)?,
        _ => Vec::new(),
    };
    args.extend(extra.iter().cloned());
    let mode_flags = match mode {
        Some(m) if !m.trim().is_empty() && m != "default" => {
            config::agent_mode_args(cfg, agent, Some(m))
        }
        _ => crate::common::agent_mode_args(cfg, agent, &args),
    };
    let dup = mode_flags.iter().any(|f| {
        f.starts_with("--")
            && args
                .iter()
                .any(|a| a == f || a.starts_with(&format!("{f}=")))
    });
    if !dup {
        let mut combined = mode_flags;
        combined.extend(args);
        args = combined;
    }
    if prompt.starts_with('-') {
        args.push("--".to_string());
    }
    args.push(prompt.to_string());
    Ok(args)
}

/// Spawn an already-built argv, pinning a fresh conversation id for agents that
/// support it (claude/vibe) so a later restart can resume exactly this session.
pub(crate) fn spawn_pinned(
    core: &Core,
    cfg: &config::TerpConfig,
    agent: &str,
    cwd: &str,
    args: &[String],
    goal: Option<String>,
) -> Result<u64, String> {
    let mut args: Vec<String> = args.to_vec();
    let conversation_id = conversations::can_pin(agent, &args).then(conversations::new_id);
    if let Some(id) = &conversation_id {
        args.extend(conversations::pin_args(id));
    }
    let session = spawn_recorded_agent(core, cfg, agent, cwd, &args, goal)?;
    core.procs.set_conversation_id(session, conversation_id);
    Ok(session)
}

/// Start an agent CLI in `cwd` with a free-form prompt (Home → Quick actions).
/// `agent` defaults to the folder's configured agent. The folder's extra CLI args
/// (e.g. `--model opus`) only apply when the agent is that folder's own agent.
pub fn run_agent_prompt(
    core: &Core,
    cwd: String,
    prompt: String,
    agent: Option<String>,
    goal: Option<String>,
) -> Result<AgentTaskResult, String> {
    run_agent_prompt_with(
        core,
        cwd,
        prompt,
        PromptSpawnOpts {
            agent,
            goal,
            ..PromptSpawnOpts::default()
        },
    )
}

/// [`run_agent_prompt`] with explicit mode/extra-args control (workflow steps).
pub fn run_agent_prompt_with(
    core: &Core,
    cwd: String,
    prompt: String,
    opts: PromptSpawnOpts,
) -> Result<AgentTaskResult, String> {
    if !std::path::Path::new(&cwd).is_dir() {
        return Err(format!("not a directory: {cwd}"));
    }
    if prompt.trim().is_empty() {
        return Err("the prompt is empty".to_string());
    }
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let root = config::effective_root(&cfg, root_key_for(&cwd).as_deref(), &cwd);
    let folder_agent = root.as_ref().and_then(|r| r.agent.clone());
    let agent = opts
        .agent
        .filter(|a| !a.trim().is_empty())
        .or_else(|| folder_agent.clone())
        .unwrap_or_else(|| "claude".to_string());

    let folder_args = if folder_agent.as_deref() == Some(agent.as_str()) {
        root.as_ref().and_then(|r| r.args.as_deref())
    } else {
        None
    };
    let args = build_step_args(
        &cfg,
        &agent,
        folder_args,
        &opts.extra_args,
        opts.mode.as_deref(),
        &prompt,
    )?;

    let goal = opts
        .goal
        .filter(|g| !g.trim().is_empty())
        .unwrap_or_else(|| summarize_goal(&prompt));
    let session_id = spawn_pinned(core, &cfg, &agent, &cwd, &args, Some(goal))?;
    Ok(AgentTaskResult {
        session_id,
        agent,
        cwd,
        prompt,
    })
}

/// Start a planning session: spawn the root's configured agent CLI in the
/// project directory with a planning-mode prompt. The interactive session
/// shows up in the Transcript tab (session://output/<id>).
pub fn plan_work(
    core: &Core,
    repo_path: String,
    prompt: String,
    ticket: Option<String>,
    root_key: Option<String>,
) -> Result<PlanWorkResult, String> {
    let path = std::path::Path::new(&repo_path);
    if !path.is_dir() {
        return Err(format!("not a directory: {repo_path}"));
    }
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    // Ticket flow passes the root key explicitly: the planning session runs in
    // a worktree, which sits outside the configured root directory.
    let root_key = root_key
        .filter(|k| cfg.roots.contains_key(k))
        .or_else(|| root_key_for(&repo_path));
    let root = config::effective_root(&cfg, root_key.as_deref(), &repo_path);
    let agent = root
        .as_ref()
        .and_then(|r| r.agent.clone())
        .unwrap_or_else(|| "claude".to_string());

    let full_prompt = planning_prompt(&repo_path, &prompt, ticket.as_deref());
    let args = build_prompt_args(
        &cfg,
        &agent,
        root.as_ref().and_then(|r| r.args.as_deref()),
        &full_prompt,
    )?;
    let goal = Some(summarize_goal(&prompt));
    let session_id = spawn_recorded_agent(core, &cfg, &agent, &repo_path, &args, goal)?;
    Ok(PlanWorkResult {
        session_id,
        agent,
        cwd: repo_path,
        prompt: full_prompt,
    })
}

pub fn spawn_agent(
    core: &Core,
    cli: String,
    cwd: String,
    args: Vec<String>,
    goal: Option<String>,
) -> Result<u64, String> {
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    spawn_agent_with_config(core, &cfg, cli, cwd, args, goal)
}

fn spawn_agent_with_config(
    core: &Core,
    cfg: &config::TerpConfig,
    cli: String,
    cwd: String,
    args: Vec<String>,
    goal: Option<String>,
) -> Result<u64, String> {
    // If no explicit goal, derive a title from the first positional prompt arg.
    let goal = goal.or_else(|| {
        args.iter()
            .find(|a| !a.starts_with('-'))
            .map(|a| summarize_goal(a))
    });
    // Per-agent default mode (e.g. vibe → --approval-policy smart-approve).
    let mut args = {
        let mut v = agent_mode_args(cfg, &cli, &args);
        v.extend(args);
        v
    };
    // A fresh Claude or Vibe conversation gets a known id, so restoring resumes exactly it.
    let conversation_id = conversations::can_pin(&cli, &args).then(conversations::new_id);
    if let Some(id) = &conversation_id {
        args.extend(conversations::pin_args(id));
    }
    let session = spawn_recorded_agent(core, cfg, &cli, &cwd, &args, goal)?;
    core.procs.set_conversation_id(session, conversation_id);
    Ok(session)
}

fn preserve_model(cli: &str, args: &mut Vec<String>, model: Option<String>) {
    if let Some(model) = model {
        if crate::foreground::model_from_args(cli, args).is_none() {
            let mut with_model = vec!["--model".to_string(), model];
            with_model.append(args);
            *args = with_model;
        }
    }
}

/// Bring back one specific conversation (`claude`/`vibe`/`hermes --resume <id>`, `opencode --session <id>`).
/// Fails when that conversation is missing from the agent's store, so the caller can fall back.
pub fn resume_conversation(
    core: &Core,
    cli: String,
    cwd: String,
    conversation_id: String,
    model: Option<String>,
) -> Result<u64, String> {
    let Some(resume) = conversations::resume_args_for(&cli, &conversation_id) else {
        return Err("no conversation to resume".into());
    };
    if !conversations::can_resume_for(&cli, &cwd, &conversation_id) {
        return Err("no conversation to resume".into());
    }
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let mut args = agent_mode_args(&cfg, &cli, &resume);
    args.extend(resume);
    preserve_model(&cli, &mut args, model);
    let goal = Some(format!("resumed {cli}"));
    let session = spawn_recorded_agent(core, &cfg, &cli, &cwd, &args, goal)?;
    core.procs
        .set_conversation_id(session, Some(conversation_id));
    Ok(session)
}

/// Resume (or fork) the most recent agent conversation in `cwd`.
/// Reopen uses `<cli> --continue`; fork adds `--fork-session` (claude only —
/// other CLIs fall back to a plain continue).
pub fn resume_session(
    core: &Core,
    cli: String,
    cwd: String,
    fork: bool,
    model: Option<String>,
) -> Result<u64, String> {
    let path = std::path::Path::new(&cwd);
    if !path.is_dir() {
        return Err(format!("not a directory: {cwd}"));
    }
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let mut args: Vec<String> = vec!["--continue".into()];
    if fork && conversations::is_claude(&cli) {
        args.push("--fork-session".into());
    }
    // Per-agent default mode applies to resumed sessions too.
    let mut args = {
        let mut v = agent_mode_args(&cfg, &cli, &args);
        v.extend(args);
        v
    };
    preserve_model(&cli, &mut args, model);
    let goal = Some(if fork {
        format!("fork of last {cli}")
    } else {
        format!("resumed {cli}")
    });
    spawn_recorded_agent(core, &cfg, &cli, &cwd, &args, goal)
}

// ---- spawning on behalf of the CLI -------------------------------------------------------------

/// What `terp new` asks for. Everything is validated before anything runs.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct SpawnRequest {
    /// A configured agent, or `shell` for the user's login shell.
    pub agent: String,
    pub cwd: String,
    /// Create this branch as a new worktree next to the repo and run there.
    #[serde(default)]
    pub worktree: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub goal: Option<String>,
    /// Extra arguments for the agent, passed as a vector (never through a shell).
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SpawnResult {
    pub id: u64,
    pub agent: String,
    pub cwd: String,
}

/// The folder as a canonical path, if it exists and sits inside a configured root or a known project.
pub(crate) fn allowed_dir(
    core: &Core,
    cfg: &config::TerpConfig,
    cwd: &str,
) -> Result<std::path::PathBuf, String> {
    let dir = std::path::Path::new(cwd)
        .canonicalize()
        .map_err(|_| format!("not a directory: {cwd}"))?;
    if !dir.is_dir() {
        return Err(format!("not a directory: {cwd}"));
    }
    let in_root = cfg
        .roots
        .keys()
        .filter_map(|key| config::expand_root(key))
        .filter_map(|root| root.canonicalize().ok())
        .any(|root| dir.starts_with(root));
    let in_project = || {
        core.db.all_projects().unwrap_or_default().iter().any(|p| {
            std::path::Path::new(&p.path)
                .canonicalize()
                .is_ok_and(|project| dir.starts_with(project))
        })
    };
    if in_root || in_project() {
        Ok(dir)
    } else {
        Err(format!(
            "{cwd} is outside your configured folders; add it in Terp → Settings first"
        ))
    }
}

/// Only configured agents (and the login shell) may be started; returns the program to run.
pub(crate) fn allowed_agent(cfg: &config::TerpConfig, agent: &str) -> Result<String, String> {
    if agent == "shell" {
        return Ok("zsh".to_string()); // resolved to the login shell by Procs
    }
    let base = config::agent_base(agent);
    if config::agent_list(cfg).contains(&base) && base == agent {
        Ok(base)
    } else {
        Err(format!(
            "unknown agent {agent:?}; configured agents: {}",
            config::agent_list(cfg).join(", ")
        ))
    }
}

/// Start a session for the CLI: configured agent only, folder inside your roots, optional new worktree.
pub fn spawn(core: &Core, request: SpawnRequest) -> Result<SpawnResult, String> {
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    spawn_with_config(core, &cfg, request)
}

/// [`spawn`] with an explicit configuration (tests, and callers that already loaded it).
pub fn spawn_with_config(
    core: &Core,
    cfg: &config::TerpConfig,
    request: SpawnRequest,
) -> Result<SpawnResult, String> {
    let cfg = cfg.clone();
    let program = allowed_agent(&cfg, &request.agent)?;
    let mut dir = allowed_dir(core, &cfg, &request.cwd)?;
    if let Some(branch) = request.worktree.as_deref() {
        dir = crate::worktrees::create(&dir, branch)?;
    }
    if request.args.iter().any(|a| a.contains('\0')) {
        return Err("arguments cannot contain NUL".to_string());
    }
    let mut args: Vec<String> = if request.agent == "shell" {
        vec!["-l".to_string()]
    } else {
        config::agent_mode_args(&cfg, &program, request.mode.as_deref())
    };
    args.extend(request.args);
    let cwd = dir.to_string_lossy().into_owned();
    let id = spawn_agent_with_config(core, &cfg, program.clone(), cwd.clone(), args, request.goal)?;
    Ok(SpawnResult {
        id,
        agent: request.agent,
        cwd,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_prompt_args_handles_quotes_and_leading_dashes() {
        let cfg = config::default_config();
        let args = build_prompt_args(
            &cfg,
            "claude",
            Some(r#"--system-prompt "stay concise""#),
            "- fix login bug",
        )
        .unwrap();
        assert_eq!(
            args,
            vec!["--system-prompt", "stay concise", "--", "- fix login bug"]
        );
    }

    #[test]
    fn only_configured_agents_and_the_shell_may_start() {
        let cfg = config::default_config();
        assert_eq!(allowed_agent(&cfg, "claude").unwrap(), "claude");
        assert_eq!(allowed_agent(&cfg, "shell").unwrap(), "zsh");
        for bad in [
            "rm",
            "/bin/sh",
            "claude --dangerously-skip-permissions",
            "bash",
            "",
        ] {
            assert!(allowed_agent(&cfg, bad).is_err(), "{bad:?}");
        }
    }
}
