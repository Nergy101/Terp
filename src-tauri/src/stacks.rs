//! All technologies a project uses (Tauri + React + Vite + Rust …), not just the primary stack.
//!
//! `git::detect_stack` picks the one headline stack; this adds the others so the UI can show
//! several logos. The primary stack always comes first.

use std::path::Path;

/// Most technologies listed per project.
const MAX_STACKS: usize = 6;

/// `package.json` dependency → label, in display order. A `@scope/` entry matches any package with that prefix.
const NODE_DEPENDENCIES: &[(&str, &str)] = &[
    // Frameworks and runtimes
    ("next", "Next.js"),
    ("nuxt", "Nuxt"),
    ("nuxt3", "Nuxt"),
    ("@angular/core", "Angular"),
    ("react", "React"),
    ("vue", "Vue"),
    ("svelte", "Svelte"),
    ("@sveltejs/", "Svelte"),
    ("astro", "Astro"),
    ("@remix-run/", "Remix"),
    ("@nestjs/", "NestJS"),
    ("express", "Express"),
    ("fastify", "Fastify"),
    ("hono", "Hono"),
    ("solid-js", "Solid"),
    ("three", "Three.js"),
    ("@react-three/fiber", "Three.js"),
    ("electron", "Electron"),
    ("@tauri-apps/", "Tauri"),
    // Back-end services and data
    ("pocketbase", "PocketBase"),
    ("@supabase/", "Supabase"),
    ("firebase", "Firebase"),
    ("firebase-admin", "Firebase"),
    ("prisma", "Prisma"),
    ("@prisma/client", "Prisma"),
    ("drizzle-orm", "Drizzle"),
    ("mongodb", "MongoDB"),
    ("mongoose", "MongoDB"),
    ("redis", "Redis"),
    ("ioredis", "Redis"),
    ("pg", "PostgreSQL"),
    ("postgres", "PostgreSQL"),
    ("mysql2", "MySQL"),
    ("better-sqlite3", "SQLite"),
    ("sqlite3", "SQLite"),
    ("graphql", "GraphQL"),
    ("@apollo/", "GraphQL"),
    // Tooling
    ("vite", "Vite"),
    ("tailwindcss", "Tailwind CSS"),
    ("bootstrap", "Bootstrap"),
    ("vitest", "Vitest"),
    ("jest", "Jest"),
    ("@playwright/test", "Playwright"),
    ("@storybook/", "Storybook"),
    ("typescript", "TypeScript"),
];

/// Marker file → label for technologies that don't live in `package.json`.
const MARKER_FILES: &[(&str, &str)] = &[
    ("deno.json", "Deno"),
    ("deno.jsonc", "Deno"),
    ("bun.lockb", "Bun"),
    ("bun.lock", "Bun"),
    ("Cargo.toml", "Rust"),
    ("go.mod", "Go"),
    ("Gemfile", "Ruby"),
    ("pyproject.toml", "Python"),
    ("requirements.txt", "Python"),
    ("build.zig", "Zig"),
    ("build.sbt", "Scala"),
    ("build.gradle.kts", "Kotlin"),
    ("fresh.gen.ts", "Fresh"),
    ("project.godot", "Godot"),
    ("ProjectSettings/ProjectVersion.txt", "Unity"),
    ("pubspec.yaml", "Dart"),
    ("src-tauri/Cargo.toml", "Tauri"),
    // PocketBase keeps its data and migrations next to the app.
    ("pb_data", "PocketBase"),
    ("pb_migrations", "PocketBase"),
    ("pb_hooks", "PocketBase"),
    // Infrastructure and hosting
    ("Dockerfile", "Docker"),
    ("docker-compose.yml", "Docker"),
    ("compose.yaml", "Docker"),
    ("k8s", "Kubernetes"),
    ("kustomization.yaml", "Kubernetes"),
    ("Chart.yaml", "Kubernetes"),
    ("main.tf", "Terraform"),
    ("vercel.json", "Vercel"),
    ("netlify.toml", "Netlify"),
    ("wrangler.toml", "Cloudflare"),
    ("wrangler.jsonc", "Cloudflare"),
    ("tsconfig.json", "TypeScript"),
];

/// A dependency named inside a manifest file → label (frameworks that only show up in file contents).
const CONTENT_MARKERS: &[(&str, &str, &str)] = &[
    ("go.mod", "pocketbase/pocketbase", "PocketBase"),
    ("pubspec.yaml", "flutter", "Flutter"),
    // Fresh (Deno): 1.x imports `$fresh/…`, 2.x imports `@fresh/core`.
    ("deno.json", "$fresh", "Fresh"),
    ("deno.json", "@fresh/core", "Fresh"),
    ("deno.jsonc", "$fresh", "Fresh"),
    ("deno.jsonc", "@fresh/core", "Fresh"),
    ("Cargo.toml", "pocketbase", "PocketBase"),
];

fn file_mentions(dir: &Path, file: &str, needle: &str) -> bool {
    std::fs::read_to_string(dir.join(file))
        .map(|text| text.to_lowercase().contains(needle))
        .unwrap_or(false)
}

