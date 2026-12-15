//! Shell-style path completion for text inputs: `~/co` → `~/code/`, `./sr` → `./src/`.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// Most suggestions returned for one prefix.
const MAX_MATCHES: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PathCompletion {
    /// Entry name only (`code`).
    pub name: String,
    /// The full replacement for what was typed, keeping the typed form (`~/code/`; directories end in `/`).
    pub completion: String,
    pub is_dir: bool,
}

/// Directory part (including the trailing `/`) and the partial entry name of a typed path.
fn split_typed(typed: &str) -> (&str, &str) {
    match typed.rfind('/') {
        Some(i) => typed.split_at(i + 1),
        None => ("", typed),
    }
}

/// Where a typed directory part really points: `~` → home, relative → under `base`.
fn resolve_dir(typed_dir: &str, base: Option<&Path>) -> Option<PathBuf> {
    if typed_dir.is_empty() {
        return base.map(Path::to_path_buf);
    }
    if let Some(rest) = typed_dir.strip_prefix("~/") {
        return dirs::home_dir().map(|h| h.join(rest));
    }
    let dir = Path::new(typed_dir);
    if dir.is_absolute() {
        Some(dir.to_path_buf())
    } else {
        base.map(|b| b.join(dir))
    }
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

/// Entries of the typed path's directory that start with the typed partial name.
/// Directories sort first; hidden entries only show when the partial name starts with `.`.
pub fn complete(typed: &str, base: Option<&Path>, dirs_only: bool) -> Vec<PathCompletion> {
    let (typed_dir, partial) = split_typed(typed);
    let Some(dir) = resolve_dir(typed_dir, base) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<PathCompletion> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            // `metadata` follows symlinks, so a link to a directory completes as one.
            let is_dir = entry.path().metadata().map(|m| m.is_dir()).unwrap_or(false);
            let wanted = name.starts_with(partial)
                && (is_dir || !dirs_only)
                && (!is_hidden(&name) || partial.starts_with('.'));
            wanted.then(|| PathCompletion {
                completion: format!("{typed_dir}{name}{}", if is_dir { "/" } else { "" }),
                name,
                is_dir,
            })
        })
        .collect();
    found.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    found.truncate(MAX_MATCHES);
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh folder per call: tests run in parallel and must not share (or delete) each other's files.
    fn fixture() -> PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "harbor-pathcomplete-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["src", "scripts", ".git"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        std::fs::write(dir.join("README.md"), "").unwrap();
        std::fs::write(dir.join("sample.txt"), "").unwrap();
        dir
    }

    fn names(found: &[PathCompletion]) -> Vec<&str> {
        found.iter().map(|c| c.name.as_str()).collect()
    }

    #[test]
    fn completes_absolute_paths_dirs_first_with_trailing_slash() {
        let dir = fixture();
        let typed = format!("{}/s", dir.display());
        let found = complete(&typed, None, false);
        assert_eq!(names(&found), ["scripts", "src", "sample.txt"]);
        assert!(found[0].completion.ends_with("/scripts/"));
        assert!(found[2].completion.ends_with("/sample.txt"));
    }

    #[test]
    fn relative_paths_resolve_against_the_base() {
        let dir = fixture();
        assert_eq!(names(&complete("sr", Some(&dir), false)), ["src"]);
        assert_eq!(complete("./sr", Some(&dir), false)[0].completion, "./src/");
    }

    #[test]
    fn dirs_only_hides_files() {
        let dir = fixture();
        assert_eq!(names(&complete("s", Some(&dir), true)), ["scripts", "src"]);
    }

    #[test]
    fn hidden_entries_need_a_dot() {
        let dir = fixture();
        assert!(!names(&complete("", Some(&dir), false)).contains(&".git"));
        assert_eq!(names(&complete(".g", Some(&dir), false)), [".git"]);
    }

    #[test]
    fn tilde_expands_but_the_typed_form_is_kept() {
        let found = complete("~/", None, true);
        assert!(found.iter().all(|c| c.completion.starts_with("~/")));
    }

    #[test]
    fn unknown_directories_give_nothing() {
        assert!(complete("/definitely/not/here/x", None, false).is_empty());
        assert!(complete("rel", None, false).is_empty());
    }
}
