//! "Begin existing work" — the 5-step flow from the handover:
//! repo → paste number → branch + worktree → spawn planning agent + gather context → plan in Terp.
use anyhow::{Context, Result};
use regex::Regex;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct BeginWorkResult {
    pub repo: String,
    pub number: String,
    pub branch: String,
    pub worktree_path: String,
    pub ticket_title: Option<String>,
    pub context_bundle: ContextBundle,
    pub reused: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContextBundle {
    pub ticket: Option<String>,
    pub comments: Vec<String>,
    pub linked_prs: Vec<String>,
    pub board_card: Option<String>,
    pub docs: Vec<String>,
    pub git_log: Vec<String>,
    pub status: String,
}

/// Build a branch name `<number>-<slug>` — slug = first 3–4 content words of the title, kebab-case.
pub fn branch_name(number: &str, title: &str) -> String {
    let stopwords: [&str; 26] = [
        "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "at", "by", "from",
        "is", "are", "was", "were", "be", "been", "it", "this", "that", "as", "add", "update",
    ];
    let words: Vec<String> = title
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty() && !stopwords.contains(w))
        .map(|w| w.to_string())
        .collect();
    let slug_words: Vec<&str> = words.iter().take(4).map(|s| s.as_str()).collect();
    let slug = slug_words.join("-");
    if slug.is_empty() {
        format!("{number}-work")
    } else {
        format!("{number}-{slug}")
    }
}

/// Run the begin-work flow (synchronously; the agent spawn + plan step is M3).
pub fn run(repo_path: &str, number: &str) -> Result<BeginWorkResult> {
    let repo = Path::new(repo_path);
    if !repo.join(".git").exists() {
        anyhow::bail!("not a git repo: {repo_path}");
    }

    // Validate the number format (digits or TEAM-123).
    let valid = Regex::new(r"^\d+$|^[A-Z]+-\d+$").unwrap();
    if !valid.is_match(number) {
        anyhow::bail!("invalid ticket number: {number}");
    }

    // Look up the ticket title via the configured tracker (best-effort in M1).
    let cfg = crate::config::load_config().unwrap_or_default();
    let root_key = cfg
        .roots
        .keys()
        .find(|k| {
            crate::config::expand_root(k)
                .map(|r| repo.starts_with(&r))
                .unwrap_or(false)
        })
        .cloned();
    let ticket_title =
        fetch_ticket_title(&cfg, root_key.as_deref(), repo_path, number).unwrap_or(None);

    let branch = branch_name(number, ticket_title.as_deref().unwrap_or(number));

    // Reuse existing branch/worktree if present.
    let trees = crate::git::list_worktrees(repo)?;
    let reused = trees.iter().any(|t| t.branch == branch);
    let worktree_path = if reused {
        trees
            .iter()
            .find(|t| t.branch == branch)
            .map(|t| t.path.clone())
            .unwrap_or_default()
    } else {
        let out = std::process::Command::new("git")
            .args([
                "worktree",
                "add",
                "-b",
                &branch,
                &format!("../{branch}"),
                "HEAD",
            ])
            .current_dir(repo)
            .output()
            .context("git worktree add")?;
        if !out.status.success() {
            anyhow::bail!(
                "git worktree add failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        format!("../{branch}")
    };

    // Gather context bundle from the worktree (absolute path so the planning
    // session can be spawned there directly).
    let wt_abs = repo
        .join(&worktree_path)
        .canonicalize()
        .unwrap_or_else(|_| repo.to_path_buf());
    let context_bundle = gather_context(&wt_abs);

    Ok(BeginWorkResult {
        repo: repo_path.to_string(),
        number: number.to_string(),
        branch,
        worktree_path: wt_abs.display().to_string(),
        ticket_title,
        context_bundle,
        reused,
    })
}

fn fetch_ticket_title(
    cfg: &crate::config::TerpConfig,
    root_key: Option<&str>,
    project_path: &str,
    number: &str,
) -> Result<Option<String>> {
    // Use the root's configured tracker first; fall back to GitHub `gh` for
    // plain numeric ids (zero-config).
    let kind =
        root_key.and_then(|k| crate::adapters::tracker::tracker_for_root(cfg, k, project_path));
    let repo = cfg
        .roots
        .get(root_key.unwrap_or(""))
        .and(root_key)
        .and_then(crate::config::expand_root);
    let team = root_key
        .and_then(|k| cfg.roots.get(k))
        .and_then(|r| r.team.clone());
    let repo_path = repo.as_deref().unwrap_or_else(|| Path::new("."));
    if let Some(k) = kind {
        if let Ok(issue) =
            crate::adapters::tracker::fetch_issue_with(k, repo_path, number, team.as_deref())
        {
            if !issue.title.trim().is_empty() {
                return Ok(Some(issue.title));
            }
        }
    }
    if number.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(out) = std::process::Command::new("gh")
            .args(["issue", "view", number, "--json", "title", "--jq", ".title"])
            .output()
        {
            if out.status.success() {
                let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !t.is_empty() {
                    return Ok(Some(t));
                }
            }
        }
    }
    Ok(None)
}

fn gather_context(worktree: &Path) -> ContextBundle {
    let docs = [
        "AGENTS.md",
        "CLAUDE.md",
        "README.md",
        ".vibe",
        ".omp",
        ".junie",
    ]
    .iter()
    .filter(|f| worktree.join(f).exists())
    .map(|f| f.to_string())
    .collect();

    let git_log = crate::git::recent_log(worktree, 30)
        .map(|cs| {
            cs.iter()
                .map(|c| format!("{} {}", c.short, c.subject))
                .collect()
        })
        .unwrap_or_default();

    let status = std::process::Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(worktree)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    ContextBundle {
        ticket: None,
        comments: Vec::new(),
        linked_prs: Vec::new(),
        board_card: None,
        docs,
        git_log,
        status,
    }
}
