//! Git operations — branch, status, ahead/behind, log, remote.
use anyhow::{Context, Result};
use regex::Regex;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct ProjectInfo {
    pub path: String,
    /// A linked git worktree (its `.git` is a file pointing into the main repo), not a main checkout.
    #[serde(default)]
    pub is_worktree: bool,
    pub name: String,
    pub root: String,
    pub remote: Option<String>,
    pub branch: Option<String>,
    pub dirty: bool,
    pub ahead: i64,
    pub behind: i64,
    pub last_commit: Option<String>,
    pub last_commit_ts: Option<i64>,
    /// Unix seconds of the latest change: the last commit or the newest uncommitted file, whichever is later.
    pub last_change_ts: Option<i64>,
    /// Primary (headline) stack.
    pub stack: Option<String>,
    /// Every technology found, primary first (Tauri, React, Vite, Rust, …).
    pub stacks: Vec<String>,
}

fn git(dir: &Path, args: &[&str]) -> Result<String> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .context("spawn git")?;
    if !out.status.success() {
        anyhow::bail!(
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Precise-ish project stack detection from the files in `dir`.
/// Prefers the *framework* over the bare language: React / Angular / Vue /
/// Next.js / Astro / Tauri / Deno / FastAPI / Django / … ; falls back to the
/// language/runtime ("Node", "Rust", "Python", "Go", ".NET", …) if no known
/// framework is found. Returns `None` for non-project directories.
pub fn detect_stack(dir: &Path) -> Option<String> {
    // --- Deno (before node: a deno project may also have a package.json) -------
    if dir.join("deno.json").exists() || dir.join("deno.jsonc").exists() {
        // Fresh is a frontend framework on Deno: it outranks the bare runtime.
        if crate::stacks::uses_fresh(dir) {
            return Some("Fresh".into());
        }
        return Some("Deno".into());
    }

    // --- package.json: JS/TS ecosystems ----------------------------------------
    if let Ok(raw) = std::fs::read_to_string(dir.join("package.json")) {
        if let Ok(pkg) = serde_json::from_str::<serde_json::Value>(&raw) {
            let has = |name: &str| -> bool {
                ["dependencies", "devDependencies", "peerDependencies"]
                    .iter()
                    .any(|sec| {
                        pkg.get(sec)
                            .and_then(|d| d.as_object())
                            .map(|o| o.contains_key(name))
                            .unwrap_or(false)
                    })
            };
            let has_prefix = |prefix: &str| -> bool {
                ["dependencies", "devDependencies"].iter().any(|sec| {
                    pkg.get(sec)
                        .and_then(|d| d.as_object())
                        .map(|o| o.keys().any(|k| k.starts_with(prefix)))
                        .unwrap_or(false)
                })
            };
            let is_tauri =
                has_prefix("@tauri-apps/") || dir.join("src-tauri").join("Cargo.toml").exists();
            // Frameworks, most specific first.
            if has("next") {
                let _ = is_tauri;
                return Some("Next.js".into());
            }
            if has("nuxt") || has("nuxt3") {
                return Some("Nuxt".into());
            }
            if has("@angular/core") {
                return Some("Angular".into());
            }
            if has("react") || has("react-dom") {
                if is_tauri {
                    return Some("Tauri".into());
                }
                if has("react-native") || has("expo") {
                    return Some("React Native".into());
                }
                if has("react-router") || has("react-router-dom") || has("@tanstack/react-router") {
                    return Some("React".into());
                }
                if has("electron") {
                    return Some("Electron".into());
                }
                return Some("React".into());
            }
            if has("vue") || has("@vue/runtime-dom") {
                return Some("Vue".into());
            }
            if has("svelte") || has_prefix("@sveltejs/") {
                return Some("Svelte".into());
            }
            if has("astro") {
                return Some("Astro".into());
            }
            if has_prefix("@remix-run/") || has("remix") {
                return Some("Remix".into());
            }
            if has_prefix("@nestjs/") {
                return Some("NestJS".into());
            }
            if has("express") {
                return Some("Express".into());
            }
            if has("fastify") {
                return Some("Fastify".into());
            }
            if has("@modelcontextprotocol/sdk") {
                return Some("MCP".into());
            }
            if is_tauri {
                return Some("Tauri".into());
            }
            if has("electron") {
                return Some("Electron".into());
            }
            if has("solid-js") {
                return Some("Solid".into());
            }
            if has("three") || has("@react-three/fiber") {
                return Some("Three.js".into());
            }
            if has("vite") || has("@vitejs/plugin-react") || has("@vitejs/plugin-vue") {
                return Some("Vite".into());
            }
            if has("bun-types") || dir.join("bun.lockb").exists() || dir.join("bun.lock").exists() {
                return Some("Bun".into());
            }
            return Some("Node".into());
        }
    }
    // bare JS files without package.json → Node
    if dir.join("index.js").exists()
        && !dir.join("Cargo.toml").exists()
        && !dir.join("pyproject.toml").exists()
    {
        return Some("Node".into());
    }

    // --- Cargo.toml: Rust ecosystem -----------------------------------------
    if let Ok(raw) = std::fs::read_to_string(dir.join("Cargo.toml")) {
        let low = raw.to_lowercase();
        // Tauri is decided by the presence of `tauri` in the manifest/deps.
        if low.contains("tauri")
            && (dir.join("src-tauri").exists()
                || low.contains("tauri =")
                || low.contains("tauri-build")
                || low.contains("tauri-plugin"))
        {
            return Some("Tauri".into());
        }
        if low.contains("axum") {
            return Some("Axum".into());
        }
        if low.contains("actix-web") {
            return Some("Actix".into());
        }
        if low.contains("rocket =") || low.contains("rocket") {
            return Some("Rocket".into());
        }
        if low.contains("warp =") {
            return Some("Warp".into());
        }
        if low.contains("bevy") {
            return Some("Bevy".into());
        }
        if low.contains("tokio") && !low.contains("tauri") {
            return Some("Rust".into());
        }
        return Some("Rust".into());
    }

    // --- Python ----------------------------------------------------------------
    let py_manifest = dir.join("pyproject.toml").exists()
        || dir.join("requirements.txt").exists()
        || dir.join("setup.py").exists();
    if py_manifest {
        let mut text = String::new();
        for f in ["pyproject.toml", "requirements.txt", "setup.py", "Pipfile"] {
            if let Ok(t) = std::fs::read_to_string(dir.join(f)) {
                text.push_str(&t.to_lowercase());
                text.push('\n');
            }
        }
        for (needle, label) in [
            ("fastapi", "FastAPI"),
            ("django", "Django"),
            ("flask", "Flask"),
            ("streamlit", "Streamlit"),
            ("gradio", "Gradio"),
            ("pytorch", "PyTorch"),
            ("torch", "PyTorch"),
            ("tensorflow", "TensorFlow"),
            ("pandas", "Python"),
            ("jupyter", "Jupyter"),
        ] {
            if text.contains(needle) {
                return Some(label.into());
            }
        }
        return Some("Python".into());
    }

    // --- Go / .NET / Ruby / Java / others ---------------------------------------
    if dir.join("go.mod").exists() {
        let raw = std::fs::read_to_string(dir.join("go.mod"))
            .unwrap_or_default()
            .to_lowercase();
        if raw.contains("gin-gonic/gin") {
            return Some("Gin".into());
        }
        if raw.contains("labstack/echo") {
            return Some("Echo".into());
        }
        return Some("Go".into());
    }
    if let Some(dn) = detect_dotnet(dir) {
        return Some(dn);
    }
    if dir.join("Gemfile").exists() {
        let raw = std::fs::read_to_string(dir.join("Gemfile"))
            .unwrap_or_default()
            .to_lowercase();
        if raw.contains("rails") {
            return Some("Rails".into());
        }
        return Some("Ruby".into());
    }
    if dir.join("mix.exs").exists() {
        let raw = std::fs::read_to_string(dir.join("mix.exs"))
            .unwrap_or_default()
            .to_lowercase();
        if raw.contains("phoenix") {
            return Some("Phoenix".into());
        }
        return Some("Elixir".into());
    }
    if dir.join("pom.xml").exists()
        || dir.join("build.gradle").exists()
        || dir.join("build.gradle.kts").exists()
    {
        return Some("Java".into());
    }
    if dir.join("Package.swift").exists() {
        return Some("Swift".into());
    }
    if dir.join("composer.json").exists() {
        let raw = std::fs::read_to_string(dir.join("composer.json"))
            .unwrap_or_default()
            .to_lowercase();
        if raw.contains("laravel/framework") {
            return Some("Laravel".into());
        }
        return Some("PHP".into());
    }
    if dir.join("CMakeLists.txt").exists() {
        return Some("C/C++".into());
    }
    // Shell-only / Docker-only: not worth a stack label.
    if dir.join("docker-compose.yml").exists() || dir.join("Dockerfile").exists() {
        return Some("Docker".into());
    }
    None
}

/// Find `.csproj` files under `dir` (shallow, skipping build dirs).
pub(crate) fn csproj_files(dir: &Path) -> Vec<std::path::PathBuf> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<std::path::PathBuf>) {
        if depth > 3 {
            return;
        }
        let Ok(rd) = std::fs::read_dir(dir) else {
            return;
        };
        for e in rd.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if matches!(
                    name.as_str(),
                    "bin" | "obj" | "node_modules" | ".git" | "dist"
                ) {
                    continue;
                }
                walk(&p, depth + 1, out);
            } else if name.ends_with(".csproj") {
                out.push(p);
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, 0, &mut out);
    out.sort();
    out
}

