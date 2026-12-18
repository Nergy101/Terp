//! What the CLI may start, and where.
use std::sync::Arc;

use terp_core::attention::Attention;
use terp_core::config::{default_config, RootConfig, TerpConfig};
use terp_core::db::Db;
use terp_core::events::NoopSink;
use terp_core::procs::Procs;
use terp_core::sessions::{spawn_with_config, SpawnRequest};
use terp_core::Core;

fn core_in(dir: &std::path::Path) -> Core {
    let procs = Arc::new(Procs::new());
    let db = Arc::new(Db::open_at(&dir.join("terp.db")).unwrap());
    let sink = Arc::new(NoopSink);
    let attention = Attention::new(procs.clone(), db.clone(), sink.clone());
    let workflows = terp_core::workflows::Workflows::new(db.clone(), sink.clone());
    Core {
        db,
        procs,
        sink,
        attention,
        workflows,
    }
}

fn config_with_root(root: &std::path::Path) -> TerpConfig {
    let mut cfg = default_config();
    cfg.roots.clear();
    cfg.roots
        .insert(root.to_string_lossy().into_owned(), RootConfig::default());
    cfg
}

fn request(agent: &str, cwd: &std::path::Path) -> SpawnRequest {
    SpawnRequest {
        agent: agent.into(),
        cwd: cwd.to_string_lossy().into_owned(),
        ..SpawnRequest::default()
    }
}

#[test]
fn a_shell_starts_inside_a_configured_root() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("code");
    let repo = root.join("app");
    std::fs::create_dir_all(&repo).unwrap();
    let core = core_in(dir.path());
    let cfg = config_with_root(&root);

    let started = spawn_with_config(&core, &cfg, request("shell", &repo)).expect("allowed");
    assert!(started.cwd.ends_with("app"));
    assert!(core.procs.list().iter().any(|s| s.id == started.id));
    let _ = core.procs.kill(started.id);
}

#[test]
fn folders_outside_the_roots_are_refused_even_with_dotdot() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("code");
    std::fs::create_dir_all(root.join("app")).unwrap();
    let outside = dir.path().join("secrets");
    std::fs::create_dir_all(&outside).unwrap();
    let core = core_in(dir.path());
    let cfg = config_with_root(&root);

    let direct = spawn_with_config(&core, &cfg, request("shell", &outside));
    assert!(direct
        .unwrap_err()
        .contains("outside your configured folders"));

    let sneaky = root.join("app").join("..").join("..").join("secrets");
    assert!(spawn_with_config(&core, &cfg, request("shell", &sneaky)).is_err());
    assert!(core.procs.list().is_empty(), "nothing may have started");
}

#[test]
fn unknown_agents_and_missing_folders_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("code");
    std::fs::create_dir_all(&root).unwrap();
    let core = core_in(dir.path());
    let cfg = config_with_root(&root);

    assert!(spawn_with_config(&core, &cfg, request("rm", &root)).is_err());
    assert!(spawn_with_config(&core, &cfg, request("shell", &root.join("nope"))).is_err());
}

#[cfg(unix)]
#[test]
fn custom_agent_executable_is_spawned_and_marked_as_an_agent() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("code");
    let repo = root.join("app");
    std::fs::create_dir_all(&repo).unwrap();
    let executable = dir.path().join("my-agent");
    std::fs::write(&executable, "#!/bin/sh\nsleep 30\n").unwrap();
    let mut permissions = std::fs::metadata(&executable).unwrap().permissions();
    permissions.set_mode(0o755);
    std::fs::set_permissions(&executable, permissions).unwrap();

    let mut cfg = config_with_root(&root);
    cfg.extra_agents.push("my-agent".into());
    cfg.agent_executables
        .insert("my-agent".into(), executable.to_string_lossy().into_owned());
    let core = core_in(dir.path());
    let started = spawn_with_config(&core, &cfg, request("my-agent", &repo))
        .expect("custom executable should spawn");
    let session = core
        .procs
        .list()
        .into_iter()
        .find(|session| session.id == started.id)
        .expect("session snapshot");
    assert_eq!(session.cli, "my-agent");
    assert!(session.is_agent);
    let _ = core.procs.kill(started.id);
}

#[cfg(unix)]
#[test]
fn agent_env_reaches_the_spawned_process() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("code");
    let repo = root.join("app");
    std::fs::create_dir_all(&repo).unwrap();
    let marker = dir.path().join("env-out.txt");
    let executable = dir.path().join("env-agent");
    std::fs::write(
        &executable,
        format!(
            "#!/bin/sh\nprintf %s \"$TERP_TEST_MARKER\" > '{}'\nsleep 30\n",
            marker.display()
        ),
    )
    .unwrap();
    let mut permissions = std::fs::metadata(&executable).unwrap().permissions();
    permissions.set_mode(0o755);
    std::fs::set_permissions(&executable, permissions).unwrap();

    let mut cfg = config_with_root(&root);
    cfg.agent_executables.insert(
        "env-agent".into(),
        executable.to_string_lossy().into_owned(),
    );
    cfg.agent_env.insert(
        "env-agent".into(),
        [("TERP_TEST_MARKER".to_string(), "from-config".to_string())]
            .into_iter()
            .collect(),
    );
    let core = core_in(dir.path());
    let started = spawn_with_config(&core, &cfg, request("env-agent", &repo))
        .expect("agent with env should spawn");
    // The PTY reader runs on its own thread; the script writes immediately.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        if let Ok(contents) = std::fs::read_to_string(&marker) {
            assert_eq!(contents, "from-config");
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "agent env marker file never appeared"
        );
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = core.procs.kill(started.id);
}
