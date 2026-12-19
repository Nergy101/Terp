//! Process / PTY manager — spawn agent CLIs, stream transcripts, attach/kill.
use crate::{config, events::EventSink};
use anyhow::{Context, Result};
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::sync::atomic::AtomicI64;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Debug, Clone, Serialize)]
pub struct AgentSession {
    pub id: u64,
    pub cli: String,
    /// Whether this session was started as an agent, including custom agent IDs.
    pub is_agent: bool,
    pub cwd: String,
    pub pid: Option<u32>,
    pub started_at: i64,
    pub status: SessionStatus,
    /// Goal the session was started with (e.g. the planning prompt), if any.
    pub goal: Option<String>,
    /// Unix time in milliseconds of the last *visible* PTY output (the spawn time until the first one);
    /// cursor blinks and other invisible redraws don't count.
    /// The UI derives working / idle / needs-attention from how long ago this was.
    pub last_output_at: i64,
    /// The Claude conversation this session is pinned to (`claude --resume <id>` brings it back).
    pub conversation_id: Option<String>,
    /// Explicit model flag supplied at spawn, if any. None means the agent default.
    pub model: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SessionStatus {
    Running,
    Exited,
    #[allow(dead_code)]
    Killed,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

/// Keep the last N bytes of PTY output per session so a (re)attaching terminal
/// can replay what it missed. Output is also streamed live as events, but a
/// listener only exists while a terminal is mounted (the Sessions view is
/// unmounted on Home / other Focus tabs) — without the buffer, "Go into" or
/// switching back to a tab showed an empty terminal.
const OUTPUT_BUFFER_MAX: usize = 512 * 1024;

#[derive(Default)]
struct OutputBuffer {
    chunks: VecDeque<(u64, Vec<u8>)>,
    total: usize,
    last_seq: u64,
}

impl OutputBuffer {
    fn push(&mut self, data: Vec<u8>) -> u64 {
        self.last_seq += 1;
        let seq = self.last_seq;
        self.total += data.len();
        self.chunks.push_back((seq, data));
        while self.total > OUTPUT_BUFFER_MAX && self.chunks.len() > 1 {
            if let Some((_, old)) = self.chunks.pop_front() {
                self.total -= old.len();
            }
        }
        seq
    }
}

/// What a live listener (`terp attach`) hears from a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionEvent {
    Output { seq: u64, bytes: Vec<u8> },
    Exit,
}

type Listeners = Arc<Mutex<Vec<Sender<SessionEvent>>>>;

/// Send to every listener when any are attached, forgetting the ones that hung up.
fn broadcast(listeners: &Listeners, event: &SessionEvent) {
    let mut list = listeners.lock().unwrap_or_else(|e| e.into_inner());
    if !list.is_empty() {
        list.retain(|tx| tx.send(event.clone()).is_ok());
    }
}

/// Snapshot of a session's buffered output (for terminal re-attach).
#[derive(Debug, Clone, Serialize)]
pub struct SessionOutput {
    pub last_seq: u64,
    pub chunks: Vec<SessionOutputChunk>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionOutputChunk {
    pub seq: u64,
    pub b64: String,
}

/// Current visible screen, formatted for a fresh xterm instance.
#[derive(Debug, Clone, Serialize)]
pub struct SessionScreen {
    pub last_seq: u64,
    pub alternate: bool,
    /// Base64-encoded ANSI state, including colors and cursor position.
    pub contents: String,
}

/// PATH used for spawned CLIs/shells. A GUI-launched macOS app gets a minimal
/// PATH (`/usr/bin:/bin:/usr/sbin:/sbin`) that misses Homebrew, `~/.local/bin`,
/// nvm/fnm, cargo, … — so spawning `claude` / `vibe` fails with "not found".
/// Ask the user's login shell for its PATH once and merge it with the common
/// bin dirs (also outside macOS, harmlessly).
pub fn user_path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let mut parts: Vec<String> = Vec::new();
        let push = |p: &str, parts: &mut Vec<String>| {
            let p = p.trim();
            if !p.is_empty() && !parts.iter().any(|x| x == p) {
                parts.push(p.to_string());
            }
        };
        // 1) The login shell's PATH (picks up .zprofile/.zshrc/.bash_profile
        //    additions: Homebrew shellenv, nvm, fnm, bun, cargo, …).
        //    Guarded with a short timeout so slow/interactive dotfiles cannot stall startup.
        #[cfg(unix)]
        {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
            if let Some(text) = probe_shell_path(&shell, std::time::Duration::from_secs(2)) {
                for p in std::env::split_paths(&text) {
                    push(&p.to_string_lossy(), &mut parts);
                }
            }
        }
        // 2) The current process PATH.
        if let Some(cur) = std::env::var_os("PATH") {
            for p in std::env::split_paths(&cur) {
                push(&p.to_string_lossy(), &mut parts);
            }
        }
        // 3) Well-known user bin dirs (fallback when the shell probe fails).
        let home = dirs::home_dir().unwrap_or_default();
        #[cfg(unix)]
        let extras = [
            "/opt/homebrew/bin".to_string(),
            "/opt/homebrew/sbin".to_string(),
            "/usr/local/bin".to_string(),
            home.join(".local/bin").display().to_string(),
            home.join(".cargo/bin").display().to_string(),
            home.join(".bun/bin").display().to_string(),
            home.join(".deno/bin").display().to_string(),
            home.join(".npm-global/bin").display().to_string(),
            home.join("go/bin").display().to_string(),
        ];
        #[cfg(not(unix))]
        let extras = [
            home.join(".local").join("bin").display().to_string(),
            home.join(".cargo").join("bin").display().to_string(),
            home.join(".bun").join("bin").display().to_string(),
            home.join(".deno").join("bin").display().to_string(),
            home.join("go").join("bin").display().to_string(),
        ];
        for p in extras {
            push(&p, &mut parts);
        }
        std::env::join_paths(parts.iter().map(std::path::PathBuf::from))
            .map(|os| os.to_string_lossy().into_owned())
            .unwrap_or_else(|_| {
                let sep = if cfg!(windows) { ";" } else { ":" };
                parts.join(sep)
            })
    })
}

