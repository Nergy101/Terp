//! The `terp` binary end to end, against a throwaway HOME so it never touches the real ~/.terp.
use assert_cmd::Command;
use terp_core::db::Db;
use terp_core::git::ProjectInfo;
use terp_core::status::{write_atomic, Status};

fn terp(home: &tempfile::TempDir) -> Command {
    let mut cmd = Command::cargo_bin("terp").unwrap();
    cmd.env("HOME", home.path()).env("NO_COLOR", "1");
    cmd
}

fn terp_dir(home: &tempfile::TempDir) -> std::path::PathBuf {
    let dir = home.path().join(".terp");
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn project(path: &str, dirty: bool) -> ProjectInfo {
    ProjectInfo {
        path: path.into(),
        is_worktree: false,
        name: path.rsplit('/').next().unwrap().into(),
        root: "/code".into(),
        remote: None,
        branch: Some("main".into()),
        dirty,
        ahead: 0,
        behind: 0,
        last_commit: None,
        last_commit_ts: None,
        last_change_ts: None,
        stack: None,
        stacks: vec![],
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[test]
fn version_and_usage_errors() {
    let home = tempfile::tempdir().unwrap();
    let out = terp(&home).arg("--version").output().unwrap();
    assert!(out.status.success());
    assert!(String::from_utf8(out.stdout).unwrap().starts_with("terp "));
    terp(&home).arg("bogus").assert().code(2);
}

#[test]
fn prompt_shows_fresh_status_and_hides_stale_or_missing() {
    let home = tempfile::tempdir().unwrap();
    terp(&home).arg("prompt").assert().success().stdout("");

    let path = terp_dir(&home).join("status.json");
    let fresh = Status {
        agents_running: 2,
        needs_you: vec![7],
        repos_attention: 0,
        scene: "night".into(),
        updated_at: now(),
    };
    write_atomic(&path, &fresh).unwrap();
    terp(&home)
        .arg("prompt")
        .assert()
        .success()
        .stdout("⛵2 ●1\n");

    write_atomic(
        &path,
        &Status {
            updated_at: now() - 60,
            ..fresh
        },
    )
    .unwrap();
    terp(&home).arg("prompt").assert().success().stdout("");
}

#[test]
fn status_falls_back_to_the_database_when_the_app_is_not_running() {
    let home = tempfile::tempdir().unwrap();
    let db = Db::open_at(&terp_dir(&home).join("terp.db")).unwrap();
    db.upsert_project(&project("/code/a", true)).unwrap();
    db.upsert_project(&project("/code/b", false)).unwrap();
    drop(db);

    let out = terp(&home).args(["status", "--json"]).output().unwrap();
    assert!(out.status.success());
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(json["app_running"], false);
    assert_eq!(json["repos_attention"], 1);

    let text = terp(&home).arg("status").output().unwrap();
    let text = String::from_utf8(text.stdout).unwrap();
    assert!(text.contains("isn't running"));
    assert!(text.contains("1 repos need attention"));
    assert!(!text.contains('\x1b'), "NO_COLOR must remove colour codes");
}

#[test]
fn ls_all_reads_the_session_history_read_only() {
    let home = tempfile::tempdir().unwrap();
    let db = Db::open_at(&terp_dir(&home).join("terp.db")).unwrap();
    db.set_kv(
        "session_history",
        r#"[{"cli":"claude","cwd":"/code/terp","goal":"fix login","started_at":1}]"#,
    )
    .unwrap();
    drop(db);

    let out = terp(&home)
        .args(["ls", "--all", "--json"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(json["history"][0]["goal"], "fix login");
    assert!(json["sessions"].as_array().unwrap().is_empty());
}

#[test]
fn list_is_an_alias_for_ls() {
    let home = tempfile::tempdir().unwrap();
    let db = Db::open_at(&terp_dir(&home).join("terp.db")).unwrap();
    db.set_kv("session_history", "[]").unwrap();
    drop(db);

    let out = terp(&home).args(["list", "--json"]).output().unwrap();
    assert!(out.status.success());
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(json["sessions"].as_array().unwrap().is_empty());
}

#[test]
fn completions_cover_the_shells() {
    let home = tempfile::tempdir().unwrap();
    for shell in ["zsh", "bash", "fish", "powershell"] {
        let out = terp(&home).args(["completions", shell]).output().unwrap();
        assert!(out.status.success(), "{shell}");
        assert!(!out.stdout.is_empty(), "{shell}");
    }
}

#[test]
fn doctor_reports_a_missing_app_with_exit_code_1() {
    let home = tempfile::tempdir().unwrap();
    let out = terp(&home).arg("doctor").output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8(out.stdout)
        .unwrap()
        .contains("terp-app running"));
}

#[test]
fn bare_terp_prints_the_splash_without_colour_when_asked() {
    let home = tempfile::tempdir().unwrap();
    let out = terp(&home).output().unwrap();
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("your calm spot above the swarm"));
    assert!(!text.contains('\x1b'));
    let quiet = terp(&home).arg("-q").output().unwrap();
    assert!(!String::from_utf8(quiet.stdout)
        .unwrap()
        .contains("calm spot"));
}

#[test]
fn control_commands_exit_3_when_the_app_is_not_running_and_launching_is_off() {
    let home = tempfile::tempdir().unwrap();
    for args in [
        vec!["send", "1", "x"],
        vec!["kill", "1", "-y"],
        vec!["new", "shell"],
        vec!["open"],
    ] {
        let out = terp(&home).arg("--no-launch").args(&args).output().unwrap();
        assert_eq!(out.status.code(), Some(3), "{args:?}");
        assert!(String::from_utf8(out.stderr)
            .unwrap()
            .contains("isn't running"));
    }
}