/// Classify a .NET project by its `.csproj` SDK and package references:
/// ASP.NET / Web API, Azure Functions, MCP Server, Blazor, MAUI, WPF, WinForms,
/// Avalonia, xUnit / NUnit / MSTest test projects, EF Core, Cosmos DB, Console, Library…
fn detect_dotnet(dir: &Path) -> Option<String> {
    let files = csproj_files(dir);
    if files.is_empty() {
        return None;
    }
    // Classify each csproj, then aggregate: prefer a real app/backend type over
    // test projects when a solution mixes both.
    let mut kinds: Vec<&'static str> = Vec::new();
    for f in &files {
        let Ok(raw) = std::fs::read_to_string(f) else {
            continue;
        };
        let low = raw.to_lowercase();
        let has = |needle: &str| low.contains(needle);
        let fname = f
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let is_test = has("xunit")
            || has("nunit")
            || has("mstest")
            || has("microsoft.net.test.sdk")
            || fname.ends_with(".tests.csproj")
            || fname.contains(".test");
        let kind = if is_test {
            if has("xunit") {
                "xUnit"
            } else if has("nunit") {
                "NUnit"
            } else if has("mstest") {
                "MSTest"
            } else {
                ".NET Tests"
            }
        } else if has("microsoft.azure.functions.worker") || has("microsoft.net.sdk.functions") {
            "Azure Functions"
        } else if has("modelcontextprotocol") {
            "MCP Server"
        } else if has("microsoft.maui") || has("usemaui") {
            "MAUI"
        } else if has("microsoft.net.sdk.blazorwebassembly")
            || has("microsoft.aspnetcore.components")
            || has("blazor")
        {
            "Blazor"
        } else if has("useavalonia") || has("avalonia") {
            "Avalonia"
        } else if has("usewpf") {
            "WPF"
        } else if has("usewindowsforms") {
            "WinForms"
        } else if has("microsoft.net.sdk.web") || has("microsoft.aspnetcore") || has("swashbuckle")
        {
            "ASP.NET"
        } else if has("microsoft.entityframeworkcore") || has("microsoft.azure.cosmos") {
            "EF / Data"
        } else if has("outputtype") && has("exe") {
            ".NET Console"
        } else {
            ".NET"
        };
        kinds.push(kind);
    }
    if kinds.is_empty() {
        return Some(".NET".into());
    }
    // Priority: backend/app frameworks first, then data, then generic, tests last.
    let priority = |k: &str| -> u8 {
        match k {
            "Azure Functions" => 1,
            "MCP Server" => 2,
            "Blazor" => 3,
            "MAUI" => 4,
            "WPF" => 5,
            "WinForms" => 6,
            "Avalonia" => 7,
            "ASP.NET" => 8,
            "EF / Data" => 9,
            ".NET Console" => 10,
            ".NET" => 11,
            "xUnit" => 12,
            "NUnit" => 13,
            "MSTest" => 14,
            ".NET Tests" => 15,
            _ => 20,
        }
    };
    kinds.sort_by_key(|k| priority(k));
    Some(kinds[0].to_string())
}