#[cfg(unix)]
fn probe_shell_path(shell: &str, timeout: std::time::Duration) -> Option<String> {
    let mut child = std::process::Command::new(shell)
        .args(["-ilc", "printf '%s' \"$PATH\""])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    let deadline = std::time::Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut stdout = child.stdout.take()?;
                let mut out = String::new();
                stdout.read_to_string(&mut out).ok()?;
                return Some(out);
            }
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// An agent executable found during Settings → Detect installed agents.
#[derive(Debug, Clone, Serialize)]
pub struct DetectedAgent {
    pub id: String,
    pub executable: String,
}

fn is_executable_file(path: &std::path::Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Find an executable without running it. Bare names use the same login-shell
/// PATH as spawned sessions; explicit paths are checked directly.
fn find_executable(program: &str) -> Option<std::path::PathBuf> {
    let path = std::path::Path::new(program);
    if path.is_absolute() || program.contains('/') || program.contains('\\') {
        return is_executable_file(path).then(|| path.to_path_buf());
    }
    std::env::split_paths(user_path())
        .map(|dir| dir.join(program))
        .find(|candidate| is_executable_file(candidate))
}

/// Detect known agents from the catalog, configured agents, and custom
/// executable overrides. Detection only inspects files; it never starts one.
pub fn detect_agents(cfg: &config::TerpConfig, candidates: &[String]) -> Vec<DetectedAgent> {
    let mut ids: Vec<String> = Vec::new();
    for id in candidates
        .iter()
        .cloned()
        .chain(config::agent_list(cfg))
        .chain(cfg.agent_executables.keys().cloned())
    {
        let id = config::agent_base(&id);
        if !id.is_empty() && !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids.into_iter()
        .filter_map(|id| {
            let executable = find_executable(&config::executable_for_agent(cfg, &id))?;
            Some(DetectedAgent {
                id,
                executable: executable.to_string_lossy().into_owned(),
            })
        })
        .collect()
}

/// The shell a "plain shell" session runs. The UI asks for `zsh -l` as its
/// default-shell placeholder; it is swapped for the user's account shell (fish,
/// …) so their own config — history, autosuggestions, completions, prompt —
/// loads, just like in Ghostty/Terminal. `HARBOR_SHELL` overrides it.
const SHELL_PLACEHOLDER: &str = "zsh";

/// Account login shell: `$TERP_SHELL` / `$HARBOR_SHELL`, else OS account shell
/// (`dscl` on macOS, `$SHELL` on Unix, PowerShell/`COMSPEC` on Windows).
fn user_shell() -> &'static str {
    static SHELL: OnceLock<String> = OnceLock::new();
    SHELL.get_or_init(|| {
        if let Ok(explicit) = std::env::var("TERP_SHELL").or_else(|_| std::env::var("HARBOR_SHELL"))
        {
            if std::path::Path::new(&explicit).is_file() {
                return explicit;
            }
        }
        #[cfg(target_os = "macos")]
        if let Some(shell) = account_shell().filter(|s| std::path::Path::new(s).is_file()) {
            return shell;
        }
        #[cfg(unix)]
        {
            if let Ok(shell) = std::env::var("SHELL") {
                if std::path::Path::new(&shell).is_file() {
                    return shell;
                }
            }
            for fallback in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
                if std::path::Path::new(fallback).is_file() {
                    return fallback.to_string();
                }
            }
            "/bin/sh".to_string()
        }
        #[cfg(windows)]
        {
            if find_executable("pwsh.exe").is_some() {
                return "pwsh.exe".to_string();
            }
            if find_executable("powershell.exe").is_some() {
                return "powershell.exe".to_string();
            }
            std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string())
        }
    })
}

