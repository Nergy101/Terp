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

/// Spawn an interactive agent session in `cwd` with a task prompt. The
/// configured per-folder agent CLI is used (plus its extra CLI args).
/// `kind` selects the task:
///   - "ask":          ask the user clarifying questions about the repo state and what to do next
///   - "decide":       decide and clean up the repo state itself (no questions, act)
pub fn agent_task(
    core: &Core,
    cwd: String,
    kind: String,
    root_key: Option<String>,
    context: Option<String>,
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
    let agent = root
        .as_ref()
        .and_then(|r| r.agent.clone())
        .unwrap_or_else(|| "claude".to_string());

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
        cwd.trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or(&cwd)
            .to_string()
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

    let extra: Vec<String> = root
        .as_ref()
        .and_then(|r| r.args.clone())
        .map(|a| a.split_whitespace().map(|s| s.to_string()).collect())
        .unwrap_or_default();
    let mut args: Vec<String> = extra;
    // Per-agent default mode unless the folder's extra args override it.
    {
        let mode_flags = agent_mode_args(&cfg, &agent, &args);
        if !mode_flags.is_empty() {
            let mut v = mode_flags;
            v.extend(args);
            args = v;
        }
    }
    // Take the prompt from stdin? No: interactive agent CLIs accept it as a positional arg.
    args.push(prompt.clone());
    let goal = Some(match kind.as_str() {
        "ask" => format!("ask agent about {}", display_name),
        "decide" => format!("clean up {}", display_name),
        "worktrees" => format!("which worktrees to remove ({})", display_name),
        "prs" => format!("fix pull requests ({})", display_name),
        _ => format!("agent task ({})", display_name),
    });
    record_history_with_config(&core.db, Some(&cfg), &agent, &cwd, goal.as_deref(), &args);
    let session_id = core
        .procs
        .spawn_with_goal_with_config(core.sink.clone(), &cfg, &agent, &cwd, &args, goal)
        .map_err(|e| e.to_string())?;

    Ok(AgentTaskResult {
        session_id,
        agent,
        cwd,
        prompt,
    })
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
    if !std::path::Path::new(&cwd).is_dir() {
        return Err(format!("not a directory: {cwd}"));
    }
    if prompt.trim().is_empty() {
        return Err("the prompt is empty".to_string());
    }
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let root = config::effective_root(&cfg, root_key_for(&cwd).as_deref(), &cwd);
    let folder_agent = root.as_ref().and_then(|r| r.agent.clone());
    let agent = agent
        .filter(|a| !a.trim().is_empty())
        .or_else(|| folder_agent.clone())
        .unwrap_or_else(|| "claude".to_string());

    let mut args: Vec<String> = if folder_agent.as_deref() == Some(agent.as_str()) {
        root.and_then(|r| r.args)
            .map(|a| a.split_whitespace().map(str::to_string).collect())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let mode_flags = agent_mode_args(&cfg, &agent, &args);
    if !mode_flags.is_empty() {
        let mut v = mode_flags;
        v.extend(args);
        args = v;
    }
    args.push(prompt.clone());

    let goal = goal
        .filter(|g| !g.trim().is_empty())
        .unwrap_or_else(|| summarize_goal(&prompt));
    record_history_with_config(&core.db, Some(&cfg), &agent, &cwd, Some(&goal), &args);
    let session_id = core
        .procs
        .spawn_with_goal_with_config(core.sink.clone(), &cfg, &agent, &cwd, &args, Some(goal))
        .map_err(|e| e.to_string())?;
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
    // Interactive agent CLIs take the initial prompt as a positional arg.
    // Per-folder extra CLI args (e.g. `--model opus`) go before the prompt.
    let extra: Vec<String> = root
        .as_ref()
        .and_then(|r| r.args.clone())
        .map(|a| a.split_whitespace().map(|s| s.to_string()).collect())
        .unwrap_or_default();
    let mut args: Vec<String> = extra;
    {
        let mode_flags = agent_mode_args(&cfg, &agent, &args);
        if !mode_flags.is_empty() {
            let mut v = mode_flags;
            v.extend(args);
            args = v;
        }
    }
    args.push(full_prompt.clone());
    let goal = Some(summarize_goal(&prompt));
    record_history_with_config(
        &core.db,
        Some(&cfg),
        &agent,
        &repo_path,
        goal.as_deref(),
        &args,
    );
    let session_id = core
        .procs
        .spawn_with_goal_with_config(core.sink.clone(), &cfg, &agent, &repo_path, &args, goal)
        .map_err(|e| e.to_string())?;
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
    let cfg = config::load_config().unwrap_or_default();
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
    let _ = &mut args;
    // A fresh Claude conversation gets a known id, so restoring this session resumes exactly it.
    let conversation_id = conversations::can_pin(&cli, &args).then(conversations::new_id);
    if let Some(id) = &conversation_id {
        args.extend(conversations::pin_args(id));
    }
    record_history_with_config(&core.db, Some(cfg), &cli, &cwd, goal.as_deref(), &args);
    let session = core
        .procs
        .spawn_with_goal_with_config(core.sink.clone(), cfg, &cli, &cwd, &args, goal)
        .map_err(|e| e.to_string())?;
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

/// Bring back one specific Claude conversation (`claude --resume <id>`). Fails when that
/// conversation has no transcript (nothing was said in it), so the caller can start fresh instead.
pub fn resume_conversation(
    core: &Core,
    cli: String,
    cwd: String,
    conversation_id: String,
    model: Option<String>,
) -> Result<u64, String> {
    if !conversations::is_claude(&cli) || !conversations::can_resume(&cwd, &conversation_id) {
        return Err("no conversation to resume".into());
    }
    let cfg = config::load_config().unwrap_or_default();
    let resume = conversations::resume_args(&conversation_id);
    let mut args = agent_mode_args(&cfg, &cli, &resume);
    args.extend(resume);
    preserve_model(&cli, &mut args, model);
    let goal = Some(format!("resumed {cli}"));
    record_history_with_config(&core.db, Some(&cfg), &cli, &cwd, goal.as_deref(), &args);
    let session = core
        .procs
        .spawn_with_goal_with_config(core.sink.clone(), &cfg, &cli, &cwd, &args, goal)
        .map_err(|e| e.to_string())?;
    core.procs
        .set_conversation_id(session, Some(conversation_id));
    Ok(session)
}

/// Resume (or fork) the most recent agent conversation in `cwd`.
/// Reopen uses `<cli> --continue`; fork adds `--fork-session` (claude only —
/// vibe falls back to a plain continue).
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
    let cfg = config::load_config().unwrap_or_default();
    let mut args: Vec<String> = vec!["--continue".into()];
    if fork && cli.contains("claude") {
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
    record_history_with_config(&core.db, Some(&cfg), &cli, &cwd, goal.as_deref(), &args);
    core.procs
        .spawn_with_goal_with_config(core.sink.clone(), &cfg, &cli, &cwd, &args, goal)
        .map_err(|e| e.to_string())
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
fn allowed_dir(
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
fn allowed_agent(cfg: &config::TerpConfig, agent: &str) -> Result<String, String> {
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
    let cfg = config::load_config().unwrap_or_default();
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
