//! Quick actions: pure helpers for pinned commands and agent prompts, on one project or a whole folder.
import type { CommandPreset, ProjectInfo } from "@/lib/tauri";

export type ActionKind = "command" | "prompt";
export type ActionScope = "project" | "folder";

export const kindOf = (p: Pick<CommandPreset, "kind">): ActionKind =>
  p.kind === "prompt" ? "prompt" : "command";
export const scopeOf = (p: Pick<CommandPreset, "scope">): ActionScope =>
  p.scope === "folder" ? "folder" : "project";

/** A workspace root that holds projects (a "folder" on the Home page). */
export interface FolderOption {
  root: string;
  label: string;
  projects: ProjectInfo[];
}

/** `/Users/me/code` → `~/code` */
export function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

/** Folders that contain at least one project, A→Z. */
export function folderOptions(projects: ProjectInfo[]): FolderOption[] {
  const byRoot = new Map<string, FolderOption>();
  for (const p of projects) {
    const entry = byRoot.get(p.root) ?? { root: p.root, label: shortPath(p.root), projects: [] };
    entry.projects.push(p);
    byRoot.set(p.root, entry);
  }
  return [...byRoot.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Quote for a POSIX shell: wrap in single quotes. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** One shell script that runs `command` in every project of a folder, labelled and one after another. */
export function folderCommandScript(command: string, projects: ProjectInfo[]): string {
  return projects
    .map((p) => `echo ${shellQuote(`▶ ${p.name}`)}; (cd ${shellQuote(p.path)} && ${command}); echo`)
    .join("\n");
}

/** Context for a prompt that targets a whole folder: which projects it holds and their git state. */
export function folderPromptContext(folder: Pick<FolderOption, "root" | "projects">): string {
  const rows = folder.projects.map((p) => {
    const state = [
      p.dirty ? "uncommitted changes" : "clean",
      p.ahead > 0 ? `ahead ${p.ahead}` : "",
      p.behind > 0 ? `behind ${p.behind}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    return `- ${p.name} (${p.path}): branch ${p.branch ?? "(detached)"}, ${state}`;
  });
  return `You are working in the folder ${folder.root}, which contains these projects:\n${rows.join("\n")}\n\n`;
}

/** The text sent to the agent: folder prompts get the project list in front. */
export function promptFor(
  preset: Pick<CommandPreset, "command" | "scope">,
  folder: FolderOption | undefined,
): string {
  return scopeOf(preset) === "folder" && folder
    ? folderPromptContext(folder) + preset.command
    : preset.command;
}

export interface Suggestion {
  label: string;
  text: string;
}

/** Stack-specific shell commands (keyed by a project's primary stack). */
export const COMMAND_SUGGESTIONS: Record<string, Suggestion[]> = {
  node: [
    { label: "Dev", text: "npm run dev" },
    { label: "Test", text: "npm test" },
    { label: "Build", text: "npm run build" },
    { label: "Outdated", text: "npm outdated" },
  ],
  rust: [
    { label: "Test", text: "cargo test" },
    { label: "Build", text: "cargo build" },
    { label: "Check", text: "cargo check" },
    { label: "Clippy", text: "cargo clippy --all-targets" },
  ],
  python: [
    { label: "Pytest", text: "pytest" },
    { label: "Ruff", text: "ruff check ." },
  ],
  go: [
    { label: "Test", text: "go test ./..." },
    { label: "Build", text: "go build ./..." },
  ],
  dotnet: [
    { label: "Build", text: "dotnet build" },
    { label: "Test", text: "dotnet test" },
  ],
};

/** Commands that make sense in any project, and so across a whole folder. */
export const GIT_COMMAND_SUGGESTIONS: Suggestion[] = [
  { label: "Fetch", text: "git fetch --all --prune" },
  { label: "Pull (ff)", text: "git pull --ff-only" },
  { label: "Status", text: "git status -sb" },
  { label: "Recent log", text: "git log --oneline -5" },
];

export const PROMPT_SUGGESTIONS: Suggestion[] = [
  {
    label: "Review changes",
    text: "Review my uncommitted changes. Point out bugs, risky spots and anything missing, then suggest fixes.",
  },
  {
    label: "Explain repo",
    text: "Explain what this project does, how it is organised and where to start reading.",
  },
  {
    label: "Add tests",
    text: "Find the least-tested important code and add focused tests for it. Run them.",
  },
  {
    label: "Update deps",
    text: "Check for outdated or vulnerable dependencies and update the safe ones. Run the tests afterwards.",
  },
  {
    label: "Commit nicely",
    text: "Group my uncommitted changes into sensible commits with good messages. Do not push.",
  },
];

export function commandSuggestions(scope: ActionScope, project: ProjectInfo | null): Suggestion[] {
  const stack = scope === "project" && project?.stack ? (COMMAND_SUGGESTIONS[project.stack] ?? []) : [];
  return [...stack, ...GIT_COMMAND_SUGGESTIONS];
}
