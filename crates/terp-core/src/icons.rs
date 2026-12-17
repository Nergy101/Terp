//! Project icon discovery: find `.ico` files in a project and turn the most
//! plausible one into a PNG data URL the frontend can drop into an `<img>`.
//!
//! WebKit (the Tauri webview on macOS) does not render `.ico` in `<img>` tags,
//! so every candidate is decoded and re-encoded as PNG here. The `ico` crate
//! reads the icon directory (each entry may be PNG or BMP/DIB); the `image`
//! crate re-encodes the largest frame as PNG.
use anyhow::Result;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// One `.ico` file found in a project, with a PNG preview of its largest frame.
#[derive(Debug, Clone, Serialize)]
pub struct IconCandidate {
    /// Absolute path — also the value stored in the project's `logo` override.
    pub path: String,
    /// Path relative to the project root, for display in the picker.
    pub rel: String,
    /// File size in bytes.
    pub bytes: u64,
    /// Heuristic score; the auto-pick is the highest-scoring candidate.
    pub score: i64,
    /// `data:image/png;base64,…` preview of the largest embedded frame.
    pub data_url: String,
}

/// Directories that never hold a project's own icon (dependencies, build output, VCS).
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".hg",
    ".svn",
    "target",
    "dist",
    "build",
    "out",
    ".next",
    ".nuxt",
    ".turbo",
    "coverage",
    "vendor",
    ".idea",
    ".vscode",
    "__pycache__",
];

/// How deep below the project root to look for `.ico` files.
const MAX_DEPTH: usize = 4;

/// Never consider more than this many candidates (keeps scanning cheap on huge trees).
const MAX_CANDIDATES: usize = 24;

/// Find every `.ico` in `dir` (bounded depth, skipping dependency/build dirs),
/// score each, and return them best-first with PNG previews attached.
pub fn find_project_icons(dir: &Path) -> Result<Vec<IconCandidate>> {
    let mut files = Vec::new();
    walk(dir, 0, &mut files);
    files.truncate(MAX_CANDIDATES);

    let project_name = dir
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mut out = Vec::new();
    for path in files {
        let Some(data_url) = ico_png_data_url(&path) else {
            continue; // unreadable / not a real icon — skip it
        };
        let rel = path
            .strip_prefix(dir)
            .map(|r| r.display().to_string())
            .unwrap_or_else(|_| path.display().to_string());
        let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let depth = path
            .strip_prefix(dir)
            .map(|r| r.components().count())
            .unwrap_or(0);
        let score = score_candidate(&path, depth, bytes, &project_name);
        out.push(IconCandidate {
            path: path.display().to_string(),
            rel,
            bytes,
            score,
            data_url,
        });
    }
    out.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.rel.cmp(&b.rel)));
    Ok(out)
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if path.is_dir() {
            if !SKIP_DIRS.contains(&name.as_str()) {
                walk(&path, depth + 1, out);
            }
        } else if name.ends_with(".ico") {
            out.push(path);
        }
    }
}

/// Heuristic: which `.ico` is most likely *this* project's logo?
/// Name beats location beats size: a root-level `favicon.ico` or `logo.ico`
/// outranks a random icon buried in `assets/`, and a file named after the
/// project outranks both.
fn score_candidate(path: &Path, depth: usize, bytes: u64, project_name: &str) -> i64 {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mut score = 0i64;
    if stem.contains("logo") || stem.contains("favicon") {
        score += 100;
    } else if stem.contains("icon") {
        score += 60;
    }
    if !project_name.is_empty() && stem.contains(&project_name) {
        score += 50;
    }
    // Shallower files win; each directory level costs 10 points.
    score -= 10 * depth as i64;
    // Slight preference for non-tiny files (real logos over 16×16 stubs).
    score += (bytes / 2048).min(20) as i64;
    score
}

/// Decode an `.ico` file and re-encode its largest frame as a PNG data URL.
/// `None` when the file is missing, unreadable, or not a valid icon.
pub fn ico_png_data_url(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let dir = ico::IconDir::read(std::io::Cursor::new(bytes)).ok()?;
    // Pick the frame with the largest area — that is what an `<img>` would show.
    let best = dir
        .entries()
        .iter()
        .max_by_key(|e| e.width() as u64 * e.height() as u64)?;
    let img = best.decode().ok()?;
    let rgba = img.rgba_data();
    let mut png = std::io::Cursor::new(Vec::new());
    image::write_buffer_with_format(
        &mut png,
        rgba,
        img.width(),
        img.height(),
        image::ColorType::Rgba8,
        image::ImageFormat::Png,
    )
    .ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        B64.encode(png.into_inner())
    ))
}

