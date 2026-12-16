//! Catalog of the external command-line tools Terp relies on, with the install
//! pages for each. Shared by `terp doctor` (CLI) and Settings → Dependencies
//! (app), so both always show the same list and the same links.
use std::path::PathBuf;

use serde::Serialize;

/// The docs-site page that lists every dependency with its install links.
pub const DOCS_DEPS_URL: &str = "https://nergy101.github.io/Terp/docs/dependencies";

/// One external tool Terp shells out to (or would shell out to).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Dep {
    /// The binary name Terp spawns (`git`, `gh`, …). Empty for multi-binary deps.
    pub binary: &'static str,
    /// Short label shown in `terp doctor` and Settings.
    pub label: &'static str,
    /// Required = Terp cannot do its main job without it; optional = a fallback exists.
    pub required: bool,
    /// One-line "what Terp uses it for".
    pub purpose: &'static str,
    /// Vendor install page (linked from the docs site; used as the in-app link target too).
    pub install_url: &'static str,
    /// Anchor on the docs dependencies page for this tool (`#git`, …).
    pub docs_anchor: &'static str,
}

/// The default agent CLIs Terp can spawn (see `src/lib/agentCatalog.ts` on the app side).
pub const DEFAULT_AGENT_CLIS: &[&str] = &[
    "claude", "vibe", "codex", "gemini", "opencode", "hermes", "copilot", "pi",
];

pub fn catalog() -> &'static [Dep] {
    &[
        Dep {
            binary: "git",
            label: "git",
            required: true,
            purpose: "repos, diffs, branches, worktrees, commits, PRs",
            install_url: "https://git-scm.com/downloads",
            docs_anchor: "#git",
        },
        Dep {
            binary: "gh",
            label: "gh (GitHub CLI)",
            required: false,
            purpose: "GitHub PRs/issues when installed; without it Terp falls back to git (remote URLs, push + compare links)",
            install_url: "https://cli.github.com",
            docs_anchor: "#github-cli-gh",
        },
        Dep {
            binary: "az",
            label: "az (Azure CLI)",
            required: false,
            purpose: "Azure DevOps work items (tracker = azure-devops)",
            install_url: "https://learn.microsoft.com/cli/azure/install-azure-cli",
            docs_anchor: "#azure-cli-az",
        },
        Dep {
            binary: "wt",
            label: "wt (worktrunk)",
            required: false,
            purpose: "worktree switching; falls back to plain `git worktree` when missing",
            install_url: "https://worktrunk.io",
            docs_anchor: "#worktrunk-wt",
        },
        Dep {
            binary: "swrm",
            label: "swrm (swarmboard)",
            required: false,
            purpose: "kanban boards from ~/.swarmboard/boards.json (off unless enabled in Settings)",
            install_url: "https://github.com/Nergy101/swarmboard",
            docs_anchor: "#swrm-swarmboard",
        },
        Dep {
            binary: "",
            label: "agent CLI",
            required: true,
            purpose: "the coding agent Terp launches per folder (claude, vibe, codex, gemini, opencode, hermes, copilot, pi, or your own)",
            install_url: "https://github.com/bradAGI/awesome-cli-coding-agents",
            docs_anchor: "#agent-clis",
        },
    ]
}

/// Docs-page URL for one catalog entry.
pub fn docs_url(dep: &Dep) -> String {
    format!("{DOCS_DEPS_URL}{}", dep.docs_anchor)
}

/// A catalog entry plus what the current machine has.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DepStatus {
    pub binary: &'static str,
    pub label: &'static str,
    pub required: bool,
    pub purpose: &'static str,
    pub install_url: &'static str,
    pub docs_url: String,
    /// True when the tool is installed (for the agent-CLI entry: at least one is).
    pub installed: bool,
    /// Resolved binary path(s), or empty when missing.
    pub found: Vec<String>,
}

/// Is the GitHub CLI installed (checked on the user's PATH)?
pub fn gh_available() -> bool {
    find_on_user_path("gh").is_some()
}

/// First `binary` (or `binary.exe`) found on the user's PATH, like a GUI-launched app sees it.
pub fn find_on_user_path(binary: &str) -> Option<PathBuf> {
    let path = crate::procs::user_path();
    std::env::split_paths(&path)
        .flat_map(|dir| {
            let plain = dir.join(binary);
            let exe = dir.join(format!("{binary}.exe"));
            [plain, exe]
        })
        .find(|candidate| candidate.is_file())
}

/// Status of every catalog entry on this machine.
pub fn statuses() -> Vec<DepStatus> {
    catalog()
        .iter()
        .map(|dep| {
            let found: Vec<String> = if dep.binary.is_empty() {
                // Multi-binary entry (agent CLIs): installed when at least one is on PATH.
                DEFAULT_AGENT_CLIS
                    .iter()
                    .filter_map(|cli| find_on_user_path(cli).map(|p| p.display().to_string()))
                    .collect()
            } else {
                find_on_user_path(dep.binary)
                    .map(|p| vec![p.display().to_string()])
                    .unwrap_or_default()
            };
            DepStatus {
                binary: dep.binary,
                label: dep.label,
                required: dep.required,
                purpose: dep.purpose,
                install_url: dep.install_url,
                docs_url: docs_url(dep),
                installed: !found.is_empty(),
                found,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_has_unique_anchors_and_urls() {
        let deps = catalog();
        assert!(deps.len() >= 5);
        for d in deps {
            assert!(d.install_url.starts_with("https://"), "{}", d.label);
            assert!(d.docs_anchor.starts_with('#'), "{}", d.label);
            assert!(docs_url(d).starts_with(DOCS_DEPS_URL));
        }
        let anchors: Vec<_> = deps.iter().map(|d| d.docs_anchor).collect();
        let mut deduped = anchors.clone();
        deduped.sort_unstable();
        deduped.dedup();
        assert_eq!(anchors.len(), deduped.len(), "duplicate docs anchors");
    }

    #[test]
    fn git_is_always_detectable_in_test_env() {
        // Tests run in a dev shell where git is installed; the check must find it.
        let git = catalog().iter().find(|d| d.binary == "git").unwrap();
        assert!(find_on_user_path(git.binary).is_some());
    }
}