fn dependency_names(dir: &Path) -> Vec<String> {
    let Ok(raw) = std::fs::read_to_string(dir.join("package.json")) else {
        return Vec::new();
    };
    let Ok(pkg) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Vec::new();
    };
    ["dependencies", "devDependencies", "peerDependencies"]
        .iter()
        .filter_map(|section| pkg.get(section)?.as_object())
        .flat_map(|deps| deps.keys().cloned())
        .collect()
}

fn uses_dependency(deps: &[String], wanted: &str) -> bool {
    if wanted.ends_with('/') {
        deps.iter().any(|d| d.starts_with(wanted))
    } else {
        deps.iter().any(|d| d == wanted)
    }
}

fn technologies_in(dir: &Path) -> Vec<String> {
    let deps = dependency_names(dir);
    let from_deps = NODE_DEPENDENCIES
        .iter()
        .filter(|(dep, _)| uses_dependency(&deps, dep))
        .map(|(_, label)| *label);
    let from_files = MARKER_FILES
        .iter()
        .filter(|(file, _)| dir.join(file).exists())
        .map(|(_, label)| *label);
    let from_contents = CONTENT_MARKERS
        .iter()
        .filter(|(file, needle, _)| file_mentions(dir, file, needle))
        .map(|(_, _, label)| *label);
    // Every C#/F# project runs on .NET, whatever its headline type (Azure Functions, Blazor, MAUI, …).
    let dotnet = (!crate::git::csproj_files(dir).is_empty()).then_some(".NET");
    from_deps
        .chain(from_files)
        .chain(from_contents)
        .chain(dotnet)
        .map(str::to_string)
        .collect()
}

/// Whether the project at `dir` is a Fresh (Deno) app — a frontend framework, so it outranks plain "Deno".
pub fn uses_fresh(dir: &Path) -> bool {
    technologies_in(dir).iter().any(|tech| tech == "Fresh")
}

/// Display priority of a technology: what the project *is* first, tooling last.
fn tier_of(tech: &str) -> u8 {
    match tech {
        "PocketBase" | "Supabase" | "Firebase" | "Prisma" | "Drizzle" | "MongoDB" | "Redis"
        | "PostgreSQL" | "MySQL" | "SQLite" | "GraphQL" => 1,
        "Docker" | "Kubernetes" | "Terraform" | "Vercel" | "Netlify" | "Cloudflare" => 2,
        "Vite" | "Tailwind CSS" | "Bootstrap" | "Vitest" | "Jest" | "Playwright" | "Storybook"
        | "TypeScript" => 3,
        _ => 0,
    }
}

/// Folders never worth looking into for sub-projects.
const SKIPPED_SUBDIRS: &[&str] = &[
    "node_modules",
    "dist",
    "build",
    "target",
    "out",
    "coverage",
    "vendor",
];

/// Technologies of the project's direct subfolders (`tauri/`, `api/`, `browser-extension/`, …), for
/// projects that keep several apps in one repository. One level only.
fn nested_technologies(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut subdirs: Vec<std::path::PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .filter(|path| {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            !name.starts_with('.') && !SKIPPED_SUBDIRS.contains(&name.as_str())
        })
        .collect();
    subdirs.sort();
    subdirs
        .iter()
        .flat_map(|sub| technologies_in(sub))
        .collect()
}

