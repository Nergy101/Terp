//! Drives the IPC server with the real client over a socket in a temp directory.
use std::sync::Arc;

use interprocess::local_socket::{prelude::*, GenericFilePath, ListenerOptions};
use serde_json::json;
use terp_core::attention::Attention;
use terp_core::db::Db;
use terp_core::events::NoopSink;
use terp_core::ipc::client::{Client, ClientError};
use terp_core::ipc::server;
use terp_core::procs::Procs;
use terp_core::Core;

fn socket_in(dir: &tempfile::TempDir) -> String {
    dir.path().join("terp.sock").to_string_lossy().into_owned()
}

fn start_server(dir: &tempfile::TempDir) -> String {
    let procs = Arc::new(Procs::new());
    let db = Arc::new(Db::open_at(&dir.path().join("terp.db")).unwrap());
    let sink = Arc::new(NoopSink);
    let attention = Attention::new(procs.clone(), db.clone(), sink.clone());
    let core = Arc::new(Core {
        db,
        procs,
        sink,
        attention,
    });
    let path = socket_in(dir);
    let listener = ListenerOptions::new()
        .name(path.clone().to_fs_name::<GenericFilePath>().unwrap())
        .create_sync()
        .unwrap();
    server::serve_on(core, listener);
    path
}

fn connect(path: &str) -> Result<Client, ClientError> {
    Client::connect_to(
        path.to_string().to_fs_name::<GenericFilePath>().unwrap(),
        "test",
    )
}

#[test]
fn status_and_sessions_answer_over_the_socket() {
    let dir = tempfile::tempdir().unwrap();
    let path = start_server(&dir);
    let mut client = connect(&path).expect("hello succeeds");

    let status = client.call("status", json!({})).unwrap();
    assert_eq!(status["agents_running"], 0);
    assert_eq!(status["scene"], "calm");
    assert!(status["needs_you"].as_array().unwrap().is_empty());

    let sessions = client.call("sessions.list", json!({})).unwrap();
    assert!(sessions.as_array().unwrap().is_empty());
}

#[test]
fn unknown_methods_and_bad_hello_are_explained() {
    let dir = tempfile::tempdir().unwrap();
    let path = start_server(&dir);
    let mut client = connect(&path).unwrap();
    match client.call("nope", json!({})) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "unknown_method"),
        other => panic!("expected an rpc error, got {other:?}"),
    }
    match client.call("hello", json!({ "protocol": 99 })) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "protocol_mismatch"),
        other => panic!("expected a protocol mismatch, got {other:?}"),
    }
}

#[test]
fn requests_before_hello_are_refused() {
    use std::io::{BufRead, BufReader, Write};

    let dir = tempfile::tempdir().unwrap();
    let path = start_server(&dir);
    let stream =
        interprocess::local_socket::Stream::connect(path.to_fs_name::<GenericFilePath>().unwrap())
            .unwrap();
    let mut reader = BufReader::new(&stream);
    (&stream)
        .write_all(b"{\"id\":1,\"method\":\"status\"}\n")
        .unwrap();
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    assert!(line.contains("hello_required"), "got: {line}");
}

#[test]
fn a_missing_socket_means_the_app_is_not_running() {
    let dir = tempfile::tempdir().unwrap();
    match connect(&socket_in(&dir)) {
        Err(ClientError::NotRunning) => {}
        other => panic!("expected NotRunning, got {:?}", other.map(|_| ())),
    }
}
