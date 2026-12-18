//! Logos for detected project stacks (svgl.app, inlined as bundled SVG files — nothing loads at runtime).
//! A mark that disappears on one theme has a `-dark` variant for the dark theme.
import type { Theme } from "@/store";
import { isLightTheme } from "@/brand/themeMode";

const ASSETS = import.meta.glob("/src/assets/stacks/*.svg", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Stack name as detected by the backend → logo file name (without `.svg`). */
const STACK_ICON_FILE: Record<string, string> = {
  Angular: "angular",
  React: "react",
  "React Native": "react",
  Vue: "vue",
  Svelte: "svelte",
  Solid: "solid",
  "Next.js": "nextjs",
  Nuxt: "nuxt",
  Astro: "astro",
  Remix: "remix",
  Electron: "electron",
  Tauri: "tauri",
  Deno: "deno",
  Fresh: "fresh",
  Bun: "bun",
  Node: "nodejs",
  Vite: "vite",
  NestJS: "nestjs",
  Express: "express",
  Fastify: "fastify",
  "Three.js": "threejs",
  Rust: "rust",
  Go: "go",
  Python: "python",
  Java: "java",
  Swift: "swift",
  PHP: "php",
  Ruby: "ruby",
  "C/C++": "cpp",
  Docker: "docker",
  Django: "django",
  FastAPI: "fastapi",
  Flask: "flask",
  Gradio: "gradio",
  TensorFlow: "tensorflow",
  Laravel: "laravel",
  "Azure Functions": "azure",
  PocketBase: "pocketbase",
  Supabase: "supabase",
  Firebase: "firebase",
  Prisma: "prisma",
  Drizzle: "drizzle",
  MongoDB: "mongodb",
  Redis: "redis",
  PostgreSQL: "postgresql",
  MySQL: "mysql",
  SQLite: "sqlite",
  GraphQL: "graphql",
  Hono: "hono",
  "Tailwind CSS": "tailwind",
  Bootstrap: "bootstrap",
  TypeScript: "typescript",
  Vitest: "vitest",
  Jest: "jest",
  Playwright: "playwright",
  Storybook: "storybook",
  Kubernetes: "kubernetes",
  Terraform: "terraform",
  Vercel: "vercel",
  Netlify: "netlify",
  Cloudflare: "cloudflare",
  Flutter: "flutter",
  Dart: "dart",
  Kotlin: "kotlin",
  Godot: "godot",
  Unity: "unity",
  Zig: "zig",
  Scala: "scala",
  // Everything .NET shares the .NET mark.
  ".NET": "dotnet",
  ".NET Console": "dotnet",
  ".NET Tests": "dotnet",
  "ASP.NET": "dotnet",
  Blazor: "dotnet",
  MAUI: "dotnet",
  WPF: "dotnet",
  WinForms: "dotnet",
  Avalonia: "dotnet",
  "EF / Data": "dotnet",
  xUnit: "dotnet",
  NUnit: "dotnet",
  MSTest: "dotnet",
};

function assetUrl(file: string): string | undefined {
  return ASSETS[`/src/assets/stacks/${file}.svg`];
}

/** URL of the stack's logo for the given theme, or null when there is no logo for it. */
export function stackIconUrl(stack: string | null | undefined, theme: Theme): string | null {
  const file = stack ? STACK_ICON_FILE[stack] : undefined;
  if (!file) return null;
  return (!isLightTheme(theme) ? assetUrl(`${file}-dark`) : undefined) ?? assetUrl(file) ?? null;
}

/** Stacks to show for a project: its full list, or just the primary one for older cached projects. */
export function projectStacks(p: { stack: string | null; stacks?: string[] }): string[] {
  if (p.stacks && p.stacks.length > 0) return p.stacks;
  return p.stack ? [p.stack] : [];
}

/** One logo per distinct image: .NET, Blazor and MAUI share a mark and show it once. Stacks without a logo are skipped. */
export function stackLogos(stacks: string[], theme: Theme): { stack: string; url: string }[] {
  const seen = new Set<string>();
  const logos: { stack: string; url: string }[] = [];
  for (const stack of stacks) {
    const url = stackIconUrl(stack, theme);
    if (url && !seen.has(url)) {
      seen.add(url);
      logos.push({ stack, url });
    }
  }
  return logos;
}