/// Most files whose modification time is looked at when a project has uncommitted changes.
const MAX_CHANGED_FILES_STATED: usize = 300;

/// Newest modification time (unix seconds) among the uncommitted files in `path`; None when clean.
fn newest_uncommitted_change(path: &Path) -> Option<i64> {
    // Not through `git()`: it trims the output, which would eat the leading space of the first status entry.
    let out = Command::new("git")
        .args(["status", "--porcelain", "-z"])
        .current_dir(path)
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout)
        .split('\0')
        .filter(|entry| entry.len() > 3)
        .take(MAX_CHANGED_FILES_STATED)
        .filter_map(|entry| {
            std::fs::metadata(path.join(&entry[3..]))
                .ok()?
                .modified()
                .ok()
        })
        .filter_map(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since_epoch| since_epoch.as_secs() as i64)
        .max()
}

/// A linked worktree has a `.git` *file* ("gitdir: <repo>/.git/worktrees/<name>"); submodules point into
/// `.git/modules/` instead and are not worktrees.
pub(crate) fn is_linked_worktree(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join(".git"))
        .map(|pointer| pointer.contains("/worktrees/"))
        .unwrap_or(false)
}

pub fn scan_project(path: &Path, root: &Path) -> Result<ProjectInfo> {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.display().to_string());

    let branch = git(path, &["rev-parse", "--abbrev-ref", "HEAD"]).ok();
    let remote = git(path, &["remote", "get-url", "origin"]).ok();

    // Dirty: any uncommitted changes (untracked included).
    let dirty = git(path, &["status", "--porcelain"])
        .map(|s| !s.is_empty())
        .unwrap_or(false);

    // Ahead/behind vs upstream.
    let (ahead, behind) = match git(
        path,
        &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
    ) {
        Ok(s) => {
            let parts: Vec<&str> = s.split_whitespace().collect();
            (
                parts.first().and_then(|v| v.parse().ok()).unwrap_or(0),
                parts.get(1).and_then(|v| v.parse().ok()).unwrap_or(0),
            )
        }
        Err(_) => (0, 0),
    };

    // Last commit.
    let last_commit = git(path, &["log", "-1", "--pretty=%h %s"]).ok();
    let last_commit_ts = git(path, &["log", "-1", "--pretty=%ct"])
        .ok()
        .and_then(|s| s.parse().ok());

    let last_change_ts = [last_commit_ts, newest_uncommitted_change(path)]
        .into_iter()
        .flatten()
        .max();

    let stack = detect_stack(path);
    let stacks = crate::stacks::detect_stacks(path);

    Ok(ProjectInfo {
        is_worktree: is_linked_worktree(path),
        path: path.display().to_string(),
        name,
        root: root.display().to_string(),
        remote,
        branch,
        dirty,
        ahead,
        behind,
        last_commit,
        last_commit_ts,
        last_change_ts,
        stack,
        stacks,
    })
}