/// The primary stack first, then every other technology found (project root first, then its
/// subfolders), without duplicates.
pub fn detect_stacks(dir: &Path) -> Vec<String> {
    let mut stacks: Vec<String> = crate::git::detect_stack(dir).into_iter().collect();
    for tech in technologies_in(dir)
        .into_iter()
        .chain(nested_technologies(dir))
    {
        if !stacks.contains(&tech) {
            stacks.push(tech);
        }
    }
    // The primary stack stays first; the rest are ordered by tier (stable, so detection order holds within a tier).
    if stacks.len() > 1 {
        stacks[1..].sort_by_key(|tech| tier_of(tech));
    }
    stacks.truncate(MAX_STACKS);
    stacks
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[(&str, &str)]) -> std::path::PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "harbor-stacks-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        for (name, content) in files {
            let path = dir.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, content).unwrap();
        }
        dir
    }

    #[test]
    fn angular_with_three_lists_both() {
        let dir = project(&[(
            "package.json",
            r#"{"dependencies":{"@angular/core":"1","three":"1"}}"#,
        )]);
        let stacks = detect_stacks(&dir);
        assert_eq!(stacks[0], "Angular");
        assert!(stacks.contains(&"Three.js".to_string()));
    }

    #[test]
    fn tauri_react_vite_rust() {
        let dir = project(&[
            (
                "package.json",
                r#"{"dependencies":{"react":"1","@tauri-apps/api":"1"},"devDependencies":{"vite":"1"}}"#,
            ),
            ("src-tauri/Cargo.toml", "[package]\nname=\"x\"\n"),
        ]);
        let stacks = detect_stacks(&dir);
        assert_eq!(stacks[0], "Tauri");
        for wanted in ["React", "Vite"] {
            assert!(
                stacks.contains(&wanted.to_string()),
                "{wanted} in {stacks:?}"
            );
        }
    }

    #[test]
    fn no_duplicates_and_capped() {
        let dir = project(&[(
            "package.json",
            r#"{"dependencies":{"next":"1","react":"1","vue":"1","svelte":"1","express":"1","three":"1","vite":"1"}}"#,
        )]);
        let stacks = detect_stacks(&dir);
        assert!(stacks.len() <= MAX_STACKS);
        let mut unique = stacks.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), stacks.len());
    }

    #[test]
    fn frameworks_outrank_tooling_when_the_list_is_cut() {
        // Sprintendo: Angular at the root, Tauri in tauri/ — Tauri must survive the cap.
        let dir = project(&[
            (
                "package.json",
                r#"{"dependencies":{"@angular/core":"1","react":"1"},"devDependencies":{"tailwindcss":"1","@playwright/test":"1","typescript":"1","vitest":"1","vite":"1"}}"#,
            ),
            ("tauri/src-tauri/Cargo.toml", "[package]\nname=\"x\"\n"),
        ]);
        let stacks = detect_stacks(&dir);
        assert_eq!(stacks[0], "Angular");
        assert!(stacks.contains(&"Tauri".to_string()), "{stacks:?}");
        assert!(
            !stacks.contains(&"TypeScript".to_string()),
            "tooling is cut first: {stacks:?}"
        );
    }

    #[test]
    fn detects_fresh_in_both_generations() {
        let v1 = project(&[(
            "deno.json",
            r#"{"imports":{"$fresh/":"https://deno.land/x/fresh@1.6.8/"}}"#,
        )]);
        let v2 = project(&[("deno.json", r#"{"imports":{"fresh":"jsr:@fresh/core@^2"}}"#)]);
        let legacy = project(&[("deno.json", "{}"), ("fresh.gen.ts", "")]);
        for dir in [v1, v2, legacy] {
            assert!(uses_fresh(&dir));
            assert!(detect_stacks(&dir).contains(&"Deno".to_string()));
        }
        assert!(!uses_fresh(&project(&[("deno.json", "{}")])));
    }

    #[test]
    fn finds_tauri_in_a_subfolder() {
        let dir = project(&[
            ("package.json", r#"{"dependencies":{"@angular/core":"1"}}"#),
            (
                "tauri/package.json",
                r#"{"dependencies":{"@tauri-apps/api":"1"}}"#,
            ),
            ("tauri/src-tauri/Cargo.toml", "[package]\nname=\"x\"\n"),
        ]);
        let stacks = detect_stacks(&dir);
        assert_eq!(stacks[0], "Angular");
        assert!(stacks.contains(&"Tauri".to_string()), "{stacks:?}");
    }

    #[test]
    fn ignores_node_modules_and_hidden_folders() {
        let dir = project(&[
            ("package.json", r#"{"dependencies":{"react":"1"}}"#),
            (
                "node_modules/pkg/package.json",
                r#"{"dependencies":{"vue":"1"}}"#,
            ),
            (".cache/package.json", r#"{"dependencies":{"svelte":"1"}}"#),
        ]);
        let stacks = detect_stacks(&dir);
        assert!(
            !stacks.contains(&"Vue".to_string()) && !stacks.contains(&"Svelte".to_string()),
            "{stacks:?}"
        );
    }

    #[test]
    fn pocketbase_project_in_go_and_js() {
        let go = project(&[(
            "go.mod",
            "module x\nrequire github.com/pocketbase/pocketbase v0.22\n",
        )]);
        assert!(detect_stacks(&go).contains(&"PocketBase".to_string()));
        let js = project(&[
            (
                "package.json",
                r#"{"dependencies":{"pocketbase":"1","react":"1"}}"#,
            ),
            ("pb_data/data.db", ""),
        ]);
        let stacks = detect_stacks(&js);
        assert_eq!(
            stacks.iter().filter(|s| *s == "PocketBase").count(),
            1,
            "{stacks:?}"
        );
    }

    #[test]
    fn tooling_and_services_are_detected() {
        let dir = project(&[
            (
                "package.json",
                r#"{"dependencies":{"@supabase/supabase-js":"1"},"devDependencies":{"tailwindcss":"1","typescript":"1"}}"#,
            ),
            ("main.tf", ""),
        ]);
        let stacks = detect_stacks(&dir);
        for wanted in ["Supabase", "Tailwind CSS", "Terraform"] {
            assert!(
                stacks.contains(&wanted.to_string()),
                "{wanted} in {stacks:?}"
            );
        }
    }

    #[test]
    fn azure_functions_project_also_lists_dotnet() {
        let dir = project(&[(
            "Api/Api.csproj",
            r#"<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.Azure.Functions.Worker" Version="1"/></ItemGroup></Project>"#,
        )]);
        let stacks = detect_stacks(&dir);
        assert_eq!(stacks[0], "Azure Functions");
        assert!(stacks.contains(&".NET".to_string()), "{stacks:?}");
    }

    #[test]
    fn plain_directory_has_none() {
        assert!(detect_stacks(&project(&[("notes.txt", "hi")])).is_empty());
    }
}
