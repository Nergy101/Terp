//! Pull requests via the GitHub CLI (`gh pr …`).
//!
//! Lists open PRs per repo, flags dependency-bot PRs (dependabot / renovate),
//! summarises mergeable state + CI checks, merges PRs and builds agent prompts
//! for fixing bot PRs (conflict resolution / rebasing onto the base branch).
//!
//! `gh` is optional: listing PRs needs the GitHub API, so without `gh` the list
//! comes back empty (git alone cannot enumerate PRs); merging needs `gh` and
//! fails with a clear message; creating a PR falls back to git + a compare URL
//! (see `git::create_pr`).
use anyhow::{Context, Result};
use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct PrInfo {
    /// Project path (absolute) the PR belongs to.
    pub repo: String,
    pub repo_name: String,
    pub number: u64,
    pub title: String,
    pub author: String,
    /// `"dependabot"` | `"renovate"` when the author is a dependency bot.
    pub bot: Option<String>,
    pub url: String,
    pub head_ref: String,
    pub base_ref: String,
    pub draft: bool,
    /// GitHub's mergeable verdict: MERGEABLE | CONFLICTING | UNKNOWN.
    pub mergeable: String,
    /// Overall CI state: passing | failing | pending | none.
    pub checks: String,
    pub created_at: String,
    pub updated_at: String,
}

/// Detect which dependency bot authored a PR (by login / branch name).
fn bot_kind(author: &str, head_ref: &str) -> Option<String> {
    let a = author.to_lowercase();
    let h = head_ref.to_lowercase();
    if a.contains("dependabot") || h.starts_with("dependabot/") {
        Some("dependabot".into())
    } else if a.contains("renovate") || h.starts_with("renovate/") {
        Some("renovate".into())
    } else {
        None
    }
}

/// Overall CI verdict from `gh pr list`'s `statusCheckRollup` array.
fn checks_state(v: &serde_json::Value) -> &'static str {
    let Some(arr) = v.get("statusCheckRollup").and_then(|x| x.as_array()) else {
        return "none";
    };
    if arr.is_empty() {
        return "none";
    }
    let mut pending = false;
    for c in arr {
        // CheckRun: { status: "COMPLETED", conclusion: "SUCCESS" | "FAILURE" | ... }
        // StatusContext: { state: "SUCCESS" | "FAILURE" | "PENDING" }
        let status = c
            .get("status")
            .or_else(|| c.get("state"))
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_uppercase();
        let conclusion = c
            .get("conclusion")
            .or_else(|| c.get("state"))
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_uppercase();
        if [
            "FAILURE",
            "ERROR",
            "TIMED_OUT",
            "CANCELLED",
            "ACTION_REQUIRED",
            "STARTUP_FAILURE",
        ]
        .contains(&conclusion.as_str())
        {
            return "failing";
        }
        if !["COMPLETED", "SUCCESS"].contains(&status.as_str())
            || matches!(
                conclusion.as_str(),
                "" | "PENDING" | "QUEUED" | "IN_PROGRESS"
            )
        {
            // A completed check with conclusion SUCCESS is fine; anything else unfinished → pending.
            if conclusion == "SUCCESS" && status == "COMPLETED" {
                continue;
            }
            pending = true;
        }
    }
    if pending {
        "pending"
    } else {
        "passing"
    }
}