/// Refresh a single project's info (used by the watcher loop).
pub fn refresh_project(path: &Path) -> Option<ProjectInfo> {
    let root = find_root_for(path);
    scan_project(path, &root).ok()
}

fn find_root_for(path: &Path) -> PathBuf {
    // The deepest configured root containing the path wins; fall back to the project's parent.
    let cfg = crate::config::load_config().unwrap_or_default();
    let deepest = cfg
        .roots
        .keys()
        .filter_map(|key| crate::config::expand_root(key))
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.components().count());
    if let Some(root) = deepest {
        return root;
    }
    path.parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| path.to_path_buf())
}

#[derive(Debug, Clone, Serialize)]
pub struct CommitInfo {
    pub hash: String,
    pub short: String,
    pub subject: String,
    pub ts: i64,
}

pub fn recent_log(path: &Path, n: usize) -> Result<Vec<CommitInfo>> {
    let fmt = "%H%x1f%h%x1f%s%x1f%ct".to_string();
    let out = git(
        path,
        &["log", &format!("-n{n}"), &format!("--pretty={fmt}")],
    )?;
    let mut commits = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.split('\u{1f}').collect();
        if parts.len() >= 4 {
            commits.push(CommitInfo {
                hash: parts[0].into(),
                short: parts[1].into(),
                subject: parts[2].into(),
                ts: parts[3].parse().unwrap_or(0),
            });
        }
    }
    Ok(commits)
}

#[derive(Debug, Clone, Serialize)]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub dirty: bool,
}

/// List git worktrees for a repo using `git worktree list --porcelain`.
pub fn list_worktrees(path: &Path) -> Result<Vec<WorktreeInfo>> {
    let out = git(path, &["worktree", "list", "--porcelain"])?;
    let mut trees = Vec::new();
    let mut cur_path = String::new();
    let mut cur_branch = String::new();
    let mut cur_head = String::new();
    let re = Regex::new(r"^branch refs/heads/(.+)$").unwrap();
    for line in out.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            if !cur_path.is_empty() {
                let dirty = git(Path::new(&cur_path), &["status", "--porcelain"])
                    .map(|s| !s.is_empty())
                    .unwrap_or(false);
                trees.push(WorktreeInfo {
                    path: cur_path.clone(),
                    branch: cur_branch.clone(),
                    head: cur_head.clone(),
                    dirty,
                });
            }
            cur_path = p.to_string();
            cur_branch.clear();
            cur_head.clear();
        } else if let Some(h) = line.strip_prefix("HEAD ") {
            cur_head = h.to_string();
        } else if let Some(caps) = re.captures(line) {
            cur_branch = caps[1].to_string();
        }
    }
    if !cur_path.is_empty() {
        let dirty = git(Path::new(&cur_path), &["status", "--porcelain"])
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        trees.push(WorktreeInfo {
            path: cur_path,
            branch: cur_branch,
            head: cur_head,
            dirty,
        });
    }
    Ok(trees)
}