/// `UserShell` from the macOS directory service (`dscl . -read ~ UserShell`).
#[cfg(target_os = "macos")]
fn account_shell() -> Option<String> {
    let home = dirs::home_dir()?;
    let out = std::process::Command::new("dscl")
        .args([".", "-read"])
        .arg(home)
        .arg("UserShell")
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout)
        .split_whitespace()
        .nth(1)
        .map(str::to_string)
}

/// Swap the default-shell placeholder for the user's shell; any other command is untouched.
pub fn resolve_command(cli: &str) -> String {
    if cli == SHELL_PLACEHOLDER {
        user_shell().to_string()
    } else {
        cli.to_string()
    }
}

/// Size every PTY (and its virtual screen) starts with, until the UI resizes it.
const PTY_ROWS: u16 = 40;
const PTY_COLS: u16 = 120;

pub struct Procs {
    sessions: Mutex<HashMap<u64, Arc<SessionHandle>>>,
}

struct SessionHandle {
    cli: String,
    is_agent: bool,
    cwd: String,
    pid: Option<u32>,
    child: Mutex<Box<dyn Child + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    /// Ring buffer of recent output chunks (seq, bytes) for re-attach replay.
    out: Arc<Mutex<OutputBuffer>>,
    /// Live listeners. Always locked after `out`, so a new listener sees every chunk exactly once.
    listeners: Listeners,
    /// Taken once at spawn: `MasterPty::take_writer` hands out the writer only once.
    writer: Mutex<Box<dyn Write + Send>>,
    /// Shared with the output reader thread so it can flip to Exited when the PTY closes.
    status: Arc<Mutex<SessionStatus>>,
    started_at: i64,
    goal: Mutex<Option<String>>,
    /// Updated by the output reader thread on every chunk (unix ms).
    last_output_at: Arc<AtomicI64>,
    conversation_id: Mutex<Option<String>>,
    /// Explicit model flag supplied at spawn, if any.
    model: Option<String>,
    /// Virtual terminal screen kept in sync with PTY output for attention detection.
    screen: Arc<Mutex<vt100::Parser>>,
    /// Last look at what runs in the foreground of a shell session.
    foreground_probe: Mutex<ForegroundProbe>,
}

