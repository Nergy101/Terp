//! E2E smoke test: exercises the same code paths the Tauri commands use —
//! a SQLite round-trip (kv + project cache) and a real pty session
//! (spawn → streamed output → snapshot → write → kill) — without needing
//! a display or the full app.
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use terp_core::{db::Db, events::NoopSink, git::ProjectInfo, procs::Procs};

fn temp_db_path(tag: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("terp-smoke-{tag}-{}.db", std::process::id()))
}

#[test]
fn db_kv_and_project_round_trip() {
    let path = temp_db_path("kv");
    let _ = std::fs::remove_file(&path);
    let db = Db::open_at(&path).expect("open temp db");

    // kv round-trip (same mechanism as history / bookmarks / presets).
    assert_eq!(db.get_kv("missing").unwrap(), None);
    db.set_kv("k", "v1").unwrap();
    assert_eq!(db.get_kv("k").unwrap().as_deref(), Some("v1"));
    db.set_kv("k", "v2").unwrap();
    assert_eq!(db.get_kv("k").unwrap().as_deref(), Some("v2"));

    // Project cache: upsert, list, prune.
    let p = ProjectInfo {
        is_worktree: false,
        path: "/tmp/terp-smoke-repo".into(),
        name: "smoke-repo".into(),
        root: "/tmp".into(),
        remote: None,
        branch: Some("main".into()),
        dirty: false,
        ahead: 0,
        behind: 0,
        last_commit: None,
        last_commit_ts: None,
        last_change_ts: None,
        stack: Some("Rust".into()),
        stacks: vec!["Rust".into()],
    };
    db.upsert_project(&p).unwrap();
    let all = db.all_projects().unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].name, "smoke-repo");
    db.prune_missing(&[]).unwrap();
    assert!(db.all_projects().unwrap().is_empty());

    let _ = std::fs::remove_file(&path);
}

#[tokio::test]
async fn pty_session_round_trip() {
    let procs = Arc::new(Procs::new());
    let cwd = std::env::temp_dir().to_string_lossy().to_string();

    // Spawn a shell that prints a marker, echoes stdin, and stays alive.
    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".to_string(), "echo terp-smoke-marker; cat".to_string()],
            Some("smoke".to_string()),
        )
        .expect("spawn session");

    // The session shows up in list() with the goal attached.
    let list = procs.list();
    let s = list.iter().find(|s| s.id == id).expect("session listed");
    assert_eq!(s.goal.as_deref(), Some("smoke"));

    // Wait for the marker to appear in the buffered output (streamed by the
    // reader thread, exactly what a terminal replays on attach).
    let mut snapshot = None;
    for _ in 0..100 {
        if let Some(out) = procs.output_snapshot(id) {
            let text: String = out
                .chunks
                .iter()
                .map(|c| {
                    base64::engine::general_purpose::STANDARD
                        .decode(&c.b64)
                        .unwrap_or_default()
                })
                .flat_map(|b| b.into_iter().map(|b| b as char).collect::<Vec<_>>())
                .collect();
            if text.contains("terp-smoke-marker") {
                snapshot = Some(out);
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(snapshot.is_some(), "marker never appeared in pty output");

    // Write to the pty (stdin of `cat`) and read it back — full round-trip.
    procs.write(id, "ping\n").unwrap();
    let mut echoed = false;
    for _ in 0..100 {
        if let Some(out) = procs.output_snapshot(id) {
            let text: String = out
                .chunks
                .iter()
                .map(|c| {
                    base64::engine::general_purpose::STANDARD
                        .decode(&c.b64)
                        .unwrap_or_default()
                })
                .flat_map(|b| b.into_iter().map(|b| b as char).collect::<Vec<_>>())
                .collect();
            if text.contains("ping") {
                echoed = true;
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(echoed, "written input was not echoed back");

    // Kill and confirm it leaves the running list.
    procs.kill(id).unwrap();
    for _ in 0..50 {
        let running = procs
            .list()
            .iter()
            .any(|s| s.id == id && s.status == terp_core::procs::SessionStatus::Running);
        if !running {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("session still running after kill");
}

/// Typing an agent's name in a plain shell turns that session into the agent's session (and back).
#[tokio::test(flavor = "multi_thread")]
async fn shell_running_an_agent_becomes_that_agent() {
    use std::os::unix::fs::PermissionsExt;

    let dir = std::env::temp_dir().join(format!("terp-fg-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let fake_agent = dir.join("claude");
    std::fs::write(&fake_agent, "#!/bin/sh\nsleep 4\n").unwrap();
    std::fs::set_permissions(&fake_agent, std::fs::Permissions::from_mode(0o755)).unwrap();

    let procs = Arc::new(Procs::new());
    // A plain interactive shell (not an agent).
    let id = procs
        .spawn_with_goal(Arc::new(NoopSink), "sh", dir.to_str().unwrap(), &[], None)
        .expect("spawn shell");
    let cli_of = |procs: &Procs| procs.list().into_iter().find(|s| s.id == id).map(|s| s.cli);

    assert_eq!(cli_of(&procs).as_deref(), Some("sh"));
    procs
        .write(id, &format!("{}\n", fake_agent.display()))
        .unwrap();

    let mut became_agent = false;
    for _ in 0..40 {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        if cli_of(&procs).as_deref() == Some("claude") {
            became_agent = true;
            break;
        }
    }
    assert!(
        became_agent,
        "shell running claude should be listed as claude"
    );

    // Once the agent exits the shell is just a shell again.
    let mut back_to_shell = false;
    for _ in 0..60 {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        if cli_of(&procs).as_deref() == Some("sh") {
            back_to_shell = true;
            break;
        }
    }
    assert!(
        back_to_shell,
        "after the agent exits the session is a shell again"
    );
    procs.kill(id).ok();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn virtual_screen_tracks_output() {
    let procs = Arc::new(Procs::new());
    let cwd = std::env::temp_dir().to_string_lossy().to_string();
    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &["-c".to_string(), "echo screen-marker; cat".to_string()],
            None,
        )
        .expect("spawn session");

    let mut seen = false;
    for _ in 0..50 {
        let lines = procs.screen_lines(id).expect("screen of a live session");
        if lines.iter().any(|l| l.contains("screen-marker")) {
            seen = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert!(seen, "the marker should appear on the virtual screen");
    assert!(procs.screen_lines(u64::MAX).is_none());
    let _ = procs.kill(id);
}

#[tokio::test]
async fn screen_snapshot_preserves_alternate_screen_contents() {
    let procs = Arc::new(Procs::new());
    let cwd = std::env::temp_dir().to_string_lossy().to_string();
    let id = procs
        .spawn_with_goal(
            Arc::new(NoopSink),
            "sh",
            &cwd,
            &[
                "-c".to_string(),
                "printf '\\033[?1049h\\033[2;3Halternate-marker\\033[?2026h\\033[?2026l'; cat"
                    .to_string(),
            ],
            None,
        )
        .expect("spawn alternate-screen session");

    let mut seen = false;
    for _ in 0..50 {
        if let Some(snapshot) = procs.screen_snapshot(id) {
            if snapshot.alternate {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(snapshot.contents)
                    .expect("formatted screen is base64");
                if String::from_utf8_lossy(&bytes).contains("alternate-marker") {
                    seen = true;
                    break;
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(
        seen,
        "the formatted snapshot should contain the alternate screen"
    );
    assert!(procs.screen_snapshot(u64::MAX).is_none());
    let _ = procs.kill(id);
}
