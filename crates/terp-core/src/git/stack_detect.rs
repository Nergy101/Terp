//! Project stack classification from repository manifest files.
use std::path::Path;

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

/// Classify a .NET project by its `.csproj` SDK and package references.
fn detect_dotnet(dir: &Path) -> Option<String> {
    let files = csproj_files(dir);
    if files.is_empty() {
        return None;
    }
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