/// How long a foreground check stays valid: the UI polls often, `ps` should not run on every poll.
const FOREGROUND_CHECK_TTL: std::time::Duration = std::time::Duration::from_millis(1500);

#[derive(Default)]
struct ForegroundProbe {
    at: Option<std::time::Instant>,
    agent: Option<&'static str>,
    model: Option<String>,
}

impl SessionHandle {
    fn refresh_foreground(&self) -> (Option<&'static str>, Option<String>) {
        let mut probe = self
            .foreground_probe
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if probe
            .at
            .is_some_and(|at| at.elapsed() < FOREGROUND_CHECK_TTL)
        {
            return (probe.agent, probe.model.clone());
        }
        let (agent, model) = self
            .foreground_agent_now()
            .map(|(agent, model)| (Some(agent), model))
            .unwrap_or((None, None));
        probe.agent = agent;
        probe.model = model.clone();
        probe.at = Some(std::time::Instant::now());
        (agent, model)
    }

    /// For a plain shell: `(agent, model)` currently running in its foreground.
    /// Runs outside the global `Procs::sessions` lock so `ps` cannot stall write/resize/kill.
    fn foreground_info(&self) -> (Option<&'static str>, Option<String>) {
        if self.is_agent {
            return (None, self.model.clone());
        }
        self.refresh_foreground()
    }
}

impl SessionHandle {
    /// The agent in the terminal's foreground process group (Unix only: Windows has no process groups to ask).
    #[cfg(unix)]
    fn foreground_agent_now(&self) -> Option<(&'static str, Option<String>)> {
        let shell_pid = self.pid.map(|p| p as i32);
        let leader = self
            .master
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .process_group_leader();
        leader
            .filter(|leader| Some(*leader) != shell_pid)
            .and_then(crate::foreground::foreground_agent_info)
    }

    #[cfg(not(unix))]
    fn foreground_agent_now(&self) -> Option<(&'static str, Option<String>)> {
        None
    }
}

