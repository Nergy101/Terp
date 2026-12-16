//! The methods the app answers. Each one is a few lines over a terp-core service.
use serde_json::{json, Value};

use super::protocol::{Request, RpcError, PROTOCOL_VERSION};
use crate::{status, Core};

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
