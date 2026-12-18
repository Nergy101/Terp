//! Agent sessions started with a generated task prompt (cleanup, worktrees, PRs) and planning sessions.
//! Thin wrappers: the logic lives in [`terp_core::sessions`].
use tauri::State;
use terp_core::sessions::{self, AgentTaskResult, PlanWorkResult};

use super::AppState;

#[tauri::command]
pub async fn agent_task(
    state: State<'_, AppState>,
    cwd: String,
    kind: String,
    root_key: Option<String>,
    context: Option<String>,
    agent: Option<String>,
) -> Result<AgentTaskResult, String> {
    sessions::agent_task(&state, cwd, kind, root_key, context, agent)
}

/// Start an agent CLI in `cwd` with a free-form prompt (Home → Quick actions).
/// `agent` defaults to the folder's configured agent. The folder's extra CLI args
/// (e.g. `--model opus`) only apply when the agent is that folder's own agent.
#[tauri::command]
pub async fn run_agent_prompt(
    state: State<'_, AppState>,
    cwd: String,
    prompt: String,
    agent: Option<String>,
    goal: Option<String>,
) -> Result<AgentTaskResult, String> {
    sessions::run_agent_prompt(&state, cwd, prompt, agent, goal)
}

/// Start a planning session: spawn the root's configured agent CLI in the
/// project directory with a planning-mode prompt. The interactive session
/// shows up in the Transcript tab (session://output/<id>).
#[tauri::command]
pub async fn plan_work(
    state: State<'_, AppState>,
    repo_path: String,
    prompt: String,
    ticket: Option<String>,
    root_key: Option<String>,
) -> Result<PlanWorkResult, String> {
    sessions::plan_work(&state, repo_path, prompt, ticket, root_key)
}
