//! End-to-end workflow engine smoke test with a fake agent executable:
//! start a gated 2-step sequence, fake agent exits (strong done signal) →
//! run pauses at the gate → advance → step 2 runs → advance → completed.
//! Hermetic: HOME points at a temp dir so the real ~/.terp/config.toml is
//! never read or written. This file has exactly one test on purpose (the
//! HOME mutation must not race other tests in the same process).
use std::sync::Arc;
use std::time::Duration;

use terp_core::attention::Attention;
use terp_core::db::Db;
use terp_core::events::NoopSink;
use terp_core::procs::Procs;
use terp_core::workflows::{StartRequest, Workflows};
use terp_core::Core;

fn git(dir: &std::path::Path, args: &[&str]) {
    let ok = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_AUTHOR_NAME", "t")
        .env("GIT_AUTHOR_EMAIL", "t@t")
        .env("GIT_COMMITTER_NAME", "t")
        .env("GIT_COMMITTER_EMAIL", "t@t")
        .output()
        .unwrap()
        .status
        .success();
    assert!(ok, "git {args:?}");
}

#[cfg(unix)]
#[test]
fn gated_sequence_runs_end_to_end_with_fake_agent() {
    use std::os::unix::fs::PermissionsExt;

    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("home");
    let terp_dir = home.join(".terp");
    let code = tmp.path().join("code");
    let repo = code.join("repo");
    std::fs::create_dir_all(&terp_dir).unwrap();
    std::fs::create_dir_all(&repo).unwrap();

    // Fake agent: print its prompt, dirty the worktree, exit (strong done).
    let bin = tmp.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let fake = bin.join("fakeagent");
    std::fs::write(
        &fake,
        "#!/bin/sh\necho \"fakeagent ran: $*\"\necho change >> smoke.txt\nsleep 1\n",
    )
    .unwrap();
    let mut perms = std::fs::metadata(&fake).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&fake, perms).unwrap();

    // Second fake agent (race lane 2): commits its change so cherry-pick has work.
    let fake2 = bin.join("fakeagent2");
    std::fs::write(
        &fake2,
        "#!/bin/sh\necho \"fakeagent2 ran: $*\"\necho lane-change >> smoke.txt\n\
         export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t\n\
         git add -A && git commit -q -m lane-change\nsleep 1\n",
    )
    .unwrap();
    let mut perms = std::fs::metadata(&fake2).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&fake2, perms).unwrap();

    git(&repo, &["init", "-q"]);
    git(&repo, &["commit", "-q", "--allow-empty", "-m", "init"]);

    let config = format!(
        "[roots.\"{}\"]\nagent = \"fakeagent\"\n\n\
         [agent_executables]\nfakeagent = \"{}\"\nfakeagent2 = \"{}\"\n\n\
         [[workflows]]\nname = \"smoke\"\nadvance = \"gate\"\n\n\
         [[workflows.steps]]\nrole = \"implement\"\nagent = \"fakeagent\"\nprompt = \"Do: {{goal}}\"\n\n\
         [[workflows.steps]]\nrole = \"review\"\nagent = \"fakeagent\"\nprompt = \"Review:\\n{{prev_diffstat}}\"\n\n\
         [[workflows]]\nname = \"race-smoke\"\nkind = \"race\"\nadvance = \"gate\"\nagents = [\"fakeagent\", \"fakeagent2\"]\nprompt = \"Race: {{goal}}\"\n",
        code.display(),
        fake.display(),
        fake2.display()
    );
    std::fs::write(terp_dir.join("config.toml"), config).unwrap();

    let old_home = std::env::var("HOME").ok();
    std::env::set_var("HOME", &home);
    // The engine's cherry-pick runs git as a child of this process; CI runners
    // have no configured identity (and no gecos fallback), so provide one.
    for (k, v) in [
        ("GIT_AUTHOR_NAME", "t"),
        ("GIT_AUTHOR_EMAIL", "t@t"),
        ("GIT_COMMITTER_NAME", "t"),
        ("GIT_COMMITTER_EMAIL", "t@t"),
    ] {
        std::env::set_var(k, v);
    }

    let result = std::panic::catch_unwind(|| {
        let procs = Arc::new(Procs::new());
        let db = Arc::new(Db::open_at(&terp_dir.join("terp.db")).unwrap());
        let sink: Arc<dyn terp_core::events::EventSink> = Arc::new(NoopSink);
        let attention = Attention::new(procs.clone(), db.clone(), sink.clone());
        let workflows = Workflows::new(db.clone(), sink.clone());
        let core = Arc::new(Core {
            db,
            procs,
            sink,
            attention,
            workflows,
        });
        Workflows::start(core.clone());

        let run = core
            .workflows
            .start_run(
                &core,
                StartRequest {
                    workflow: "smoke".into(),
                    project_path: repo.to_string_lossy().into_owned(),
                    goal: Some("paint it".into()),
                    ticket: None,
                    root_key: None,
                },
            )
            .expect("start_run");
        assert_eq!(run.state, "running");
        assert_eq!(run.steps.len(), 2);
        let step1_session = run.steps[0].session_id.expect("step 1 spawned");
        assert!(run.steps[0].worktree_path.ends_with("wf-paint"));

        let wait_for = |run_id: &str, want: &str| -> terp_core::workflows::WorkflowRun {
            let deadline = std::time::Instant::now() + Duration::from_secs(30);
            loop {
                let current = core.workflows.get_run(run_id).unwrap();
                if current.state == want {
                    return current;
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "timed out waiting for {want}, stuck at {} steps={:?}",
                    current.state,
                    current
                        .steps
                        .iter()
                        .map(|s| (s.state.clone(), s.detail.clone()))
                        .collect::<Vec<_>>()
                );
                std::thread::sleep(Duration::from_millis(200));
            }
        };

        // Fake agent exits → strong done → gate pauses with step 1 ready.
        let paused = wait_for(&run.id, "paused-gate");
        assert_eq!(paused.steps[0].state, "ready");
        assert_eq!(paused.steps[0].session_id, Some(step1_session));

        // Continue → step 2 spawns in same worktree, exits, pauses again.
        let advanced = core.workflows.advance(&core, &run.id).expect("advance");
        assert_eq!(advanced.steps[1].state, "running");
        let paused2 = wait_for(&run.id, "paused-gate");
        assert_eq!(paused2.steps[0].state, "done");
        assert_eq!(paused2.steps[1].state, "ready");

        // Continue → run completes; worktree dirty file came from both steps.
        let done = core.workflows.advance(&core, &run.id).expect("advance 2");
        assert_eq!(done.state, "completed");
        let smoke =
            std::fs::read_to_string(std::path::Path::new(&done.worktree_path).join("smoke.txt"))
                .unwrap();
        assert_eq!(smoke.matches("change").count(), 2, "{smoke}");

        // ---- race: twin lanes, gate, cherry-pick the committing lane, discard the other.
        let race = core
            .workflows
            .start_run(
                &core,
                StartRequest {
                    workflow: "race-smoke".into(),
                    project_path: repo.to_string_lossy().into_owned(),
                    goal: Some("paint race".into()),
                    ticket: None,
                    root_key: None,
                },
            )
            .expect("start race");
        assert_eq!(race.steps.len(), 2);
        assert_ne!(race.steps[0].worktree_path, race.steps[1].worktree_path);
        let race_paused = wait_for(&race.id, "paused-gate");
        assert!(race_paused.steps.iter().all(|s| s.state == "ready"));
        let lane1_wt = race_paused.steps[0].worktree_path.clone();
        let done_race = core
            .workflows
            .advance(&core, &race.id)
            .expect("race advance");
        assert_eq!(done_race.state, "completed");

        let picked = core
            .workflows
            .cherry_pick(&race.id, "fakeagent2")
            .expect("cherry-pick");
        assert_eq!(picked.winner_lane.as_deref(), Some("fakeagent2"));
        let main_smoke = std::fs::read_to_string(repo.join("smoke.txt")).unwrap();
        assert!(main_smoke.contains("lane-change"), "{main_smoke}");

        core.workflows
            .discard_lane(&race.id, "fakeagent")
            .expect("discard lane");
        assert!(!std::path::Path::new(&lane1_wt).exists());
    });

    match old_home {
        Some(h) => std::env::set_var("HOME", h),
        None => std::env::remove_var("HOME"),
    }
    if let Err(e) = result {
        std::panic::resume_unwind(e);
    }
}