impl Procs {
    pub fn new() -> Self {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(1_000_000);
        NEXT_ID.fetch_max(now_ms, Ordering::SeqCst);
        Procs {
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub fn list(&self) -> Vec<AgentSession> {
        // Snapshot Arcs while holding the map lock, then drop it before probing `ps`.
        let entries: Vec<(u64, Arc<SessionHandle>)> = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|(id, h)| (*id, h.clone()))
            .collect();
        entries
            .into_iter()
            .map(|(id, h)| {
                let (foreground, fg_model) = h.foreground_info();
                let cli = foreground.map_or_else(|| h.cli.clone(), String::from);
                let is_agent = foreground.is_some() || h.is_agent;
                let model = if foreground.is_some() {
                    fg_model
                } else {
                    h.model.clone()
                };
                AgentSession {
                    id,
                    cli,
                    is_agent,
                    cwd: h.cwd.clone(),
                    pid: h.pid,
                    started_at: h.started_at,
                    status: *h.status.lock().unwrap_or_else(|e| e.into_inner()),
                    goal: h.goal.lock().unwrap_or_else(|e| e.into_inner()).clone(),
                    last_output_at: h.last_output_at.load(Ordering::Relaxed),
                    conversation_id: h
                        .conversation_id
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .clone(),
                    model,
                }
            })
            .collect()
    }

    #[allow(dead_code)]
    pub fn spawn(
        &self,
        sink: Arc<dyn EventSink>,
        cli: &str,
        cwd: &str,
        args: &[String],
    ) -> Result<u64> {
        self.spawn_with_goal(sink, cli, cwd, args, None)
    }

    pub fn spawn_with_goal(
        &self,
        sink: Arc<dyn EventSink>,
        cli: &str,
        cwd: &str,
        args: &[String],
        goal: Option<String>,
    ) -> Result<u64> {
        let cfg = config::load_config().unwrap_or_default();
        self.spawn_with_goal_with_config(sink, &cfg, cli, cwd, args, goal)
    }

    /// Spawn with an already-loaded config, used by the CLI's explicit-config
    /// path and by session flows that already have the same configuration.
    pub fn spawn_with_goal_with_config(
        &self,
        sink: Arc<dyn EventSink>,
        cfg: &config::TerpConfig,
        cli: &str,
        cwd: &str,
        args: &[String],
        goal: Option<String>,
    ) -> Result<u64> {
        let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
        let program = resolve_command(&config::executable_for_agent(cfg, cli));
        let is_agent = cli != SHELL_PLACEHOLDER
            && (config::agent_list(cfg).contains(&config::agent_base(cli))
                || crate::foreground::is_agent_cli(cli));
        let mut cmd = CommandBuilder::new(&program);
        cmd.args(args);
        let model = crate::foreground::model_from_args(cli, args);
        cmd.cwd(cwd);
        // GUI-launched apps don't inherit a usable TERM; xterm needs this.
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        // …and a GUI-launched app (Finder/Dock) gets a minimal PATH without
        // Homebrew / ~/.local/bin / nvm, so agent CLIs (claude, vibe, …) were
        // "not found" when started from /Applications. Give children the
        // login shell's PATH.
        cmd.env("PATH", user_path());
        // Per-agent environment from `[agent_env.<agent>]` in the config.
        for (key, value) in config::env_for_agent(cfg, cli) {
            cmd.env(key, value);
        }
        // Lets agent lifecycle hooks call `terp signal` without guessing their session id.
        cmd.env("TERP_SESSION_ID", id.to_string());

        let pair = portable_pty::native_pty_system()
            .openpty(PtySize {
                rows: PTY_ROWS,
                cols: PTY_COLS,
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("openpty")?;
        let child = pair.slave.spawn_command(cmd).context("spawn agent")?;
        let pid = child.process_id();
        let master = pair.master;
        let writer = master.take_writer().context("take pty writer")?;

        let started_at = chrono::Utc::now().timestamp();

        // Stream output → Tauri event `session://output/<id>`.
        // Payload is base64 of the raw bytes: PTY chunks can split UTF-8
        // multi-byte sequences and escape sequences; xterm.js has its own
        // incremental UTF-8/parser state and must see the raw bytes.
        let status = Arc::new(Mutex::new(SessionStatus::Running));
        let out = Arc::new(Mutex::new(OutputBuffer::default()));
        let listeners: Listeners = Arc::new(Mutex::new(Vec::new()));
        let last_output_at = Arc::new(AtomicI64::new(chrono::Utc::now().timestamp_millis()));
        let screen = Arc::new(Mutex::new(vt100::Parser::new(PTY_ROWS, PTY_COLS, 0)));
        {
            use base64::Engine as _;
            let mut reader = master.try_clone_reader().context("clone pty reader")?;
            let sink = sink.clone();
            let status = status.clone();
            let out = out.clone();
            let listeners = listeners.clone();
            let last_output_at = last_output_at.clone();
            let screen = screen.clone();
            std::thread::spawn(move || {
                let mut visible_output = crate::activity::VisibleOutput::default();
                let mut buf = [0u8; 8192];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let bytes = buf[..n].to_vec();
                            // Only visible output counts: a blinking cursor is not the agent doing something.
                            if visible_output.feed(&bytes) {
                                last_output_at.store(
                                    chrono::Utc::now().timestamp_millis(),
                                    Ordering::Relaxed,
                                );
                            }
                            screen
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .process(&bytes);
                            let seq = {
                                let mut buffer = out.lock().unwrap_or_else(|e| e.into_inner());
                                let has_listeners = !listeners
                                    .lock()
                                    .unwrap_or_else(|e| e.into_inner())
                                    .is_empty();
                                let seq = buffer.push(bytes.clone());
                                if has_listeners {
                                    broadcast(
                                        &listeners,
                                        &SessionEvent::Output {
                                            seq,
                                            bytes: bytes.clone(),
                                        },
                                    );
                                }
                                seq
                            };
                            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                            sink.emit(
                                &format!("session://output/{id}"),
                                serde_json::json!({ "seq": seq, "b64": b64 }),
                            );
                        }
                        Err(_) => break,
                    }
                }
                *status.lock().unwrap_or_else(|e| e.into_inner()) = SessionStatus::Exited;
                {
                    let _ordered = out.lock().unwrap_or_else(|e| e.into_inner());
                    broadcast(&listeners, &SessionEvent::Exit);
                }
                sink.emit(&format!("session://exit/{id}"), serde_json::Value::Null);
            });
        }

        let handle = Arc::new(SessionHandle {
            cli: if cli == SHELL_PLACEHOLDER || cli.contains('/') || cli.contains('\\') {
                std::path::Path::new(&program)
                    .file_name()
                    .map_or_else(|| cli.to_string(), |n| n.to_string_lossy().into_owned())
            } else {
                cli.to_string()
            },
            is_agent,
            cwd: cwd.to_string(),
            pid,
            child: Mutex::new(child),
            master: Mutex::new(master),
            out,
            listeners,
            writer: Mutex::new(writer),
            status,
            started_at,
            goal: Mutex::new(goal),
            last_output_at,
            screen,
            conversation_id: Mutex::new(None),
            model,
            foreground_probe: Mutex::new(ForegroundProbe::default()),
        });
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, handle);
        Ok(id)
    }

    fn handle(&self, id: u64) -> Option<Arc<SessionHandle>> {
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&id)
            .cloned()
    }

    /// Snapshot of the buffered output of a session (replay on (re)attach).
    pub fn output_snapshot(&self, id: u64) -> Option<SessionOutput> {
        use base64::Engine as _;
        let h = self.handle(id)?;
        let buf = h.out.lock().unwrap_or_else(|e| e.into_inner());
        let chunks = buf
            .chunks
            .iter()
            .map(|(seq, data)| SessionOutputChunk {
                seq: *seq,
                b64: base64::engine::general_purpose::STANDARD.encode(data),
            })
            .collect();
        Some(SessionOutput {
            last_seq: buf.last_seq,
            chunks,
        })
    }

    /// Listen to a session: what it has printed so far (to redraw from) and then everything new.
    /// The receiver disconnects when the session is gone.
    pub fn subscribe(&self, id: u64) -> Option<(SessionOutput, Receiver<SessionEvent>)> {
        use base64::Engine as _;
        let h = self.handle(id)?;
        let buffer = h.out.lock().unwrap_or_else(|e| e.into_inner());
        let (tx, rx) = channel();
        if *h.status.lock().unwrap_or_else(|e| e.into_inner()) == SessionStatus::Exited {
            let _ = tx.send(SessionEvent::Exit);
        } else {
            h.listeners
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(tx);
        }
        let chunks = buffer
            .chunks
            .iter()
            .map(|(seq, data)| SessionOutputChunk {
                seq: *seq,
                b64: base64::engine::general_purpose::STANDARD.encode(data),
            })
            .collect();
        Some((
            SessionOutput {
                last_seq: buffer.last_seq,
                chunks,
            },
            rx,
        ))
    }

    /// Current visible screen as formatted ANSI, for reattaching a terminal
    /// without replaying stale full-screen output at a different size.
    pub fn screen_snapshot(&self, id: u64) -> Option<SessionScreen> {
        use base64::Engine as _;
        let h = self.handle(id)?;
        let buffer = h.out.lock().unwrap_or_else(|e| e.into_inner());
        let last_seq = buffer.last_seq;
        let parser = h.screen.lock().unwrap_or_else(|e| e.into_inner());
        let screen = parser.screen();
        let mut contents = screen.state_formatted();
        contents.extend_from_slice(&screen.cursor_state_formatted());
        Some(SessionScreen {
            last_seq,
            alternate: screen.alternate_screen(),
            contents: base64::engine::general_purpose::STANDARD.encode(contents),
        })
    }

    /// The text on a session's screen right now, one entry per row (trailing blanks trimmed); None when unknown.
    pub fn screen_lines(&self, id: u64) -> Option<Vec<String>> {
        let h = self.handle(id)?;
        let parser = h.screen.lock().unwrap_or_else(|e| e.into_inner());
        Some(
            parser
                .screen()
                .rows(0, parser.screen().size().1)
                .map(|row| row.trim_end().to_string())
                .collect(),
        )
    }

    /// Rename a session's goal (user-edited tab title).
    pub fn set_goal(&self, id: u64, goal: Option<String>) -> Result<()> {
        if let Some(h) = self.handle(id) {
            *h.goal.lock().unwrap_or_else(|e| e.into_inner()) = goal;
        }
        Ok(())
    }

    /// Remember which conversation a session runs, so a restart can resume exactly it.
    pub fn set_conversation_id(&self, id: u64, conversation_id: Option<String>) {
        if let Some(h) = self.handle(id) {
            *h.conversation_id.lock().unwrap_or_else(|e| e.into_inner()) = conversation_id;
        }
    }

    pub fn write(&self, id: u64, data: &str) -> Result<()> {
        if let Some(h) = self.handle(id) {
            let mut writer = h.writer.lock().unwrap_or_else(|e| e.into_inner());
            writer.write_all(data.as_bytes())?;
            writer.flush()?;
        }
        Ok(())
    }

    pub fn resize(&self, id: u64, rows: u16, cols: u16) -> Result<()> {
        if let Some(h) = self.handle(id) {
            h.master
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })?;
            h.screen
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .set_size(rows, cols);
        }
        Ok(())
    }

    pub fn kill(&self, id: u64) -> Result<()> {
        let removed = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
        if let Some(h) = removed {
            let _ = h.child.lock().unwrap_or_else(|e| e.into_inner()).kill();
        }
        Ok(())
    }
}

