//! The app side: accepts connections on the user-only socket and answers requests.
use std::io::{self, BufReader};
use std::sync::Arc;

use interprocess::local_socket::{prelude::*, ListenerOptions, Stream};

use super::methods::{self, EventOut};
use super::protocol::{read_line, write_line, Frame, Request, RpcError};
use super::SharedStream;
use crate::Core;

struct ConnectionOut<'a>(&'a mut SharedStream, u64);

impl EventOut for ConnectionOut<'_> {
    fn event(&mut self, event: &str, data: serde_json::Value) -> io::Result<()> {
        write_line(self.0, &Frame::event(self.1, event, data))
    }
}

/// Bind the socket and serve it on background threads. Fails when another app instance already listens.
pub fn start(core: Arc<Core>) -> io::Result<()> {
    prepare_socket_location()?;
    let listener = ListenerOptions::new()
        .name(super::socket_name()?)
        .create_sync()?;
    restrict_socket_to_user();
    serve_on(core, listener);
    Ok(())
}

/// Accept connections on an already bound listener, one thread per connection.
pub fn serve_on(core: Arc<Core>, listener: interprocess::local_socket::Listener) {
    std::thread::spawn(move || {
        for stream in listener.incoming().filter_map(Result::ok) {
            let core = core.clone();
            std::thread::spawn(move || {
                let _ = serve_connection(&core, stream);
            });
        }
    });
}

/// Make sure the socket directory is private and no stale socket file blocks the bind.
#[cfg(unix)]
fn prepare_socket_location() -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let path = super::socket_path().map_err(io::Error::other)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    if path.exists() {
        // Someone answers → another instance owns it; nobody answers → a corpse from a crash.
        if std::os::unix::net::UnixStream::connect(&path).is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::AddrInUse,
                "another Terp instance is already listening",
            ));
        }
        std::fs::remove_file(&path)?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn prepare_socket_location() -> io::Result<()> {
    Ok(())
}

#[cfg(unix)]
fn restrict_socket_to_user() {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(path) = super::socket_path() {
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
}

#[cfg(not(unix))]
fn restrict_socket_to_user() {}

fn serve_connection(core: &Core, stream: Stream) -> io::Result<()> {
    let mut send = SharedStream::new(stream);
    let mut reader = BufReader::new(send.clone());
    let mut greeted = false;
    while let Some(request) = read_line::<Request>(&mut reader)? {
        let answer = answer(core, &request, &mut greeted, &mut send);
        let frame = match answer {
            Ok(_) if methods::is_stream(&request.method) => Frame::end(request.id),
            Ok(result) => Frame::ok(request.id, result),
            Err(error) => Frame::err(request.id, error),
        };
        write_line(&mut send, &frame)?;
    }
    Ok(())
}

fn answer(
    core: &Core,
    request: &Request,
    greeted: &mut bool,
    send: &mut SharedStream,
) -> Result<serde_json::Value, RpcError> {
    if request.method == "hello" {
        let result = methods::hello(request)?;
        *greeted = true;
        return Ok(result);
    }
    if !*greeted {
        return Err(RpcError::new("hello_required", "say hello first"));
    }
    methods::dispatch(core, request, &mut ConnectionOut(send, request.id))
}
