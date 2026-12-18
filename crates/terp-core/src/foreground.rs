//! Which agent CLI, if any, a shell session is running right now (you typed `claude` in a plain shell).

use std::path::Path;
use std::process::Command;

/// Agent CLIs to recognise; mirrors `AGENT_CLIS` in the UI.
const AGENTS: &[&str] = &[
    "claude",
    "vibe",
    "codex",
    "gemini",
    "opencode",
    "hermes",
    "copilot",
    "pi",
    "qwen",
    "kilocode",
    "grok",
    "jcode",
    "cursor-agent",
    "kimi",
    "amazon-q",
    "devin",
    "cline",
    "aider",
    "cn",
    "goose",
    "roo",
    "gptme",
    "letta",
    "auggie",
];

/// Agents shipped as scripts run through an interpreter: their package folder names them.
const PACKAGE_DIRS: &[(&str, &str)] = &[
    ("claude-code", "claude"),
    ("gemini-cli", "gemini"),
    ("qwen-code", "qwen"),
    ("opencode-ai", "opencode"),
    ("codex", "codex"),
];

const INTERPRETERS: &[&str] = &["node", "bun", "deno", "python", "npx", "bunx", "uv", "uvx"];
/// Shells running a wrapper script (`/bin/sh /opt/bin/codex`); matched by exact name, never as a prefix.
const SCRIPT_SHELLS: &[&str] = &["sh", "bash", "zsh", "fish", "dash"];

fn basename(token: &str) -> String {
    let name = Path::new(token)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    // Scripts: "index.js", "codex.mjs" — compare without the extension.
    match name.rsplit_once('.') {
        Some((stem, "js" | "mjs" | "cjs" | "py" | "ts")) => stem.to_string(),
        _ => name,
    }
}

fn known_agent(name: &str) -> Option<&'static str> {
    AGENTS.iter().copied().find(|agent| *agent == name)
}

pub fn is_agent_cli(cli: &str) -> bool {
    known_agent(&basename(cli)).is_some()
}

/// The agent named by a process command line (`claude --model x`, `node …/gemini-cli/dist/index.js`).
pub fn agent_in_command(command: &str) -> Option<&'static str> {
    let mut tokens = command.split_whitespace();
    let program = tokens.next()?;
    let name = basename(program);
    if let Some(agent) = known_agent(&name) {
        return Some(agent);
    }
    if !(INTERPRETERS.iter().any(|i| name.starts_with(i)) || SCRIPT_SHELLS.contains(&name.as_str()))
    {
        return None;
    }
    let script = tokens.find(|t| !t.starts_with('-'))?;
    if let Some(agent) = known_agent(&basename(script)) {
        return Some(agent);
    }
    let lowered = script.to_lowercase();
    PACKAGE_DIRS
        .iter()
        .find(|(dir, _)| lowered.split('/').any(|part| part == *dir))
        .map(|(_, agent)| *agent)
}

/// Extract an explicitly chosen model from agent spawn arguments.
///
/// Terp does not guess a model from the CLI's configuration or terminal text:
/// if no model flag was supplied, the session uses the agent's default model.
pub fn model_from_args(cli: &str, args: &[String]) -> Option<String> {
    if !is_agent_cli(cli) {
        return None;
    }
    model_from_tokens(args)
}

fn model_from_tokens(args: &[String]) -> Option<String> {
    let mut index = 0;
    while index < args.len() {
        let arg = &args[index];
        if arg == "--" {
            break;
        }
        let value = match arg.as_str() {
            "--model" | "--model-name" | "-m" => {
                index += 1;
                args.get(index)
                    .filter(|value| !value.starts_with('-'))
                    .cloned()
            }
            _ => {
                if let Some(value) = arg
                    .strip_prefix("--model=")
                    .or_else(|| arg.strip_prefix("--model-name="))
                    .or_else(|| arg.strip_prefix("-m="))
                {
                    Some(value.to_string())
                } else if arg.starts_with("-m") && !arg.starts_with("--") && arg.len() > 2 {
                    Some(arg[2..].to_string())
                } else {
                    None
                }
            }
        };
        if let Some(value) = value.filter(|value| !value.is_empty()) {
            return Some(value);
        }
        index += 1;
    }
    None
}