impl Default for Procs {
    fn default() -> Self {
        Self::new()
    }
}

/// Shared handle stored in Tauri managed state.
pub type SharedProcs = Arc<Procs>;

#[cfg(test)]
mod shell_resolution_tests {
    use super::*;

    #[test]
    fn placeholder_becomes_the_user_shell() {
        assert_eq!(resolve_command("zsh"), user_shell());
    }

    #[test]
    fn other_commands_are_left_alone() {
        assert_eq!(resolve_command("claude"), "claude");
        assert_eq!(resolve_command("/bin/bash"), "/bin/bash");
    }

    #[test]
    fn detection_includes_only_existing_custom_executables() {
        let dir = tempfile::tempdir().unwrap();
        let executable = dir.path().join("my-agent");
        std::fs::write(&executable, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = std::fs::metadata(&executable).unwrap().permissions();
            permissions.set_mode(0o755);
            std::fs::set_permissions(&executable, permissions).unwrap();
        }
        let missing = dir.path().join("missing-agent");
        let mut cfg = config::TerpConfig::default();
        cfg.agent_executables.insert(
            "my-agent".to_string(),
            executable.to_string_lossy().into_owned(),
        );
        cfg.agent_executables.insert(
            "missing-agent".to_string(),
            missing.to_string_lossy().into_owned(),
        );

        let found = detect_agents(&cfg, &[]);
        assert!(found.iter().any(|agent| agent.id == "my-agent"));
        assert!(!found.iter().any(|agent| agent.id == "missing-agent"));
    }
}
