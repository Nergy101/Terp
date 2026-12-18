//! The `terp` command line: check on and steer the agents that Terp runs.
mod attach;
mod control;
mod data;
mod doctor;
mod render;
mod splash;
mod style;
mod wait;
mod workflow;

use std::process::ExitCode;
use std::time::Duration;

use clap::{CommandFactory, Parser, Subcommand};
use clap_complete::Shell;

use style::Style;

/// Exit codes: 0 ok, 1 error, 2 usage (clap), 3 app not running (with --no-launch), 10 needs you, 124 timeout.
pub const EXIT_ERROR: u8 = 1;

#[derive(Parser)]
#[command(
    name = "terp",
    version,
    about = "Your calm spot above the swarm: check on and steer the agents Terp runs",
    after_help = "Exit codes: 0 ok · 1 error · 2 usage · 3 app not running · 10 needs you · 124 timeout"
)]
pub struct Cli {
    /// Print JSON instead of text
    #[arg(long, global = true)]
    json: bool,
    /// No colour (also: NO_COLOR)
    #[arg(long, global = true)]
    no_color: bool,
    /// Print less (no splash, no hints)
    #[arg(short, long, global = true)]
    quiet: bool,
    /// Don't start Terp when it isn't running (exit code 3 instead)
    #[arg(long, global = true)]
    no_launch: bool,
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Agents running, who needs you, repos needing attention
    Status {
        /// Keep refreshing
        #[arg(long)]
        watch: bool,
    },
    /// List sessions
    #[command(visible_alias = "list")]
    Ls {
        /// Include past sessions
        #[arg(long)]
        all: bool,
    },
    /// Open a repo in Terp (default: the git root of the current folder); starts Terp if needed
    Open { path: Option<std::path::PathBuf> },
    /// Start an agent, optionally in a new worktree; prints the session id
    New {
        /// A configured agent (claude, vibe, …) or `shell`
        agent: String,
        /// Folder to start in (default: the current folder)
        #[arg(long)]
        cwd: Option<std::path::PathBuf>,
        /// Create this branch as a new worktree next to the repo and start there
        #[arg(long)]
        worktree: Option<String>,
        /// The agent's mode (permission mode, approval policy, …)
        #[arg(long)]
        mode: Option<String>,
        /// Title for the session
        #[arg(long)]
        goal: Option<String>,
        /// Extra arguments for the agent, after `--`
        #[arg(last = true)]
        args: Vec<String>,
    },
    /// Use a running session from this terminal (Ctrl-] to let go; it keeps running)
    Attach {
        /// A session id, or the agent or project name of exactly one session
        target: String,
    },
    /// Wait until an agent needs you or has finished (exit 10 needs you, 124 timeout)
    Wait {
        /// A session id, or the agent or project name of exactly one session (default: every running agent)
        target: Option<String>,
        /// Return when the first one is done instead of the last
        #[arg(long)]
        any: bool,
        /// Give up after this many seconds
        #[arg(long, value_name = "SECONDS")]
        timeout: Option<u64>,
    },
    /// Type into a session, e.g. answer `1`
    Send {
        id: u64,
        text: String,
        /// Press Enter after the text
        #[arg(long)]
        enter: bool,
    },
    /// Report agent state from a lifecycle hook (needs-input, working, idle, done)
    Signal {
        /// One of: needs-input, working, idle, done
        state: String,
        /// Session id (defaults to $TERP_SESSION_ID)
        #[arg(long)]
        session: Option<u64>,
        /// Optional summary line shown in the notification
        #[arg(long)]
        message: Option<String>,
    },
    /// Stop a session
    Kill {
        id: u64,
        /// Don't ask
        #[arg(short = 'y', long)]
        yes: bool,
    },
    /// Shell-prompt segment from the status file (fast, empty when idle)
    Prompt,
    /// Check that the app, the socket and the CLI work together
    Doctor,
    /// Multi-agent workflows: sequences of agent steps, or races between agents
    Workflow {
        #[command(subcommand)]
        action: WorkflowAction,
    },
    /// Print a shell completion script
    Completions { shell: Shell },
}

