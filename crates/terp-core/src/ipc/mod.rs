//! Talking to the running app over a user-only local socket (never TCP).
//!
//! - Unix: `~/.terp/terp.sock`, mode 0600 inside a 0700 directory.
//! - Windows: the named pipe `terp-<username>`.
pub mod client;
pub mod methods;
pub mod protocol;
pub mod server;
pub mod wait;

use std::io::{self, Read, Write};
use std::sync::Arc;

use interprocess::local_socket::{prelude::*, Name, Stream};

#[cfg(unix)]
use interprocess::local_socket::GenericFilePath;
#[cfg(windows)]
use interprocess::local_socket::GenericNamespaced;

/// Where the app listens and the CLI connects.
pub fn socket_name() -> io::Result<Name<'static>> {
    #[cfg(unix)]
    {
        let path = socket_path().map_err(io::Error::other)?;
        path.to_string_lossy()
            .into_owned()
            .to_fs_name::<GenericFilePath>()
    }
    #[cfg(windows)]
    {
        let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".to_string());
        format!("terp-{user}").to_ns_name::<GenericNamespaced>()
    }
}

/// A connection that can be read and written from two places at once (`&Stream` is both).
#[derive(Clone)]
pub struct SharedStream(Arc<Stream>);

impl SharedStream {
    pub fn new(stream: Stream) -> Self {
        Self(Arc::new(stream))
    }
}

impl Read for SharedStream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        (&*self.0).read(buf)
    }
}

impl Write for SharedStream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        (&*self.0).write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        (&*self.0).flush()
    }
}

/// The socket file (Unix); on Windows only used for display.
pub fn socket_path() -> anyhow::Result<std::path::PathBuf> {
    Ok(crate::config::terp_dir()?.join("terp.sock"))
}
