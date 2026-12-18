//! `terp workflow …`: list, start, watch and steer multi-agent workflow runs.
use std::path::PathBuf;
use std::process::ExitCode;

use serde_json::{json, Value};

use super::control::{connect_or_launch, exit_code, Failure};
use super::{fail, print_json, Cli, WorkflowAction};

pub const EXIT_NEEDS_YOU: u8 = 10;
pub const EXIT_TIMEOUT: u8 = 124;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    Completed,
    NeedsYou,
    Failed,
    Cancelled,
    TimedOut,
}

pub fn code_for(ended: &Ended) -> u8 {
    match ended {
        Ended::Completed => 0,
        Ended::NeedsYou => EXIT_NEEDS_YOU,
        Ended::TimedOut => EXIT_TIMEOUT,
        Ended::Failed | Ended::Cancelled => 1,
    }
}

pub fn ended_from(event: &str, data: &Value) -> Option<Ended> {
    match event {
        "timeout" => Some(Ended::TimedOut),
        "done" => match data["reason"].as_str()? {
            "completed" => Some(Ended::Completed),
            "needs-you" => Some(Ended::NeedsYou),
            "failed" => Some(Ended::Failed),
            _ => Some(Ended::Cancelled),
        },
        _ => None,
    }
}

pub fn dispatch(cli: &Cli, action: WorkflowAction) -> ExitCode {
    match action {
        WorkflowAction::List => list(cli),
        WorkflowAction::Run {
            name,
            goal,
            ticket,
            cwd,
        } => run(cli, name, goal, ticket, cwd),
        WorkflowAction::Status { run } => status(cli, run),
        WorkflowAction::Wait { run, timeout } => wait(cli, run, timeout),
        WorkflowAction::Cancel { run, kill } => cancel(cli, run, kill),
        WorkflowAction::CherryPick { run, agent } => cherry_pick(cli, run, agent),
    }
}

fn resolve_run(client: &mut crate::ipc::client::Client, prefix: &str) -> Result<String, Failure> {
    let runs = client.call("workflows.list_runs", json!({}))?;
    let runs = runs.as_array().cloned().unwrap_or_default();
    let exact = runs
        .iter()
        .find(|r| r["id"].as_str() == Some(prefix))
        .and_then(|r| r["id"].as_str().map(str::to_string));
    if let Some(id) = exact {
        return Ok(id);
    }
    let matches: Vec<&Value> = runs
        .iter()
        .filter(|r| r["id"].as_str().is_some_and(|id| id.starts_with(prefix)))
        .collect();
    match matches.len() {
        1 => Ok(matches[0]["id"].as_str().unwrap().to_string()),
        0 => Err(Failure::Message(format!(
            "no workflow run matching {prefix:?}"
        ))),
        _ => Err(Failure::Message(format!(
            "ambiguous run prefix {prefix:?} — be more specific"
        ))),
    }
}

fn print_run(run: &Value, style: &super::style::Style) {
    let id = run["id"].as_str().unwrap_or_default();
    let short: String = id.chars().take(8).collect();
    println!(
        "{} {} · {} · {}",
        style.bold(&short),
        run["workflow"].as_str().unwrap_or_default(),
        run["state"].as_str().unwrap_or_default(),
        run["goal"].as_str().unwrap_or_default(),
    );
    println!(
        "  branch {} · {}",
        run["branch"].as_str().unwrap_or_default(),
        run["worktree_path"].as_str().unwrap_or_default()
    );
    if let Some(steps) = run["steps"].as_array() {
        for s in steps {
            let role = s["role"].as_str().unwrap_or("");
            let lane = s["lane"]
                .as_str()
                .map(|l| format!(" ({l})"))
                .unwrap_or_default();
            let detail = s["detail"]
                .as_str()
                .filter(|d| !d.is_empty())
                .map(|d| format!(" — {d}"))
                .unwrap_or_default();
            println!(
                "  {} {}{} [{}]{}",
                s["agent"].as_str().unwrap_or_default(),
                role,
                lane,
                s["state"].as_str().unwrap_or_default(),
                detail,
            );
        }
    }
    if let Some(winner) = run["winner_lane"].as_str() {
        println!("  winner: {winner}");
    }
}