/// Extract a model flag from a process command line, including interpreter wrappers.
pub fn model_in_command(command: &str) -> Option<String> {
    let args = command
        .split_whitespace()
        .map(str::to_string)
        .collect::<Vec<_>>();
    model_from_tokens(&args)
}

/// The agent and explicit model running as the foreground job whose leader is `pid`.
pub fn foreground_agent_info(pid: i32) -> Option<(&'static str, Option<String>)> {
    let out = Command::new("ps")
        .args(["-o", "command=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    let command = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let agent = agent_in_command(&command)?;
    Some((agent, model_in_command(&command)))
}

/// The agent running as the foreground job whose process-group leader is `pid`.
pub fn foreground_agent(pid: i32) -> Option<&'static str> {
    foreground_agent_info(pid).map(|(agent, _)| agent)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_agent_binaries() {
        assert_eq!(agent_in_command("claude --model opus"), Some("claude"));
        assert_eq!(agent_in_command("/Users/x/.local/bin/vibe"), Some("vibe"));
        assert_eq!(agent_in_command("opencode"), Some("opencode"));
    }

    #[test]
    fn agents_run_by_an_interpreter() {
        assert_eq!(
            agent_in_command(
                "node /opt/homebrew/lib/node_modules/@google/gemini-cli/dist/index.js"
            ),
            Some("gemini")
        );
        assert_eq!(
            agent_in_command("node /usr/lib/node_modules/@openai/codex/bin/codex.js --full-auto"),
            Some("codex")
        );
        assert_eq!(agent_in_command("python3 -m aider"), Some("aider"));
        assert_eq!(
            agent_in_command("python3 /usr/bin/aider --yes"),
            Some("aider")
        );
        assert_eq!(agent_in_command("/bin/sh /opt/bin/claude"), Some("claude"));
        assert_eq!(
            agent_in_command("node --inspect /x/@anthropic-ai/claude-code/cli.js"),
            Some("claude")
        );
    }

    #[test]
    fn everything_else_is_not_an_agent() {
        for command in [
            "fish",
            "-fish",
            "vim notes.md",
            "node server.js",
            "git log",
            "sleep 30",
            "",
            "npm test",
        ] {
            assert_eq!(agent_in_command(command), None, "{command}");
        }
    }

    #[test]
    fn spawn_programs_are_classified_by_name() {
        assert!(is_agent_cli("claude"));
        assert!(is_agent_cli("/usr/local/bin/codex"));
        assert!(!is_agent_cli("fish"));
    }

    #[test]
    fn explicit_models_are_read_from_agent_args() {
        let args = |values: &[&str]| {
            values
                .iter()
                .map(|value| value.to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            model_from_args("claude", &args(&["--model", "sonnet-4-5"])),
            Some("sonnet-4-5".to_string())
        );
        assert_eq!(
            model_from_args("vibe", &args(&["--model=mistral-small-latest"])),
            Some("mistral-small-latest".to_string())
        );
        assert_eq!(
            model_from_args("codex", &args(&["-m", "gpt-5-codex"])),
            Some("gpt-5-codex".to_string())
        );
        assert_eq!(model_from_args("claude", &args(&["--continue"])), None);
        assert_eq!(model_from_args("zsh", &args(&["--model", "ignored"])), None);
        assert_eq!(
            model_from_args("claude", &args(&["--", "--model", "prompt"])),
            None
        );
        assert_eq!(
            model_in_command("node /opt/gemini-cli/dist/index.js --model gemini-3-pro"),
            Some("gemini-3-pro".to_string())
        );
    }
}
