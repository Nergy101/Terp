//! The wire protocol between the `terp` CLI and the running app (version 1).
//!
//! One JSON object per line. A client opens with `hello`, then sends requests:
//! `{"id", "method", "params"}`. The server answers each with `{"id", "ok": true, "result"}` or
//! `{"id", "ok": false, "error": {"code", "message"}}`. Streaming methods send `{"id", "event", "data"}`
//! frames and finish with `{"id", "end": true}`.
use std::io::{self, BufRead, Write};

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Request {
    pub id: u64,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RpcError {
    pub code: String,
    pub message: String,
}

impl RpcError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }

    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self::new("invalid_params", message)
    }

    pub fn failed(message: impl ToString) -> Self {
        Self::new("failed", message.to_string())
    }
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for RpcError {}

/// Everything the server sends. Exactly one of `ok`, `event` or `end` is set.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Frame {
    pub id: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ok: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<RpcError>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<bool>,
}

impl Frame {
    fn empty(id: u64) -> Self {
        Self {
            id,
            ok: None,
            result: None,
            error: None,
            event: None,
            data: None,
            end: None,
        }
    }

    pub fn ok(id: u64, result: Value) -> Self {
        Self {
            ok: Some(true),
            result: Some(result),
            ..Self::empty(id)
        }
    }

    pub fn err(id: u64, error: RpcError) -> Self {
        Self {
            ok: Some(false),
            error: Some(error),
            ..Self::empty(id)
        }
    }

    pub fn event(id: u64, event: &str, data: Value) -> Self {
        Self {
            event: Some(event.to_string()),
            data: Some(data),
            ..Self::empty(id)
        }
    }

    pub fn end(id: u64) -> Self {
        Self {
            end: Some(true),
            ..Self::empty(id)
        }
    }
}

/// Write one JSON value and a newline, flushing so the peer sees it at once.
pub fn write_line<T: Serialize>(out: &mut impl Write, value: &T) -> io::Result<()> {
    let mut line = serde_json::to_vec(value).map_err(io::Error::other)?;
    line.push(b'\n');
    out.write_all(&line)?;
    out.flush()
}

/// Read the next line as JSON. `Ok(None)` when the peer closed the connection.
pub fn read_line<T: for<'de> Deserialize<'de>>(input: &mut impl BufRead) -> io::Result<Option<T>> {
    let mut line = String::new();
    if input.read_line(&mut line)? == 0 {
        return Ok(None);
    }
    serde_json::from_str(line.trim())
        .map(Some)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use serde_json::json;

    use super::*;

    #[test]
    fn frames_round_trip_through_lines() {
        let frames = vec![
            Frame::ok(1, json!({"protocol": 1})),
            Frame::err(2, RpcError::new("nope", "no such method")),
            Frame::event(3, "output", json!({"b64": "aGk="})),
            Frame::end(3),
        ];
        let mut wire = Vec::new();
        for frame in &frames {
            write_line(&mut wire, frame).unwrap();
        }
        let mut input = Cursor::new(wire);
        let mut back = Vec::new();
        while let Some(frame) = read_line::<Frame>(&mut input).unwrap() {
            back.push(frame);
        }
        assert_eq!(back, frames);
    }

    #[test]
    fn frames_stay_on_one_line_and_omit_unset_fields() {
        let mut wire = Vec::new();
        write_line(&mut wire, &Frame::end(7)).unwrap();
        assert_eq!(
            String::from_utf8(wire).unwrap(),
            "{\"id\":7,\"end\":true}\n"
        );
    }

    #[test]
    fn requests_default_to_empty_params() {
        let request: Request = serde_json::from_str(r#"{"id":1,"method":"status"}"#).unwrap();
        assert_eq!(request.params, Value::Null);
    }

    #[test]
    fn garbage_is_an_error_and_eof_is_none() {
        let mut garbage = Cursor::new(b"not json\n".to_vec());
        assert!(read_line::<Request>(&mut garbage).is_err());
        let mut empty = Cursor::new(Vec::new());
        assert!(read_line::<Request>(&mut empty).unwrap().is_none());
    }
}
