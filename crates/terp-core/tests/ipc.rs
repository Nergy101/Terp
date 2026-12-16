//! Drives the IPC server with the real client over a socket in a temp directory.
use std::sync::Arc;

use interprocess::local_socket::{prelude::*, GenericFilePath, ListenerOptions};
use serde_json::json;
use terp_core::attention::Attention;
use terp_core::db::Db;
use terp_core::events::{CollectingSink, NoopSink};
use terp_core::ipc::client::{Client, ClientError};
use terp_core::ipc::server;
use terp_core::procs::Procs;
use terp_core::Core;

fn socket_in(dir: &tempfile::TempDir) -> String {
    dir.path().join("terp.sock").to_string_lossy().into_owned()
}

fn start_server(dir: &tempfile::TempDir) -> String {
    start_server_with(dir, Arc::new(NoopSink)).0
}

fn start_server_with(
    dir: &tempfile::TempDir,
    sink: Arc<dyn terp_core::events::EventSink>,
) -> (String, Arc<Procs>) {
    let procs = Arc::new(Procs::new());
    let db = Arc::new(Db::open_at(&dir.path().join("terp.db")).unwrap());
    let attention = Attention::new(procs.clone(), db.clone(), sink.clone());
    let core = Arc::new(Core {
        db,
        procs: procs.clone(),
        sink,
        attention,
    });
    let path = socket_in(dir);
    let listener = ListenerOptions::new()
        .name(path.clone().to_fs_name::<GenericFilePath>().unwrap())
        .create_sync()
        .unwrap();
    server::serve_on(core, listener);
    (path, procs)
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

#[test]
fn opening_a_project_tells_the_app_and_refuses_missing_folders() {
    let dir = tempfile::tempdir().unwrap();
    let sink = CollectingSink::new();
    let (path, _procs) = start_server_with(&dir, sink.clone());
    let mut client = connect(&path).unwrap();

    let opened = client
        .call("projects.open", json!({ "path": dir.path() }))
        .unwrap();
    assert!(opened["path"].is_string());
    let events = sink.events();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].0, "cli://open");

    match client.call(
        "projects.open",
        json!({ "path": dir.path().join("missing") }),
    ) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "invalid_params"),
        other => panic!("expected invalid_params, got {other:?}"),
    }
}

#[test]
fn write_and_kill_need_a_real_session() {
    let dir = tempfile::tempdir().unwrap();
    let (path, procs) = start_server_with(&dir, Arc::new(NoopSink));
    let mut client = connect(&path).unwrap();

    for method in ["sessions.write", "sessions.kill"] {
        match client.call(method, json!({ "id": 424242, "data": "x" })) {
            Err(ClientError::Rpc(e)) => assert_eq!(e.code, "no_such_session"),
            other => panic!("{method}: expected no_such_session, got {other:?}"),
        }
    }

    let cwd = dir.path().to_string_lossy().to_string();
    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".into(), "cat".into()],
            None,
        )
        .unwrap();
    client
        .call("sessions.write", json!({ "id": id, "data": "hello\n" }))
        .unwrap();
    let sessions = client.call("sessions.list", json!({})).unwrap();
    assert_eq!(sessions[0]["id"], id);
    client.call("sessions.kill", json!({ "id": id })).unwrap();
    assert!(procs.list().is_empty());
}

#[test]
fn spawning_outside_the_configured_folders_is_refused_over_the_wire() {
    let dir = tempfile::tempdir().unwrap();
    let path = start_server(&dir);
    let mut client = connect(&path).unwrap();
    // The default config roots never contain a fresh temp directory.
    match client.call(
        "sessions.spawn",
        json!({ "agent": "shell", "cwd": dir.path() }),
    ) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "failed"),
        other => panic!("expected refusal, got {other:?}"),
    }
    match client.call("sessions.spawn", json!({ "agent": 7 })) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "invalid_params"),
        other => panic!("expected invalid_params, got {other:?}"),
    }
}
