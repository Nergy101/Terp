//! `terp wait`: block until an agent needs you or has finished, so scripts can chain on it.
use std::process::ExitCode;

use serde_json::{json, Value};

use super::control::{connect_or_launch, exit_code, Failure};
use super::{attach, data};

pub const EXIT_NEEDS_YOU: u8 = 10;
pub const EXIT_TIMEOUT: u8 = 124;

/// What ended the wait.
#[derive(Debug, PartialEq, Eq)]
pub enum Ended {
    NeedsYou(u64),
    Finished(u64),
    TimedOut,
}

pub fn code_for(ended: &Ended) -> u8 {
    match ended {
        Ended::NeedsYou(_) => EXIT_NEEDS_YOU,
        Ended::Finished(_) => 0,
        Ended::TimedOut => EXIT_TIMEOUT,
    }
}

/// Read the stream's last event into an outcome.
pub fn ended_from(event: &str, data: &Value) -> Option<Ended> {
    match event {
        "timeout" => Some(Ended::TimedOut),
        "done" => {
            let id = data["id"].as_u64()?;
            match data["reason"].as_str()? {
                "needs-you" => Some(Ended::NeedsYou(id)),
                _ => Some(Ended::Finished(id)),
            }
        }
        _ => None,
    }
}

pub fn run(
    target: Option<String>,
    any: bool,
    timeout: Option<u64>,
    json_out: bool,
    quiet: bool,
    no_launch: bool,
) -> ExitCode {
    let result = wait(target, any, timeout, no_launch);
    match result {
        Ok((ended, label)) => {
            if json_out {
                let reason = match ended {
                    Ended::NeedsYou(_) => "needs-you",
                    Ended::Finished(_) => "finished",
                    Ended::TimedOut => "timeout",
                };
                println!("{}", json!({ "reason": reason, "session": label }));
            } else if !quiet {
                match &ended {
                    Ended::NeedsYou(_) => println!("needs you: {label}"),
                    Ended::Finished(_) => println!("finished: {label}"),
                    Ended::TimedOut => println!("timed out"),
                }
            }
            ExitCode::from(code_for(&ended))
        }
        Err(failure) => exit_code(Err(failure)),
    }
}

fn wait(
    target: Option<String>,
    any: bool,
    timeout: Option<u64>,
    no_launch: bool,
) -> Result<(Ended, String), Failure> {
    let mut client = connect_or_launch(no_launch)?;
    let ids: Vec<u64> = match target {
        Some(query) => {
            let sessions = data::live_sessions(&mut client)?;
            vec![attach::resolve_target(&sessions, &query).map_err(Failure::Message)?]
        }
        None => vec![],
    };
    let mut ended = None;
    client.stream(
        "sessions.wait",
        json!({ "ids": ids, "any": any, "timeout_secs": timeout }),
        |event, payload| {
            ended = ended_from(event, payload);
            ended.is_none()
        },
    )?;
    let ended = ended.ok_or_else(|| Failure::Message("the app stopped answering".into()))?;
    let label = match &ended {
        Ended::NeedsYou(id) | Ended::Finished(id) => describe(&mut client, *id),
        Ended::TimedOut => String::new(),
    };
    Ok((ended, label))
}

/// `#4 claude · terp`, or just `#4` once the session is gone.
fn describe(client: &mut crate::ipc::client::Client, id: u64) -> String {
    data::live_sessions(client)
        .ok()
        .and_then(|all| all.into_iter().find(|s| s.id == id))
        .map_or_else(
            || format!("#{id}"),
            |s| format!("#{id} {} · {}", s.agent, s.project),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_map_to_outcomes_and_exit_codes() {
        let needs = ended_from("done", &json!({ "id": 4, "reason": "needs-you" })).unwrap();
        assert_eq!((&needs, code_for(&needs)), (&Ended::NeedsYou(4), 10));
        let fin = ended_from("done", &json!({ "id": 4, "reason": "finished" })).unwrap();
        assert_eq!((&fin, code_for(&fin)), (&Ended::Finished(4), 0));
        let late = ended_from("timeout", &Value::Null).unwrap();
        assert_eq!(code_for(&late), 124);
        assert_eq!(ended_from("ping", &Value::Null), None);
        assert_eq!(ended_from("done", &json!({ "reason": "finished" })), None);
    }
}
