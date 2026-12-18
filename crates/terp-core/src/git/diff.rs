//! Repository diffs and unified patch parsing.
use anyhow::Result;
use serde::Serialize;
use std::path::Path;

use super::{git, head_sha};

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
pub(super) fn parse_numstat(out: &str) -> Vec<(Option<String>, String, i64, i64)> {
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
            let old = it.next().unwrap_or("").to_string();
            let new = it.next().unwrap_or("").to_string();
            res.push((Some(old), new, add, del));
        } else {
            res.push((None, p.to_string(), add, del));
        }
    }
    res
}

pub(super) fn parse_name_status(out: &str) -> Vec<(String, String, Option<String>)> {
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

    let numstat = match git(path, &["diff", "--numstat", "-z", &rev]) {
        Ok(o) => parse_numstat(&o),
        Err(e) => {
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
    if rev != "HEAD" {
        args.insert(4, "--find-renames".into());
    }
    let out = git(path, &args.iter().map(|s| s.as_str()).collect::<Vec<_>>())?;
    Ok(parse_unified(&out, file))
}

pub(super) fn parse_unified(out: &str, file: &str) -> FileDiff {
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

#[cfg(test)]
mod tests {
    use super::*;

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