/// Resolve which icon a project should show: the explicit `logo` override
/// (`Some("")` = "none — use the agent icon"), else the top auto-picked candidate.
/// Returns the candidate's data URL.
pub fn logo_data_url(override_logo: Option<&str>, candidates: &[IconCandidate]) -> Option<String> {
    match override_logo {
        Some("") => None, // explicit "none": fall back to the agent icon
        Some(path) => candidates
            .iter()
            .find(|c| c.path == path)
            .or_else(|| candidates.first())
            .map(|c| c.data_url.clone()),
        None => candidates.first().map(|c| c.data_url.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a minimal valid 2×2 RGBA `.ico` (PNG-compressed frame).
    fn tiny_ico() -> Vec<u8> {
        let mut png = std::io::Cursor::new(Vec::new());
        image::write_buffer_with_format(
            &mut png,
            &[
                255u8, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
            ],
            2,
            2,
            image::ColorType::Rgba8,
            image::ImageFormat::Png,
        )
        .unwrap();
        let png_bytes = png.into_inner();
        let mut ico = Vec::new();
        ico.extend_from_slice(&[0, 0, 1, 0, 1, 0]); // header, 1 entry
        ico.push(2); // width
        ico.push(2); // height
        ico.extend_from_slice(&[0, 0, 1, 0, 32, 0]); // colors, reserved, planes, bpp
        ico.extend_from_slice(&(png_bytes.len() as u32).to_le_bytes());
        ico.extend_from_slice(&22u32.to_le_bytes()); // offset
        ico.extend_from_slice(&png_bytes);
        ico
    }

    #[test]
    fn decodes_largest_frame_to_png_data_url() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("favicon.ico");
        std::fs::write(&p, tiny_ico()).unwrap();
        let url = ico_png_data_url(&p).expect("should decode");
        assert!(url.starts_with("data:image/png;base64,"));
        // Round-trips as a PNG.
        let b64 = url.strip_prefix("data:image/png;base64,").unwrap();
        let raw = B64.decode(b64).unwrap();
        let img = image::load_from_memory_with_format(&raw, image::ImageFormat::Png).unwrap();
        assert_eq!((img.width(), img.height()), (2, 2));
    }

    #[test]
    fn rejects_non_icon_files() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("junk.ico");
        std::fs::write(&p, b"not an icon at all").unwrap();
        assert!(ico_png_data_url(&p).is_none());
    }

    #[test]
    fn finds_and_ranks_icons_best_first() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("random.ico"), tiny_ico()).unwrap();
        let assets = root.join("assets");
        std::fs::create_dir(&assets).unwrap();
        std::fs::write(assets.join("favicon.ico"), tiny_ico()).unwrap();
        let nm = root.join("node_modules").join("pkg");
        std::fs::create_dir_all(&nm).unwrap();
        std::fs::write(nm.join("logo.ico"), tiny_ico()).unwrap(); // must be skipped

        let found = find_project_icons(root).unwrap();
        assert_eq!(found.len(), 2);
        // favicon.ico (assets/) beats random.ico at the root: name matters more than depth.
        assert!(found[0].rel.ends_with("favicon.ico"));
        assert!(found.iter().all(|c| !c.rel.contains("node_modules")));
        assert!(found[0].score > found[1].score);
    }

    #[test]
    fn logo_override_semantics() {
        let c = IconCandidate {
            path: "/p/logo.ico".into(),
            rel: "logo.ico".into(),
            bytes: 1,
            score: 1,
            data_url: "data:image/png;base64,AA".into(),
        };
        let c2 = IconCandidate {
            path: "/p/other.ico".into(),
            ..c.clone()
        };
        let list = vec![c.clone(), c2];
        assert_eq!(logo_data_url(None, &list), Some(c.data_url.clone())); // auto = best
        assert_eq!(logo_data_url(Some(""), &list), None); // explicit none
        assert_eq!(
            logo_data_url(Some("/p/other.ico"), &list),
            Some("data:image/png;base64,AA".into())
        );
        assert_eq!(logo_data_url(Some("/gone.ico"), &list), Some(c.data_url)); // unknown path → best
    }
}