/// Run `gh` in `dir`, returning stdout. Errors carry gh's stderr.
fn gh(dir: &Path, args: &[&str]) -> Result<String> {
    let out = Command::new("gh")
        .args(args)
        .current_dir(dir)
        .output()
        .context("spawn gh (is the GitHub CLI installed?)")?;
    if !out.status.success() {
        anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// List the open pull requests of the repo at `repo` (project path + name).
/// Without the GitHub CLI this returns an empty list — git alone cannot
/// enumerate a repo's PRs (titles, CI state, mergeable verdict all live in
/// the GitHub API).
pub fn list_prs(repo: &Path, repo_name: &str) -> Result<Vec<PrInfo>> {
    if !crate::deps::gh_available() {
        return Ok(Vec::new());
    }
    let raw = gh(
        repo,
        &[
            "pr",
            "list",
            "--state",
            "open",
            "--limit",
            "100",
            "--json",
            "number,title,author,url,headRefName,baseRefName,isDraft,mergeable,createdAt,updatedAt,statusCheckRollup",
        ],
    )?;
    let arr: Vec<serde_json::Value> =
        serde_json::from_str(&raw).context("parse gh pr list json")?;
    let repo_str = repo.to_string_lossy().to_string();
    let mut out = Vec::with_capacity(arr.len());
    for v in arr {
        let number = v.get("number").and_then(|n| n.as_u64()).unwrap_or(0);
        let title = v
            .get("title")
            .and_then(|t| t.as_str())
            .unwrap_or("")
            .to_string();
        let author = v
            .get("author")
            .and_then(|a| a.get("login"))
            .and_then(|l| l.as_str())
            .unwrap_or("")
            .to_string();
        let url = v
            .get("url")
            .and_then(|u| u.as_str())
            .unwrap_or("")
            .to_string();
        let head_ref = v
            .get("headRefName")
            .and_then(|h| h.as_str())
            .unwrap_or("")
            .to_string();
        let base_ref = v
            .get("baseRefName")
            .and_then(|h| h.as_str())
            .unwrap_or("")
            .to_string();
        let draft = v.get("isDraft").and_then(|d| d.as_bool()).unwrap_or(false);
        let mergeable = v
            .get("mergeable")
            .and_then(|m| m.as_str())
            .unwrap_or("UNKNOWN")
            .to_string();
        let created_at = v
            .get("createdAt")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        let updated_at = v
            .get("updatedAt")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();
        out.push(PrInfo {
            repo: repo_str.clone(),
            repo_name: repo_name.to_string(),
            bot: bot_kind(&author, &head_ref),
            number,
            title,
            author,
            url,
            head_ref,
            base_ref,
            draft,
            mergeable,
            checks: checks_state(&v).to_string(),
            created_at,
            updated_at,
        });
    }
    // Conflicts first (they need fixing), then bot PRs, then newest activity.
    out.sort_by(|a, b| {
        let rank =
            |p: &PrInfo| ((p.mergeable == "CONFLICTING") as u8) * 2 + (p.bot.is_some() as u8);
        rank(b)
            .cmp(&rank(a))
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    Ok(out)
}

/// Squash-merge PR `number` in `repo` (falls back to a merge commit when the
/// repo disallows squash). Returns gh's output. Merging needs the GitHub API,
/// so without `gh` this fails with an install hint.
pub fn merge_pr(repo: &Path, number: u64) -> Result<String> {
    if !crate::deps::gh_available() {
        anyhow::bail!("merging PRs needs the GitHub CLI — install gh: https://cli.github.com (or merge on github.com)");
    }
    let n = number.to_string();
    match gh(repo, &["pr", "merge", &n, "--squash"]) {
        Ok(out) => Ok(out.trim().to_string()),
        Err(e) => {
            let msg = e.to_string();
            // Method not allowed / squash not enabled → try a merge commit.
            if msg.to_lowercase().contains("squash")
                || msg.to_lowercase().contains("merge method")
                || msg.to_lowercase().contains("not allowed")
            {
                let out = gh(repo, &["pr", "merge", &n, "--merge"])?;
                Ok(out.trim().to_string())
            } else {
                Err(e)
            }
        }
    }
}

/// The extra instructions appended to a `prs` agent task prompt (after the
/// context list of PRs).
pub const FIX_PRS_GUIDANCE: &str = "\n\nWork through each pull request listed above. For each one:\n1. Inspect it: `gh pr view <n> --json number,title,state,mergeable,headRefName,baseRefName,files,statusCheckRollup`.\n2. Check out its branch and merge the base branch into it: `git fetch origin`, `git checkout -b fix-pr-<n> origin/<headRefName>` (or work in a temp worktree), then `git merge origin/<baseRefName>`.\n3. Resolve conflicts carefully: for lockfiles / dependency manifests keep the PR's bumps AND the newest versions from the base branch (e.g. re-run the package manager — `npm install`, `cargo update`, `pnpm install`, … — so the lockfile is regenerated correctly rather than hand-edited). Commit the merge resolution.\n4. Before pushing, re-fetch the PR branch: the bot often rebases its own PR onto the base branch (`git fetch origin <headRefName>`; `gh pr view <n> --json mergeable`). If it is already MERGEABLE, don't push — just merge it. Otherwise push your merge commit to the PR branch (`git push origin fix-pr-<n>:<headRefName>`).\n5. Merge when green: `gh pr merge <n> --squash` (fall back to `--merge` if the repo disallows squash). If checks fail, look at the failing check logs and fix the branch too.\n6. If a PR cannot be fixed safely (unexpected conflicts, incompatible major bumps), leave it open and explain why in your final summary.\n\nDo not force-push, do not reset or discard work, and don't touch anything outside these PR branches. Report per PR what you did.";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_bots() {
        assert_eq!(
            bot_kind("app/dependabot", "dependabot/npm/x"),
            Some("dependabot".into())
        );
        assert_eq!(
            bot_kind("renovate[bot]", "renovate/foo"),
            Some("renovate".into())
        );
        assert_eq!(bot_kind("chris", "feature/x"), None);
        assert_eq!(
            bot_kind("someone", "dependabot/npm/x"),
            Some("dependabot".into())
        );
    }

    #[test]
    fn checks_state_reads_rollup() {
        let ok = serde_json::json!({"statusCheckRollup":[{"__typename":"CheckRun","status":"COMPLETED","conclusion":"SUCCESS"}]});
        assert_eq!(checks_state(&ok), "passing");
        let fail = serde_json::json!({"statusCheckRollup":[{"__typename":"CheckRun","status":"COMPLETED","conclusion":"FAILURE"}]});
        assert_eq!(checks_state(&fail), "failing");
        let pend = serde_json::json!({"statusCheckRollup":[{"__typename":"CheckRun","status":"IN_PROGRESS","conclusion":""}]});
        assert_eq!(checks_state(&pend), "pending");
        let none = serde_json::json!({});
        assert_eq!(checks_state(&none), "none");
    }
}
