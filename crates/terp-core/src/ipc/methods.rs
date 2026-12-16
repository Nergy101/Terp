//! The methods the app answers. Each one is a few lines over a terp-core service.
use serde::Deserialize;
use serde_json::{json, Value};

use super::protocol::{Request, RpcError, PROTOCOL_VERSION};
use crate::sessions::{self, SpawnRequest};
use crate::{status, worktrees, Core};

/// Where streaming methods send their events before the final answer.
pub trait EventOut {
    fn event(&mut self, event: &str, data: Value) -> std::io::Result<()>;
}

pub fn dispatch(
    core: &Core,
    request: &Request,
    _out: &mut dyn EventOut,
) -> Result<Value, RpcError> {
    match request.method.as_str() {
        "status" => to_value(status::snapshot(core)),
        "sessions.list" => to_value(status::sessions(core)),
        "sessions.spawn" => {
            let spawn: SpawnRequest = params(request)?;
            to_value(sessions::spawn(core, spawn).map_err(RpcError::failed)?)
        }
        "sessions.write" => {
            let write: Write = params(request)?;
            require_session(core, write.id)?;
            core.procs
                .write(write.id, &write.data)
                .map_err(RpcError::failed)?;
            Ok(Value::Null)
        }
        "sessions.kill" => {
            let target: SessionId = params(request)?;
            require_session(core, target.id)?;
            core.procs.kill(target.id).map_err(RpcError::failed)?;
            Ok(Value::Null)
        }
        "projects.open" => {
            let open: OpenProject = params(request)?;
            let dir = std::path::Path::new(&open.path)
                .canonicalize()
                .map_err(|_| RpcError::invalid_params(format!("not a directory: {}", open.path)))?;
            core.sink.emit("cli://open", json!({ "path": dir }));
            Ok(json!({ "path": dir }))
        }
        "worktrees.create" => {
            let create: CreateWorktree = params(request)?;
            let repo = std::path::Path::new(&create.repo);
            let created = worktrees::create(repo, &create.branch).map_err(RpcError::failed)?;
            Ok(json!({ "path": created }))
        }
        other => Err(RpcError::new(
            "unknown_method",
            format!("unknown method: {other}"),
        )),
    }
}

/// The opening handshake: both sides must speak the same protocol version.
pub fn hello(request: &Request) -> Result<Value, RpcError> {
    let theirs = request.params["protocol"].as_u64().unwrap_or(0);
    if theirs != u64::from(PROTOCOL_VERSION) {
        return Err(RpcError::new(
            "protocol_mismatch",
            format!(
                "Terp speaks protocol {PROTOCOL_VERSION}, this client speaks {theirs}. Update whichever is older (the app and the `terp` command ship together)."
            ),
        ));
    }
    Ok(json!({ "protocol": PROTOCOL_VERSION, "app_version": env!("CARGO_PKG_VERSION") }))
}

#[derive(Deserialize)]
struct SessionId {
    id: u64,
}

#[derive(Deserialize)]
struct Write {
    id: u64,
    data: String,
}

#[derive(Deserialize)]
struct OpenProject {
    path: String,
}

#[derive(Deserialize)]
struct CreateWorktree {
    repo: String,
    branch: String,
}

fn params<T: serde::de::DeserializeOwned>(request: &Request) -> Result<T, RpcError> {
    serde_json::from_value(request.params.clone())
        .map_err(|e| RpcError::invalid_params(e.to_string()))
}

fn require_session(core: &Core, id: u64) -> Result<(), RpcError> {
    if core.procs.list().iter().any(|s| s.id == id) {
        Ok(())
    } else {
        Err(RpcError::new(
            "no_such_session",
            format!("no session with id {id}"),
        ))
    }
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, RpcError> {
    serde_json::to_value(value).map_err(RpcError::failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hello_request(protocol: u64) -> Request {
        Request {
            id: 1,
            method: "hello".into(),
            params: json!({ "protocol": protocol, "client": "test" }),
        }
    }

    #[test]
    fn hello_accepts_the_current_protocol() {
        let answer = hello(&hello_request(1)).unwrap();
        assert_eq!(answer["protocol"], 1);
    }

    #[test]
    fn hello_explains_a_version_mismatch() {
        let error = hello(&hello_request(2)).unwrap_err();
        assert_eq!(error.code, "protocol_mismatch");
        assert!(error.message.contains("Update"));
    }
}
