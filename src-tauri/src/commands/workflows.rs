//! Workflow runs (multi-agent sequences + races). Thin wrappers over
//! [`terp_core::workflows`]; the engine logic lives in terp-core so the CLI
//! shares it.
use tauri::State;
use terp_core::config::{self, WorkflowDef};
use terp_core::workflows::{StartRequest, WorkflowRun, WorkflowSummary};

use super::AppState;

#[tauri::command]
pub async fn list_workflows(
    state: State<'_, AppState>,
    root_key: Option<String>,
) -> Result<Vec<WorkflowSummary>, String> {
    let cfg = config::load_config().map_err(|e| e.to_string())?;
    let _ = &state;
    Ok(terp_core::workflows::list_workflows(
        &cfg,
        root_key.as_deref(),
    ))
}

#[tauri::command]
pub async fn start_workflow(
    state: State<'_, AppState>,
    workflow: String,
    project_path: String,
    goal: Option<String>,
    ticket: Option<String>,
    root_key: Option<String>,
) -> Result<WorkflowRun, String> {
    state.workflows.start_run(
        &state,
        StartRequest {
            workflow,
            project_path,
            goal,
            ticket,
            root_key,
        },
    )
}

#[tauri::command]
pub async fn list_workflow_runs(
    state: State<'_, AppState>,
    project_path: Option<String>,
) -> Result<Vec<WorkflowRun>, String> {
    Ok(state.workflows.list_runs(project_path.as_deref()))
}

#[tauri::command]
pub async fn get_workflow_run(
    state: State<'_, AppState>,
    run_id: String,
) -> Result<WorkflowRun, String> {
    state
        .workflows
        .get_run(&run_id)
        .ok_or_else(|| format!("no workflow run matching {run_id:?}"))
}

#[tauri::command]
pub async fn advance_workflow(
    state: State<'_, AppState>,
    run_id: String,
) -> Result<WorkflowRun, String> {
    state.workflows.advance(&state, &run_id)
}

#[tauri::command]
pub async fn skip_workflow_step(
    state: State<'_, AppState>,
    run_id: String,
) -> Result<WorkflowRun, String> {
    state.workflows.skip_step(&state, &run_id)
}

#[tauri::command]
pub async fn resume_workflow_step(
    state: State<'_, AppState>,
    run_id: String,
) -> Result<WorkflowRun, String> {
    state.workflows.resume_step(&state, &run_id)
}

#[tauri::command]
pub async fn cancel_workflow(
    state: State<'_, AppState>,
    run_id: String,
    kill: bool,
) -> Result<WorkflowRun, String> {
    state.workflows.cancel(&state, &run_id, kill)
}

#[tauri::command]
pub async fn keep_workflow_lane(
    state: State<'_, AppState>,
    run_id: String,
    lane: String,
) -> Result<WorkflowRun, String> {
    state.workflows.keep_lane(&run_id, &lane)
}

#[tauri::command]
pub async fn discard_workflow_lane(
    state: State<'_, AppState>,
    run_id: String,
    lane: String,
) -> Result<WorkflowRun, String> {
    state.workflows.discard_lane(&run_id, &lane)
}

#[tauri::command]
pub async fn cherry_pick_workflow(
    state: State<'_, AppState>,
    run_id: String,
    lane: String,
) -> Result<WorkflowRun, String> {
    state.workflows.cherry_pick(&run_id, &lane)
}

/// Replace the workflow definitions in ~/.terp/config.toml (Settings editor).
#[tauri::command]
pub async fn set_workflows(
    _state: State<'_, AppState>,
    workflows: Vec<WorkflowDef>,
) -> Result<(), String> {
    let mut cfg = config::load_config().map_err(|e| e.to_string())?;
    cfg.workflows = workflows;
    terp_core::workflows::validate_workflows(&cfg)?;
    config::save_config(&cfg).map_err(|e| e.to_string())
}
