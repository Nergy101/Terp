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
    let workflows = terp_core::workflows::Workflows::new(db.clone(), sink.clone());
    let core = Arc::new(Core {
        db,
        procs: procs.clone(),
        sink,
        attention,
        workflows,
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

fn decode(b64: &str) -> String {
    use base64::Engine as _;
    String::from_utf8_lossy(
        &base64::engine::general_purpose::STANDARD
            .decode(b64)
            .unwrap(),
    )
    .into_owned()
}

#[test]
fn attach_replays_what_was_printed_then_streams_new_output_until_exit() {
    let dir = tempfile::tempdir().unwrap();
    let (path, procs) = start_server_with(&dir, Arc::new(NoopSink));
    let cwd = dir.path().to_string_lossy().to_string();
    let script = "echo before; read line; echo got:$line; sleep 0.2";
    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".into(), script.into()],
            None,
        )
        .unwrap();
    // Let "before" reach the buffer so it arrives through the replay, not the live stream.
    for _ in 0..50 {
        if procs
            .output_snapshot(id)
            .is_some_and(|o| !o.chunks.is_empty())
        {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }

    let mut listener = connect(&path).unwrap();
    let mut control = connect(&path).unwrap();
    let mut replayed = String::new();
    let mut live = String::new();
    let mut saw_exit = false;
    let mut typed = false;
    listener
        .stream("sessions.attach", json!({ "id": id }), |event, data| {
            match event {
                "replay" => {
                    for chunk in data["chunks"].as_array().unwrap() {
                        replayed.push_str(&decode(chunk.as_str().unwrap()));
                    }
                    if !typed {
                        typed = true;
                        control
                            .call("sessions.write", json!({ "id": id, "data": "hi\n" }))
                            .unwrap();
                    }
                }
                "output" => live.push_str(&decode(data["b64"].as_str().unwrap())),
                "exit" => saw_exit = true,
                _ => {}
            }
            !saw_exit
        })
        .unwrap();

    assert!(replayed.contains("before"), "replay: {replayed:?}");
    assert!(
        !live.contains("before"),
        "nothing may be sent twice: {live:?}"
    );
    assert!(live.contains("got:hi"), "live: {live:?}");
    assert!(saw_exit);
}

#[test]
fn attaching_to_a_missing_session_is_an_error_and_resize_reaches_the_pty() {
    let dir = tempfile::tempdir().unwrap();
    let (path, procs) = start_server_with(&dir, Arc::new(NoopSink));
    let mut client = connect(&path).unwrap();
    match client.stream("sessions.attach", json!({ "id": 999 }), |_, _| true) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "no_such_session"),
        other => panic!("expected no_such_session, got {other:?}"),
    }

    let cwd = dir.path().to_string_lossy().to_string();
    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".into(), "sleep 5".into()],
            None,
        )
        .unwrap();
    client
        .call(
            "sessions.resize",
            json!({ "id": id, "rows": 30, "cols": 100 }),
        )
        .unwrap();
    let lines = procs.screen_lines(id).unwrap();
    assert_eq!(lines.len(), 30);
    procs.kill(id).unwrap();
}

#[test]
fn wait_ends_when_the_session_finishes_or_the_timeout_hits() {
    let dir = tempfile::tempdir().unwrap();
    let (path, procs) = start_server_with(&dir, Arc::new(NoopSink));
    let cwd = dir.path().to_string_lossy().to_string();
    let mut client = connect(&path).unwrap();

    match client.stream("sessions.wait", json!({}), |_, _| true) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "nothing_to_wait_for"),
        other => panic!("expected nothing_to_wait_for, got {other:?}"),
    }
    match client.stream("sessions.wait", json!({ "ids": [77] }), |_, _| true) {
        Err(ClientError::Rpc(e)) => assert_eq!(e.code, "no_such_session"),
        other => panic!("expected no_such_session, got {other:?}"),
    }

    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".into(), "sleep 30".into()],
            None,
        )
        .unwrap();
    let mut events = vec![];
    client
        .stream(
            "sessions.wait",
            json!({ "ids": [id], "timeout_secs": 1 }),
            |event, data| {
                events.push((event.to_string(), data.clone()));
                false
            },
        )
        .unwrap();
    assert_eq!(events.last().unwrap().0, "timeout");

    let quick = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".into(), "exit 0".into()],
            None,
        )
        .unwrap();
    let mut done = None;
    client
        .stream(
            "sessions.wait",
            json!({ "ids": [quick], "timeout_secs": 10 }),
            |event, data| {
                if event == "done" {
                    done = Some(data.clone());
                }
                done.is_none()
            },
        )
        .unwrap();
    let done = done.expect("a done event");
    assert_eq!(done["id"], quick);
    assert_eq!(done["reason"], "finished");
    procs.kill(id).unwrap();
}
