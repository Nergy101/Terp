import { describe, expect, it } from "vitest";
import { projectStacks, stackIconUrl, stackLogos } from "@/lib/stackIcons";

describe("stackIconUrl", () => {
  it("finds logos for common stacks", () => {
    for (const stack of ["Angular", "React", "Tauri", "Deno", ".NET", "ASP.NET", "Rust", "Next.js"]) {
      expect(stackIconUrl(stack, "light"), stack).toBeTruthy();
    }
  });

  it("uses the dark variant on the dark theme when one exists", () => {
    expect(stackIconUrl("Deno", "dark")).not.toBe(stackIconUrl("Deno", "light"));
    expect(stackIconUrl("Angular", "dark")).toBe(stackIconUrl("Angular", "light"));
  });

  it("returns null for unknown or missing stacks", () => {
    expect(stackIconUrl("Elixir", "dark")).toBeNull();
    expect(stackIconUrl(null, "dark")).toBeNull();
  });

  it("covers every .NET flavour", () => {
    for (const s of [
      ".NET Console",
      ".NET Tests",
      "Blazor",
      "MAUI",
      "WPF",
      "WinForms",
      "Avalonia",
      "EF / Data",
      "xUnit",
    ]) {
      expect(stackIconUrl(s, "light"), s).toBe(stackIconUrl(".NET", "light"));
    }
  });
});

describe("more technologies", () => {
  it("has logos for databases, services and tooling", () => {
    for (const stack of [
      "Fresh",
      "PocketBase",
      "Supabase",
      "Tailwind CSS",
      "TypeScript",
      "PostgreSQL",
      "Kubernetes",
      "Flutter",
      "Vercel",
    ]) {
      expect(stackIconUrl(stack, "light"), stack).toBeTruthy();
    }
  });
});

describe("multiple stacks", () => {
  it("shows every distinct logo, e.g. Angular next to Three.js", () => {
    const logos = stackLogos(["Angular", "Three.js"], "light");
    expect(logos.map((l) => l.stack)).toEqual(["Angular", "Three.js"]);
  });

  it("shows a shared mark once and skips stacks without a logo", () => {
    expect(stackLogos([".NET", "Blazor", "Elixir", "Docker"], "light").map((l) => l.stack)).toEqual([
      ".NET",
      "Docker",
    ]);
  });

  it("falls back to the primary stack for projects cached without a list", () => {
    expect(projectStacks({ stack: "Rust" })).toEqual(["Rust"]);
    expect(projectStacks({ stack: "Rust", stacks: [] })).toEqual(["Rust"]);
    expect(projectStacks({ stack: "Tauri", stacks: ["Tauri", "React"] })).toEqual(["Tauri", "React"]);
    expect(projectStacks({ stack: null })).toEqual([]);
  });
});
