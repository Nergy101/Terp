//! The `terp` command line: check on and steer the agents that Terp runs.
mod data;
mod doctor;
mod render;
mod splash;
mod style;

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
    Ls {
        /// Include past sessions
        #[arg(long)]
        all: bool,
    },
    /// Shell-prompt segment from the status file (fast, empty when idle)
    Prompt,
    /// Check that the app, the socket and the CLI work together
    Doctor,
    /// Print a shell completion script
    Completions { shell: Shell },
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
    let cli = Cli::parse();
    let style = Style::detect(cli.no_color);
    match cli.command {
        None => home(&cli, style),
        Some(Command::Status { watch }) => status(&cli, style, watch),
        Some(Command::Ls { all }) => ls(&cli, style, all),
        Some(Command::Prompt) => prompt(),
        Some(Command::Doctor) => doctor_cmd(&cli, style),
        Some(Command::Completions { shell }) => {
            clap_complete::generate(shell, &mut Cli::command(), "terp", &mut std::io::stdout());
            ExitCode::SUCCESS
        }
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
            print_json(&report);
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
        print_json(&checks);
    } else {
        print!("{}", doctor::render(&checks, style));
    }
    if checks.iter().all(|c| c.ok) {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(EXIT_ERROR)
    }
}