fn list(cli: &Cli) -> ExitCode {
    let mut client = match connect_or_launch(cli.no_launch) {
        Ok(c) => c,
        Err(f) => return exit_code(Err(f)),
    };
    match client.call("workflows.list", json!({ "root_key": Value::Null })) {
        Ok(defs) => {
            if cli.json {
                return print_json(&defs);
            }
            let style = super::style::Style::detect(cli.no_color);
            for d in defs.as_array().cloned().unwrap_or_default() {
                let steps: Vec<String> = d["steps"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .iter()
                    .map(|s| {
                        let role = s["role"].as_str().unwrap_or("");
                        let agent = s["agent"].as_str().unwrap_or_default();
                        format!("{role}:{agent}")
                    })
                    .collect();
                let suffix = match d["error"].as_str() {
                    Some(e) => format!("  {}", style.dim(&format!("(invalid: {e})"))),
                    None => String::new(),
                };
                println!(
                    "{} [{}] {} — {}{}",
                    d["name"].as_str().unwrap_or_default(),
                    d["kind"].as_str().unwrap_or_default(),
                    steps.join(" → "),
                    d["description"].as_str().unwrap_or(""),
                    suffix,
                );
            }
            ExitCode::SUCCESS
        }
        Err(f) => exit_code(Err(f.into())),
    }
}

fn run(
    cli: &Cli,
    name: String,
    goal: Option<String>,
    ticket: Option<String>,
    cwd: Option<PathBuf>,
) -> ExitCode {
    let start =
        cwd.unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let project = super::control::git_root(&start.canonicalize().unwrap_or(start));
    let mut client = match connect_or_launch(cli.no_launch) {
        Ok(c) => c,
        Err(f) => return exit_code(Err(f)),
    };
    match client.call(
        "workflows.start",
        json!({
            "workflow": name,
            "project_path": project,
            "goal": goal,
            "ticket": ticket,
            "root_key": Value::Null,
        }),
    ) {
        Ok(run) => {
            if cli.json {
                return print_json(&run);
            }
            let style = super::style::Style::detect(cli.no_color);
            print_run(&run, &style);
            ExitCode::SUCCESS
        }
        Err(f) => exit_code(Err(f.into())),
    }
}

fn status(cli: &Cli, run_prefix: Option<String>) -> ExitCode {
    let mut client = match connect_or_launch(cli.no_launch) {
        Ok(c) => c,
        Err(f) => return exit_code(Err(f)),
    };
    if let Some(prefix) = run_prefix {
        let id = match resolve_run(&mut client, &prefix) {
            Ok(id) => id,
            Err(f) => return exit_code(Err(f)),
        };
        return match client.call("workflows.get", json!({ "run_id": id })) {
            Ok(run) => {
                if cli.json {
                    print_json(&run)
                } else {
                    let style = super::style::Style::detect(cli.no_color);
                    print_run(&run, &style);
                    ExitCode::SUCCESS
                }
            }
            Err(f) => exit_code(Err(f.into())),
        };
    }
    match client.call("workflows.list_runs", json!({})) {
        Ok(runs) => {
            if cli.json {
                return print_json(&runs);
            }
            let style = super::style::Style::detect(cli.no_color);
            for run in runs.as_array().cloned().unwrap_or_default() {
                print_run(&run, &style);
                println!();
            }
            ExitCode::SUCCESS
        }
        Err(f) => exit_code(Err(f.into())),
    }
}

fn wait(cli: &Cli, run_prefix: String, timeout: Option<u64>) -> ExitCode {
    let mut client = match connect_or_launch(cli.no_launch) {
        Ok(c) => c,
        Err(f) => return exit_code(Err(f)),
    };
    let id = match resolve_run(&mut client, &run_prefix) {
        Ok(id) => id,
        Err(f) => return exit_code(Err(f)),
    };
    let mut ended: Option<Ended> = None;
    let streamed = client.stream(
        "workflows.wait",
        json!({ "run_id": id, "timeout_secs": timeout }),
        |event, payload| {
            ended = ended_from(event, payload);
            ended.is_none()
        },
    );
    if let Err(f) = streamed {
        return exit_code(Err(f.into()));
    }
    let Some(ended) = ended else {
        return fail("the app stopped answering");
    };
    if cli.json {
        let reason = match &ended {
            Ended::Completed => "completed",
            Ended::NeedsYou => "needs-you",
            Ended::Failed => "failed",
            Ended::Cancelled => "cancelled",
            Ended::TimedOut => "timeout",
        };
        println!("{}", json!({ "run_id": id, "reason": reason }));
    } else if !cli.quiet {
        println!(
            "{}",
            match &ended {
                Ended::Completed => "workflow completed".to_string(),
                Ended::NeedsYou => "workflow paused — needs you".to_string(),
                Ended::Failed => "workflow failed".to_string(),
                Ended::Cancelled => "workflow cancelled".to_string(),
                Ended::TimedOut => "timed out".to_string(),
            }
        );
    }
    ExitCode::from(code_for(&ended))
}

fn cancel(cli: &Cli, run_prefix: String, kill: bool) -> ExitCode {
    let mut client = match connect_or_launch(cli.no_launch) {
        Ok(c) => c,
        Err(f) => return exit_code(Err(f)),
    };
    let id = match resolve_run(&mut client, &run_prefix) {
        Ok(id) => id,
        Err(f) => return exit_code(Err(f)),
    };
    match client.call("workflows.cancel", json!({ "run_id": id, "kill": kill })) {
        Ok(run) => {
            if cli.json {
                print_json(&run)
            } else {
                let style = super::style::Style::detect(cli.no_color);
                print_run(&run, &style);
                ExitCode::SUCCESS
            }
        }
        Err(f) => exit_code(Err(f.into())),
    }
}

fn cherry_pick(cli: &Cli, run_prefix: String, agent: String) -> ExitCode {
    let mut client = match connect_or_launch(cli.no_launch) {
        Ok(c) => c,
        Err(f) => return exit_code(Err(f)),
    };
    let id = match resolve_run(&mut client, &run_prefix) {
        Ok(id) => id,
        Err(f) => return exit_code(Err(f)),
    };
    match client.call(
        "workflows.cherry_pick",
        json!({ "run_id": id, "lane": agent }),
    ) {
        Ok(run) => {
            if cli.json {
                print_json(&run)
            } else {
                let style = super::style::Style::detect(cli.no_color);
                print_run(&run, &style);
                ExitCode::SUCCESS
            }
        }
        Err(f) => exit_code(Err(f.into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_map_to_outcomes_and_exit_codes() {
        let done = ended_from("done", &json!({ "reason": "completed" })).unwrap();
        assert_eq!((done, code_for(&done)), (Ended::Completed, 0));
        let paused = ended_from("done", &json!({ "reason": "needs-you" })).unwrap();
        assert_eq!((paused, code_for(&paused)), (Ended::NeedsYou, 10));
        let failed = ended_from("done", &json!({ "reason": "failed" })).unwrap();
        assert_eq!(code_for(&failed), 1);
        let timeout = ended_from("timeout", &Value::Null).unwrap();
        assert_eq!(code_for(&timeout), 124);
        assert_eq!(ended_from("ping", &Value::Null), None);
        assert_eq!(ended_from("step", &json!({})), None);
    }
}
