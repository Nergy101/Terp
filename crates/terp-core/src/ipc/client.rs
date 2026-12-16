//! The blocking client the `terp` CLI uses to talk to the app.
use std::io::{self, BufReader};

use interprocess::local_socket::{prelude::*, Stream};
use serde_json::{json, Value};

use super::protocol::{read_line, write_line, Frame, Request, RpcError, PROTOCOL_VERSION};
use super::SharedStream;

#[derive(Debug)]
pub enum ClientError {
    /// Nothing listens on the socket: the app isn't running.
    NotRunning,
    Io(io::Error),
    /// The server sent something that isn't protocol v1.
    Protocol(String),
    Rpc(RpcError),
}

impl std::fmt::Display for ClientError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ClientError::NotRunning => write!(f, "Terp isn't running"),
            ClientError::Io(e) => write!(f, "connection problem: {e}"),
            ClientError::Protocol(m) => write!(f, "{m}"),
            ClientError::Rpc(e) => write!(f, "{}", e.message),
        }
    }
}

impl std::error::Error for ClientError {}

impl From<io::Error> for ClientError {
    fn from(e: io::Error) -> Self {
        match e.kind() {
            io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused => ClientError::NotRunning,
            _ => ClientError::Io(e),
        }
    }
}

pub struct Client {
    reader: BufReader<SharedStream>,
    send: SharedStream,
    next_id: u64,
}

impl Client {
    /// Connect to a socket by name and say hello.
    pub fn connect_to(
        name: interprocess::local_socket::Name<'_>,
        client: &str,
    ) -> Result<Self, ClientError> {
        let stream = Stream::connect(name)?;
        let send = SharedStream::new(stream);
        let mut me = Client {
            reader: BufReader::new(send.clone()),
            send,
            next_id: 1,
        };
        me.call(
            "hello",
            json!({ "protocol": PROTOCOL_VERSION, "client": client }),
        )?;
        Ok(me)
    }

    pub fn connect(client: &str) -> Result<Self, ClientError> {
        Self::connect_to(super::socket_name()?, client)
    }

    fn send_request(&mut self, method: &str, params: Value) -> Result<u64, ClientError> {
        let id = self.next_id;
        self.next_id += 1;
        let request = Request {
            id,
            method: method.to_string(),
            params,
        };
        write_line(&mut self.send, &request)?;
        Ok(id)
    }

    fn next_frame(&mut self) -> Result<Frame, ClientError> {
        read_line::<Frame>(&mut self.reader)?
            .ok_or_else(|| ClientError::Protocol("the app closed the connection".into()))
    }

    /// One request, one answer.
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value, ClientError> {
        let id = self.send_request(method, params)?;
        loop {
            let frame = self.next_frame()?;
            if frame.id != id {
                continue;
            }
            return match frame.ok {
                Some(true) => Ok(frame.result.unwrap_or(Value::Null)),
                Some(false) => {
                    Err(ClientError::Rpc(frame.error.unwrap_or_else(|| {
                        RpcError::new("unknown", "the app reported an error")
                    })))
                }
                None => continue,
            };
        }
    }

    /// A streaming request: `on_event` gets each event and returns false to stop listening.
    pub fn stream(
        &mut self,
        method: &str,
        params: Value,
        mut on_event: impl FnMut(&str, &Value) -> bool,
    ) -> Result<(), ClientError> {
        let id = self.send_request(method, params)?;
        loop {
            let frame = self.next_frame()?;
            if frame.id != id {
                continue;
            }
            if frame.end == Some(true) {
                return Ok(());
            }
            if frame.ok == Some(false) {
                return Err(ClientError::Rpc(frame.error.unwrap_or_else(|| {
                    RpcError::new("unknown", "the app reported an error")
                })));
            }
            // `"data": null` arrives as a missing field, so an event without data carries null.
            if let Some(event) = frame.event.as_deref() {
                let data = frame.data.unwrap_or(Value::Null);
                if !on_event(event, &data) {
                    return Ok(());
                }
            }
        }
    }
}
