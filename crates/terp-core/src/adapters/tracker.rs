//! Tracker adapter — Linear (GraphQL) / Azure DevOps (REST) / GitHub (`gh`).
//! M1 ships the trait + kinds; live fetching lands in M3.
use anyhow::Result;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TrackerKind {
    Linear,
    AzureDevops,
    Github,
}

impl FromStr for TrackerKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_ascii_lowercase().as_str() {
            "linear" => Ok(Self::Linear),
            "azure-devops" | "ado" | "azure_devops" => Ok(Self::AzureDevops),
            "github" | "gh" => Ok(Self::Github),
            other => Err(format!("unknown tracker: {other}")),
        }
    }
}

impl TrackerKind {
    #[allow(dead_code)]
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Linear => "linear",
            Self::AzureDevops => "azure-devops",
            Self::Github => "github",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Issue {
    pub id: String,
    pub title: String,
    pub state: String,
    pub url: Option<String>,
    pub branch: Option<String>,
    pub body: Option<String>,
    pub comments: Vec<String>,
}

#[async_trait]
#[allow(dead_code)]
pub trait Tracker: Send + Sync {
    fn kind(&self) -> TrackerKind;
    async fn fetch_issue(&self, id: &str) -> Result<Issue>;
    async fn my_issues(&self) -> Result<Vec<Issue>>;
}

/// Resolve the tracker kind for a project from config: its own override, else its workspace root's.
pub fn tracker_for_root(
    cfg: &crate::config::TerpConfig,
    root_key: &str,
    project_path: &str,
) -> Option<TrackerKind> {
    crate::config::effective_root(cfg, Some(root_key), project_path)?
        .tracker
        .as_deref()
        .and_then(|t| t.parse().ok())
}

/// Fetch an issue from the given tracker.
/// - GitHub: `gh issue view` (uses the logged-in gh CLI, run inside the repo so
///   the repo's remote decides the owner/repo); without `gh`, falls back to a
///   git-derived issue URL with an empty title.
/// - Azure DevOps: `az boards work-item show` (needs `az devops login` / PAT).
/// - Linear: GraphQL with `LINEAR_API_KEY` (env or `[trackers.linear]` config).
pub fn fetch_issue_with(
    kind: TrackerKind,
    repo_path: &std::path::Path,
    id: &str,
    team: Option<&str>,
) -> Result<Issue> {
    match kind {
        TrackerKind::Github => fetch_github_issue(repo_path, id),
        TrackerKind::AzureDevops => fetch_ado_issue(repo_path, id),
        TrackerKind::Linear => fetch_linear_issue(id, team),
    }
}

fn run_in(dir: &std::path::Path, cmd: &str, args: &[&str]) -> Result<(bool, String, String)> {
    let out = std::process::Command::new(cmd)
        .args(args)
        .current_dir(dir)
        .output()
        .map_err(|e| anyhow::anyhow!("spawn {cmd}: {e}"))?;
    Ok((
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

/// GitHub ticket number from `NER-123` → 123, or a plain number.
fn github_number(id: &str) -> Option<&str> {
    if id.chars().all(|c| c.is_ascii_digit()) && !id.is_empty() {
        return Some(id);
    }
    id.rsplit('-')
        .next()
        .filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

fn fetch_github_issue(repo_path: &std::path::Path, id: &str) -> Result<Issue> {
    let num = github_number(id)
        .ok_or_else(|| anyhow::anyhow!("GitHub needs a numeric issue number, got {id}"))?;
    // Without the GitHub CLI, git alone can still point at the issue: build the
    // URL from the origin remote. Title/body stay empty (they need the API).
    if !crate::deps::gh_available() {
        return Ok(Issue {
            id: id.to_string(),
            title: String::new(),
            state: "unknown".to_string(),
            url: crate::git::github_repo(repo_path)
                .map(|(owner, repo)| format!("https://github.com/{owner}/{repo}/issues/{num}")),
            branch: None,
            body: None,
            comments: Vec::new(),
        });
    }
    let (ok, stdout, stderr) = run_in(
        repo_path,
        "gh",
        &[
            "issue",
            "view",
            num,
            "--json",
            "title,body,state,url,comments",
        ],
    )?;
    if !ok {
        anyhow::bail!("gh issue view failed: {}", stderr.trim());
    }
    #[derive(Deserialize)]
    struct GhIssue {
        #[serde(default)]
        title: String,
        #[serde(default)]
        body: String,
        #[serde(default)]
        state: String,
        #[serde(default)]
        url: String,
        #[serde(default)]
        comments: Vec<GhComment>,
    }
    #[derive(Deserialize)]
    struct GhComment {
        #[serde(default)]
        body: String,
    }
    let issue: GhIssue = serde_json::from_str(&stdout)?;
    Ok(Issue {
        id: id.to_string(),
        title: issue.title,
        state: issue.state.to_lowercase(),
        url: Some(issue.url),
        branch: None,
        body: if issue.body.trim().is_empty() {
            None
        } else {
            Some(issue.body)
        },
        comments: issue.comments.into_iter().map(|c| c.body).collect(),
    })
}

fn fetch_ado_issue(repo_path: &std::path::Path, id: &str) -> Result<Issue> {
    let num: u64 = id
        .rsplit('-')
        .next()
        .and_then(|n| n.parse().ok())
        .ok_or_else(|| anyhow::anyhow!("Azure DevOps needs a numeric work item id, got {id}"))?;
    let (ok, stdout, stderr) = run_in(
        repo_path,
        "az",
        &[
            "boards",
            "work-item",
            "show",
            "--id",
            &num.to_string(),
            "--output",
            "json",
        ],
    )?;
    if !ok {
        anyhow::bail!("az boards work-item show failed: {}", stderr.trim());
    }
    let v: serde_json::Value = serde_json::from_str(&stdout)?;
    let field = |name: &str| -> String {
        v.pointer(&format!("/fields/{}", name.replace('.', "~1")))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string()
    };
    let title = field("System.Title");
    let desc = field("System.Description");
    let state = field("System.State");
    let comments = v
        .pointer("/fields/System.History")
        .and_then(|x| x.as_str())
        .map(|s| vec![strip_html(s)])
        .unwrap_or_default();
    let url = v
        .pointer("/_links/html/href")
        .and_then(|x| x.as_str())
        .map(|s| s.to_string());
    Ok(Issue {
        id: id.to_string(),
        title,
        state: state.to_lowercase(),
        url,
        branch: None,
        body: if desc.trim().is_empty() {
            None
        } else {
            Some(strip_html(&desc))
        },
        comments,
    })
}

/// Very small HTML → text for ADO rich-text fields.
fn strip_html(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .trim()
        .to_string()
}

fn fetch_linear_issue(id: &str, _team: Option<&str>) -> Result<Issue> {
    let cfg = crate::config::load_config().unwrap_or_default();
    let key = cfg
        .trackers
        .linear
        .api_key
        .clone()
        .or_else(|| std::env::var("LINEAR_API_KEY").ok())
        .filter(|k| !k.trim().is_empty())
        .ok_or_else(|| {
            anyhow::anyhow!(
                "Linear needs an API key: set LINEAR_API_KEY or [trackers.linear] api_key in ~/.terp/config.toml"
            )
        })?;
    let query = serde_json::json!({
        "query": "query($id: String!) { issue(id: $id) { identifier title description state { name } url comments { nodes { body } } } }",
        "variables": { "id": id }
    });
    let client = reqwest::blocking::Client::new();
    let resp = client
        .post("https://api.linear.app/graphql")
        .header("Authorization", key)
        .header("Content-Type", "application/json")
        .json(&query)
        .send()
        .map_err(|e| anyhow::anyhow!("Linear request failed: {e}"))?;
    let text = resp.text().unwrap_or_default();
    let v: serde_json::Value = serde_json::from_str(&text).map_err(|_| {
        anyhow::anyhow!(
            "Linear returned non-JSON: {}",
            text.chars().take(200).collect::<String>()
        )
    })?;
    if let Some(errs) = v.get("errors").and_then(|e| e.as_array()) {
        if !errs.is_empty() {
            let msg = errs[0]
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("Linear error");
            anyhow::bail!("Linear: {msg}");
        }
    }
    let issue = v
        .pointer("/data/issue")
        .ok_or_else(|| anyhow::anyhow!("Linear issue {id} not found"))?;
    let title = issue
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let state = issue
        .pointer("/state/name")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    let url = issue
        .get("url")
        .and_then(|x| x.as_str())
        .map(|s| s.to_string());
    let body = issue
        .get("description")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let comments = issue
        .pointer("/comments/nodes")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    c.get("body")
                        .and_then(|b| b.as_str())
                        .map(|s| s.to_string())
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(Issue {
        id: id.to_string(),
        title,
        state,
        url,
        branch: None,
        body: if body.trim().is_empty() {
            None
        } else {
            Some(body)
        },
        comments,
    })
}
