//! Filesystem indexer — scans configured roots for git projects.
use anyhow::Result;
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use crate::config::{expand_root, load_config};
use crate::git::{scan_project, ProjectInfo};

#[derive(Debug, Clone, Serialize)]
pub struct ScanResult {
    pub projects: Vec<ProjectInfo>,
    pub scanned_roots: Vec<String>,
}

/// One-level scan of a root directory: every child dir that contains `.git` is a project.
pub fn scan_roots() -> Result<ScanResult> {
    let cfg = load_config()?;
    let mut projects = Vec::new();
    let mut scanned_roots = Vec::new();

    // Deepest roots first: when roots are nested (`~/code` and `~/code/sub`),
    // the more specific root claims a project before its parent can.
    let mut roots: Vec<(&String, PathBuf)> = cfg
        .roots
        .keys()
        .filter_map(|key| expand_root(key).map(|path| (key, path)))
        .collect();
    roots.sort_by(|(ka, a), (kb, b)| {
        b.components()
            .count()
            .cmp(&a.components().count())
            .then_with(|| ka.cmp(kb))
    });
    let mut claimed: HashSet<PathBuf> = HashSet::new();
    for (key, root_path) in roots {
        if !root_path.is_dir() {
            continue;
        }
        // Report the config key (`~/repos`, `~/code`) so the UI can group by it.
        scanned_roots.push(key.clone());
        // Roots like ~/repos keep projects one level deep; ~/code nests them
        // under grouping folders (apps/, games/, …). Walk up to MAX_DEPTH
        // without descending into a repo or skipping hidden/vendor dirs.
        const MAX_DEPTH: usize = 3;
        let hits = scan_git_dirs(&root_path, MAX_DEPTH);
        for p in hits {
            if !claimed.insert(p.clone()) {
                continue;
            }
            if let Ok(info) = scan_project(&p, &root_path) {
                // Keep the project name readable even when it came from a
                // nested grouping folder.
                projects.push(info);
            }
        }
    }

    projects.sort_by_key(|a| a.name.to_lowercase());
    // Deterministic order so the UI groups roots predictably.
    scanned_roots.sort();
    Ok(ScanResult {
        projects,
        scanned_roots,
    })
}

/// Find git repos up to `max_depth` under a root. A repo root counts as a hit
/// and is not descended into further. Hidden dirs, node_modules and target are
/// skipped so a 3-level walk stays cheap.
pub fn scan_git_dirs(root: &Path, max_depth: usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    fn walk(
        dir: &Path,
        depth: usize,
        max: usize,
        out: &mut Vec<PathBuf>,
        seen: &mut HashSet<PathBuf>,
    ) {
        if depth > max {
            return;
        }
        if depth > 0 && dir.join(".git").exists() {
            if seen.insert(dir.to_path_buf()) {
                out.push(dir.to_path_buf());
            }
            return; // don't descend into a repo
        }
        if let Ok(entries) = std::fs::read_dir(dir) {
            for e in entries.flatten() {
                let p = e.path();
                if !p.is_dir() {
                    continue;
                }
                let name = e.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
                walk(&p, depth + 1, max, out, seen);
            }
        }
    }
    // Treat the root itself as a project when it is a git repo.
    if root.join(".git").exists() {
        out.push(root.to_path_buf());
        return out;
    }
    walk(root, 0, max_depth, &mut out, &mut seen);
    out
}

/// Recursively find git repos up to `max_depth` under a root (used for deeper scans).
#[allow(dead_code)]
pub fn scan_deep(root: &Path, max_depth: usize) -> Vec<PathBuf> {
    scan_git_dirs(root, max_depth)
}

/// Watches every configured root non-recursively and automatically picks up
/// roots added at runtime. The background loop calls [`RootsWatcher::reconcile`]
/// on every tick so adding a root immediately starts watching it.
pub struct RootsWatcher {
    watcher: RecommendedWatcher,
    watched: HashSet<PathBuf>,
    #[allow(dead_code)]
    tx: mpsc::Sender<()>,
}

impl RootsWatcher {
    /// Create the watcher and watch the currently configured roots.
    /// Returns `Ok(None)` when there are no roots yet — the caller can still
    /// reconcile later, because [`RootsWatcher::new`] with no roots also
    /// returns a live watcher that simply watches nothing.
    pub fn new(tx: mpsc::Sender<()>) -> Result<(Self, bool)> {
        let tx_cb = tx.clone();
        let watcher = RecommendedWatcher::new(
            move |res: Result<Event, notify::Error>| {
                if let Ok(ev) = res {
                    if ev.kind.is_modify() || ev.kind.is_create() || ev.kind.is_remove() {
                        let _ = tx_cb.send(());
                    }
                }
            },
            Config::default().with_poll_interval(Duration::from_secs(2)),
        )?;
        let mut rw = RootsWatcher {
            watcher,
            watched: HashSet::new(),
            tx,
        };
        let changed = rw.reconcile();
        Ok((rw, changed))
    }

    /// Watch roots we don't know yet, unwatch roots that disappeared from config.
    /// Returns true when the watched set changed.
    pub fn reconcile(&mut self) -> bool {
        let mut want: HashSet<PathBuf> = HashSet::new();
        if let Ok(cfg) = load_config() {
            for key in cfg.roots.keys() {
                if let Some(p) = expand_root(key) {
                    if p.is_dir() {
                        want.insert(p);
                    }
                }
            }
        }
        let mut changed = false;
        for old in self.watched.difference(&want).cloned().collect::<Vec<_>>() {
            let _ = self.watcher.unwatch(&old);
            changed = true;
        }
        for new in want.difference(&self.watched).cloned().collect::<Vec<_>>() {
            let _ = self.watcher.watch(&new, RecursiveMode::NonRecursive);
            changed = true;
        }
        self.watched = want;
        changed
    }
}