#[derive(Subcommand)]
pub enum WorkflowAction {
    /// List configured workflows
    List,
    /// Start a workflow run (in the git root of the current folder unless --cwd)
    Run {
        /// Workflow name from `[[workflows]]` in ~/.terp/config.toml
        name: String,
        /// Goal text (required unless --ticket)
        #[arg(long)]
        goal: Option<String>,
        /// Ticket number to begin from (sequence workflows; sets up branch + context)
        #[arg(long)]
        ticket: Option<String>,
        /// Folder to run in (default: the git root of the current folder)
        #[arg(long)]
        cwd: Option<std::path::PathBuf>,
    },
    /// Show workflow runs (or one run by id/prefix)
    Status {
        /// Run id or unique prefix
        run: Option<String>,
    },
    /// Wait until a run completes or pauses needing you (exit 10 needs you, 124 timeout)
    Wait {
        /// Run id or unique prefix
        run: String,
        /// Give up after this many seconds
        #[arg(long, value_name = "SECONDS")]
        timeout: Option<u64>,
    },
    /// Cancel a run (its session keeps running unless --kill)
    Cancel {
        /// Run id or unique prefix
        run: String,
        /// Also stop the run's live agent session
        #[arg(long)]
        kill: bool,
    },
    /// Cherry-pick a winning race lane's commits onto the run's base
    CherryPick {
        /// Run id or unique prefix
        run: String,
        /// Winning lane (agent name)
        agent: String,
    },
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn print_json<T: serde::Serialize>(value: &T) -> ExitCode {
    match serde_json::to_string_pretty(value) {
        Ok(text) => {
            println!("{text}");
            ExitCode::SUCCESS
        }
        Err(e) => fail(&e.to_string()),
    }
}

fn fail(message: &str) -> ExitCode {
    eprintln!("terp: {message}");
    ExitCode::from(EXIT_ERROR)
}

pub fn run() -> ExitCode {
    let mut cli = Cli::parse();
    let style = Style::detect(cli.no_color);
    match cli.command.take() {
        None => home(&cli, style),
        Some(Command::Status { watch }) => status(&cli, style, watch),
        Some(Command::Ls { all }) => ls(&cli, style, all),
        Some(Command::Open { path }) => control::exit_code(control::open(path, cli.no_launch)),
        Some(Command::New {
            agent,
            cwd,
            worktree,
            mode,
            goal,
            args,
        }) => new_session(
            &cli,
            control::NewSession {
                agent,
                cwd,
                worktree,
                mode,
                goal,
                args,
            },
        ),
        Some(Command::Attach { target }) => control::exit_code(
            attach::resolve(&target, cli.no_launch)
                .and_then(|id| attach::attach(id, cli.no_launch)),
        ),
        Some(Command::Wait {
            target,
            any,
            timeout,
        }) => wait::run(target, any, timeout, cli.json, cli.quiet, cli.no_launch),
        Some(Command::Send { id, text, enter }) => {
            control::exit_code(control::send(id, &text, enter, cli.no_launch))
        }
        Some(Command::Signal {
            state,
            session,
            message,
        }) => control::exit_code(control::signal(&state, session, message, cli.no_launch)),
        Some(Command::Kill { id, yes }) => {
            control::exit_code(control::kill(id, yes, style, cli.no_launch))
        }
        Some(Command::Workflow { action }) => workflow::dispatch(&cli, action),
        Some(Command::Prompt) => prompt(),
        Some(Command::Doctor) => doctor_cmd(&cli, style),
        Some(Command::Completions { shell }) => {
            clap_complete::generate(shell, &mut Cli::command(), "terp", &mut std::io::stdout());
            ExitCode::SUCCESS
        }
    }
}

fn new_session(cli: &Cli, request: control::NewSession) -> ExitCode {
    match control::new_session(request, cli.no_launch) {
        Ok(started) if cli.json => print_json(&started),
        Ok(started) => {
            println!("{}", started["id"]);
            ExitCode::SUCCESS
        }
        Err(failure) => control::exit_code(Err(failure)),
    }
}

/// `terp` alone: the splash and one status line.
fn home(cli: &Cli, style: Style) -> ExitCode {
    let report = data::status_report(now_ms());
    if cli.json {
        return print_json(&report);
    }
    if !cli.quiet {
        let repos = data::offline_projects().map_or(0, |p| p.len());
        splash::print_splash(
            env!("CARGO_PKG_VERSION"),
            repos,
            report.agents_running,
            style.color,
        );
        println!();
    }
    print!("{}", render::status_text(&report, style));
    if !report.app_running && !cli.quiet {
        println!(
            "{}",
            style.dim("Start the app with `terp open`, then try `terp status`.")
        );
    }
    ExitCode::SUCCESS
}

fn status(cli: &Cli, style: Style, watch: bool) -> ExitCode {
    loop {
        let report = data::status_report(now_ms());
        if cli.json {
            let _ = print_json(&report);
        } else {
            if watch {
                print!("\x1b[2J\x1b[H");
            }
            print!("{}", render::status_text(&report, style));
        }
        if !watch {
            return ExitCode::SUCCESS;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

fn ls(cli: &Cli, style: Style, all: bool) -> ExitCode {
    let live = match data::connect() {
        Ok(mut client) => match data::live_sessions(&mut client) {
            Ok(sessions) => sessions,
            Err(e) => return fail(&e.to_string()),
        },
        Err(_) => vec![],
    };
    let history = if all { data::history() } else { vec![] };
    if cli.json {
        return print_json(&serde_json::json!({ "sessions": live, "history": history }));
    }
    print!(
        "{}",
        render::sessions_table(&live, &history, now_ms() / 1000, style)
    );
    ExitCode::SUCCESS
}

/// Reads only `status.json`: no socket, no database, so it is cheap enough for every prompt.
fn prompt() -> ExitCode {
    let status = crate::status::status_path()
        .ok()
        .and_then(|path| crate::status::read_fresh(&path, now_ms() / 1000));
    if let Some(status) = status {
        let segment = render::prompt_segment(status.agents_running, status.needs_you.len());
        if !segment.is_empty() {
            println!("{segment}");
        }
    }
    ExitCode::SUCCESS
}

fn doctor_cmd(cli: &Cli, style: Style) -> ExitCode {
    let checks = doctor::run_checks();
    if cli.json {
        let _ = print_json(&checks);
    } else {
        print!("{}", doctor::render(&checks, style));
    }
    if checks.iter().all(|c| c.ok) {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(EXIT_ERROR)
    }
}