pub fn current_branch(path: &Path) -> Option<String> {
    git(path, &["rev-parse", "--abbrev-ref", "HEAD"]).ok()
}

pub fn head_sha(path: &Path) -> Option<String> {
    git(path, &["rev-parse", "HEAD"]).ok()
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffFile {
    pub path: String,
    /// old path when renamed.
    pub old_path: Option<String>,
    /// "added" | "modified" | "deleted" | "renamed" | "copied" | "untracked" | "conflicted" | "typechange"
    pub status: String,
    pub additions: i64,
    pub deletions: i64,
    /// true when the diff is not against the index (untracked file, shown whole).
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffHunk {
    pub header: String,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileDiff {
    pub path: String,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepoDiff {
    pub base: String,
    pub base_sha: Option<String>,
    pub files: Vec<DiffFile>,
    pub error: Option<String>,
}

/// Resolve the merge-base of a branch against a mainline branch. `None` when
/// the repo has no such branch or no merge base (e.g. unrelated histories).
fn default_base(path: &Path) -> Option<(String, String)> {
    for cand in ["origin/main", "origin/master", "main", "master"] {
        if let Ok(sha) = git(path, &["merge-base", cand, "HEAD"]) {
            if !sha.is_empty() {
                return Some((cand.to_string(), sha));
            }
        }
    }
    None
}

/// Parse `git diff --numstat -z` output: `<add>\t<del>\t<path>\0` or for
/// renames `<add>\t<del>\t\0<old>\0<new>\0`.
fn parse_numstat(out: &str) -> Vec<(Option<String>, String, i64, i64)> {
    let mut res = Vec::new();
    let mut it = out.split('\0');
    while let Some(head) = it.next() {
        if head.is_empty() {
            continue;
        }
        let mut parts = head.splitn(3, '\t');
        let a = parts.next().unwrap_or("-");
        let d = parts.next().unwrap_or("-");
        let p = parts.next().unwrap_or("");
        let add = a.parse().unwrap_or(0);
        let del = d.parse().unwrap_or(0);
        if p.is_empty() {
            // rename: next two NUL fields are old, new
            let old = it.next().unwrap_or("").to_string();
            let new = it.next().unwrap_or("").to_string();
            res.push((Some(old), new, add, del));
        } else {
            res.push((None, p.to_string(), add, del));
        }
    }
    res
}

fn parse_name_status(out: &str) -> Vec<(String, String, Option<String>)> {
    // Records separated by NUL; rename/copy records have 3 fields (extra old path).
    let mut res = Vec::new();
    let mut it = out.split('\0').peekable();
    while let Some(st) = it.next() {
        if st.is_empty() {
            continue;
        }
        let code = st.chars().next().unwrap_or('M');
        let status = match code {
            'A' => "added",
            'D' => "deleted",
            'R' => "renamed",
            'C' => "copied",
            'U' => "conflicted",
            'T' => "typechange",
            _ => "modified",
        };
        let p1 = it.next().unwrap_or("").to_string();
        if code == 'R' || code == 'C' {
            let p2 = it.next().unwrap_or("").to_string();
            res.push((p2, status.to_string(), Some(p1)));
        } else {
            res.push((p1, status.to_string(), None));
        }
    }
    res
}

/// Working tree diff of the repo: uncommitted changes (tracked, vs HEAD so
/// staged + unstaged show together) plus untracked files; and when the branch
/// has diverged from a mainline branch, the committed branch changes as well.
/// `base` overrides the base ref ("HEAD" = working tree only).
pub fn repo_diff(path: &Path, base: Option<&str>) -> RepoDiff {
    let head = head_sha(path);
    let (base_label, base_sha) = match base {
        Some(b) if b.is_empty() || b == "HEAD" => ("HEAD".to_string(), head.clone()),
        Some(b) => (b.to_string(), git(path, &["merge-base", b, "HEAD"]).ok()),
        None => match default_base(path) {
            Some((label, sha)) => (label, Some(sha)),
            None => ("HEAD".to_string(), head.clone()),
        },
    };
    let rev = base_sha.clone().unwrap_or_else(|| "HEAD".to_string());

    let mut files: Vec<DiffFile> = Vec::new();
    let mut error: Option<String> = None;

    // numstat vs `rev` (working tree, both staged+unstaged).
    let numstat = match git(path, &["diff", "--numstat", "-z", &rev]) {
        Ok(o) => parse_numstat(&o),
        Err(e) => {
            // Repo with no commits yet — diff against the empty tree.
            let empty = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
            match git(path, &["diff", "--numstat", "-z", empty]) {
                Ok(o) => parse_numstat(&o),
                Err(e2) => {
                    error = Some(format!("{e}; {e2}"));
                    Vec::new()
                }
            }
        }
    };
    let name_status = git(path, &["diff", "--name-status", "-z", &rev])
        .map(|o| parse_name_status(&o))
        .unwrap_or_default();

    let mut status_of: std::collections::HashMap<String, (String, Option<String>)> =
        std::collections::HashMap::new();
    for (p, st, old) in name_status {
        status_of.insert(p, (st, old));
    }

    for (old, p, add, del) in numstat {
        let (status, old_path) = status_of.remove(&p).unwrap_or((
            if old.is_some() {
                "renamed".into()
            } else {
                "modified".into()
            },
            old.clone(),
        ));
        files.push(DiffFile {
            path: p,
            old_path,
            status,
            additions: add,
            deletions: del,
            untracked: false,
        });
    }

    // Untracked (non-ignored) files: show them whole.
    if let Ok(out) = git(path, &["ls-files", "--others", "--exclude-standard", "-z"]) {
        for p in out.split('\0').filter(|s| !s.is_empty()) {
            let full = path.join(p);
            let (add, del) = count_untracked_lines(&full);
            files.push(DiffFile {
                path: p.to_string(),
                old_path: None,
                status: "untracked".into(),
                additions: add,
                deletions: del,
                untracked: true,
            });
        }
    }

    // Untracked files come from a second listing; keep a stable order: tracked
    // first (diff order), then untracked sorted by path.
    let tracked_len = files
        .iter()
        .position(|f| f.untracked)
        .unwrap_or(files.len());
    files[tracked_len..].sort_by(|a, b| a.path.cmp(&b.path));

    RepoDiff {
        base: base_label,
        base_sha,
        files,
        error,
    }
}

fn count_untracked_lines(full: &Path) -> (i64, i64) {
    let meta = match std::fs::metadata(full) {
        Ok(m) => m,
        Err(_) => return (0, 0),
    };
    if !meta.is_file() || meta.len() > 1_000_000 {
        return (0, 0);
    }
    let Ok(bytes) = std::fs::read(full) else {
        return (0, 0);
    };
    if bytes.contains(&0) {
        return (0, 0);
    }
    let count = bytes.iter().filter(|&&b| b == b'\n').count() as i64;
    let count = if bytes.is_empty() || bytes.last() == Some(&b'\n') {
        count
    } else {
        count + 1
    };
    (count, 0)
}

/// Unified diff hunks for one file. `rev` = the base commit the file diff is
/// relative to ("HEAD" for working tree). Untracked files produce a single
/// hunk of added lines.
pub fn file_diff(path: &Path, file: &str, rev: &str) -> Result<FileDiff> {
    let full = path.join(file);
    let rev = if rev.is_empty() { "HEAD" } else { rev };
    let tracked = git(path, &["ls-files", "--error-unmatch", "--", file]).is_ok();
    // Untracked (never added) file: present its whole content as added lines.
    if !tracked && full.is_file() {
        if let Ok(bytes) = std::fs::read(&full) {
            if bytes.contains(&0) {
                return Ok(FileDiff {
                    path: file.to_string(),
                    hunks: vec![DiffHunk {
                        header: format!("@@ binary file ({}) @@", bytes.len()),
                        lines: Vec::new(),
                    }],
                });
            }
            let text = String::from_utf8_lossy(&bytes);
            let lines: Vec<String> = text.lines().take(4000).map(|l| format!("+{l}")).collect();
            let header = format!("@@ -0,0 +1,{} @@", text.lines().count());
            return Ok(FileDiff {
                path: file.to_string(),
                hunks: vec![DiffHunk { header, lines }],
            });
        }
        // Deleted file (not on disk): fall through to git diff.
    }

    let mut args: Vec<String> = vec![
        "diff".into(),
        "--no-color".into(),
        "--no-ext-diff".into(),
        "-U3".into(),
        rev.to_string(),
        "--".into(),
        file.to_string(),
    ];
    if rev == "HEAD" {
        // include staged changes too — diff HEAD compares working tree to HEAD.
    } else {
        args.insert(4, "--find-renames".into());
    }
    let out = git(path, &args.iter().map(|s| s.as_str()).collect::<Vec<_>>())?;
    Ok(parse_unified(&out, file))
}

fn parse_unified(out: &str, file: &str) -> FileDiff {
    let mut hunks: Vec<DiffHunk> = Vec::new();
    let mut cur: Option<DiffHunk> = None;
    for line in out.lines() {
        if line.starts_with("@@") {
            if let Some(h) = cur.take() {
                hunks.push(h);
            }
            cur = Some(DiffHunk {
                header: line.to_string(),
                lines: Vec::new(),
            });
        } else if let Some(h) = cur.as_mut() {
            // Keep everything inside a hunk (context, add, del, no-newline marker).
            h.lines.push(line.to_string());
        }
    }
    if let Some(h) = cur.take() {
        hunks.push(h);
    }
    FileDiff {
        path: file.to_string(),
        hunks,
    }
}

/// Run a git subcommand in the repo and return trimmed stdout (or stderr on failure).
pub fn run_op(path: &Path, args: &[&str]) -> Result<String> {
    git(path, args)
}

/// `git add -A && git commit -m <message>`. Returns the short commit output.
pub fn commit_all(path: &Path, message: &str) -> Result<String> {
    let msg = message.trim();
    if msg.is_empty() {
        anyhow::bail!("commit message is empty");
    }
    git(path, &["add", "-A"])?;
    let out = Command::new("git")
        .args(["commit", "-m", msg])
        .current_dir(path)
        .output()
        .context("spawn git commit")?;
    if !out.status.success() {
        anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub gone: bool,
}

/// Local branches, current first, then by committerdate desc.
pub fn branches(path: &Path) -> Result<Vec<BranchInfo>> {
    let out = git(
        path,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:short)",
            "refs/heads",
        ],
    )?;
    let current = current_branch(path);
    Ok(out
        .lines()
        .filter(|l| !l.is_empty())
        .map(|name| BranchInfo {
            name: name.to_string(),
            current: Some(name.to_string()) == current,
            gone: false,
        })
        .collect())
}

/// Switch to an existing local branch (or create it from the current HEAD with `-b`).
pub fn checkout(path: &Path, branch: &str, create: bool) -> Result<String> {
    let b = branch.trim();
    if b.is_empty() {
        anyhow::bail!("branch name is empty");
    }
    let out = if create {
        git(path, &["checkout", "-b", b])?
    } else {
        git(path, &["checkout", b])?
    };
    Ok(out)
}

/// `(owner, repo)` of the GitHub repo at `path`, parsed from the `origin`
/// remote URL (https or ssh form, optional `.git` suffix). None when the
/// remote is missing or not GitHub.
pub fn github_repo(path: &Path) -> Option<(String, String)> {
    let url = git(path, &["remote", "get-url", "origin"]).ok()?;
    parse_github_remote(&url)
}

/// Parse `(owner, repo)` out of a GitHub remote URL (https or ssh form,
/// optional `.git` suffix). None for non-GitHub remotes.
pub fn parse_github_remote(url: &str) -> Option<(String, String)> {
    let url = url.trim();
    let path_part = if let Some(rest) = url.strip_prefix("git@github.com:") {
        rest.to_string()
    } else {
        url.strip_prefix("https://github.com/")
            .or_else(|| url.strip_prefix("http://github.com/"))
            .or_else(|| url.strip_prefix("ssh://git@github.com/"))
            .map(str::to_string)?
    };
    let path_part = path_part.trim_end_matches('/').trim_end_matches(".git");
    let (owner, repo) = path_part.split_once('/')?;
    if owner.is_empty() || repo.is_empty() {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

/// The repo's default branch (from `origin/HEAD`), falling back to `main`.
fn default_branch(path: &Path) -> String {
    git(path, &["symbolic-ref", "refs/remotes/origin/HEAD"])
        .ok()
        .and_then(|s| s.strip_prefix("refs/remotes/origin/").map(str::to_string))
        .filter(|b| !b.is_empty())
        .unwrap_or_else(|| "main".to_string())
}

/// Create a PR for the current branch. With the GitHub CLI installed this is
/// `gh pr create --fill` (returns the PR URL); without `gh`, fall back to plain
/// git: push the branch and return the compare URL to open in a browser.
pub fn create_pr(path: &Path) -> Result<String> {
    if crate::deps::gh_available() {
        let out = Command::new("gh")
            .args(["pr", "create", "--fill"])
            .current_dir(path)
            .output()
            .context("spawn gh")?;
        if !out.status.success() {
            anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    // No gh: push the current branch with git and hand back the compare URL.
    let branch = git(path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if branch == "HEAD" {
        anyhow::bail!("detached HEAD — check out a branch before creating a PR");
    }
    git(path, &["push", "-u", "origin", &branch])?;
    let (owner, repo) = github_repo(path)
        .ok_or_else(|| anyhow::anyhow!("no GitHub origin remote — cannot build a PR URL"))?;
    let base = default_branch(path);
    Ok(format!(
        "https://github.com/{owner}/{repo}/compare/{base}...{branch}?expand=1"
    ))
}

#[cfg(test)]
mod parse_tests {
    use super::*;

    #[test]
    fn github_remote_urls() {
        assert_eq!(
            parse_github_remote("https://github.com/Nergy101/Terp.git"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(
            parse_github_remote("git@github.com:Nergy101/Terp.git"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(
            parse_github_remote("ssh://git@github.com/Nergy101/Terp"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(
            parse_github_remote("https://github.com/Nergy101/Terp/"),
            Some(("Nergy101".into(), "Terp".into()))
        );
        assert_eq!(parse_github_remote("https://gitlab.com/a/b.git"), None);
        assert_eq!(parse_github_remote("https://github.com/onlyowner"), None);
    }

    #[test]
    fn numstat_plain_files() {
        let out = "3\t1\tsrc/a.ts\x004\t0\tsrc/b.ts\0";
        let r = parse_numstat(out);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0], (None, "src/a.ts".to_string(), 3, 1));
        assert_eq!(r[1], (None, "src/b.ts".to_string(), 4, 0));
    }

    #[test]
    fn numstat_binary_and_rename() {
        // binary file shows "-" for add/del; rename has empty path then old/new.
        let out = "-\t-\timg.png\x001\t2\t\0old.ts\0new.ts\0";
        let r = parse_numstat(out);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0], (None, "img.png".to_string(), 0, 0));
        assert_eq!(
            r[1],
            (Some("old.ts".to_string()), "new.ts".to_string(), 1, 2)
        );
    }

    #[test]
    fn name_status_maps_codes() {
        let out = "M\0src/a.ts\0A\0src/b.ts\0R100\0old.ts\0new.ts\0D\0gone.ts\0";
        let r = parse_name_status(out);
        assert_eq!(r.len(), 4);
        assert_eq!(r[0], ("src/a.ts".to_string(), "modified".to_string(), None));
        assert_eq!(r[1], ("src/b.ts".to_string(), "added".to_string(), None));
        assert_eq!(
            r[2],
            (
                "new.ts".to_string(),
                "renamed".to_string(),
                Some("old.ts".to_string())
            )
        );
        assert_eq!(r[3], ("gone.ts".to_string(), "deleted".to_string(), None));
    }

    #[test]
    fn unified_diff_groups_hunks() {
        let out = "@@ -1,3 +1,4 @@\n context\n-old\n+new\n@@ -10,2 +10,2 @@\n x\n-y\n+z\n";
        let d = parse_unified(out, "f.ts");
        assert_eq!(d.path, "f.ts");
        assert_eq!(d.hunks.len(), 2);
        assert_eq!(d.hunks[0].header, "@@ -1,3 +1,4 @@");
        assert_eq!(d.hunks[0].lines, vec![" context", "-old", "+new"]);
        assert_eq!(d.hunks[1].lines, vec![" x", "-y", "+z"]);
    }

    #[test]
    fn unified_diff_without_hunks_is_empty() {
        let d = parse_unified("diff --git a/f b/f\n", "f.ts");
        assert!(d.hunks.is_empty());
    }
}

#[cfg(test)]
mod change_time_tests {
    use super::*;

    fn repo() -> PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "terp-change-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Command::new("git")
            .args(["init", "-q"])
            .current_dir(&dir)
            .status()
            .unwrap();
        dir
    }

    #[test]
    fn linked_worktrees_are_told_apart_from_main_checkouts() {
        let main = repo();
        Command::new("git")
            .args([
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "--allow-empty",
                "-qm",
                "x",
            ])
            .current_dir(&main)
            .status()
            .unwrap();
        let linked = main.with_extension("wt");
        let _ = std::fs::remove_dir_all(&linked);
        Command::new("git")
            .args([
                "worktree",
                "add",
                "-q",
                linked.to_str().unwrap(),
                "-b",
                "side",
            ])
            .current_dir(&main)
            .status()
            .unwrap();
        assert!(!is_linked_worktree(&main));
        assert!(is_linked_worktree(&linked));
    }

    #[test]
    fn clean_repo_has_no_uncommitted_change() {
        assert_eq!(newest_uncommitted_change(&repo()), None);
    }

    #[test]
    fn untracked_file_counts_as_a_recent_change() {
        let dir = repo();
        std::fs::write(dir.join("new.txt"), "hi").unwrap();
        let ts = newest_uncommitted_change(&dir).expect("a change");
        let now = chrono::Utc::now().timestamp();
        assert!((now - ts).abs() < 60, "ts {ts} vs now {now}");
    }
}
