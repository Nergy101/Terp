//! Made-up workspace for screenshots and the docs site. Nothing here is real: the person is "User",
//! the paths live under /Users/user, and the repos are invented.
import type {
  AgentSession,
  HistoryEntry,
  PrInfo,
  ProjectInfo,
  TerpConfig,
  WorktreeOverview,
} from "@/lib/tauri";

const NOW = Math.floor(Date.now() / 1000);
const ago = (minutes: number) => NOW - minutes * 60;
const HOME = "/Users/user";

function project(root: string, name: string, over: Partial<ProjectInfo>): ProjectInfo {
  return {
    path: `${HOME}/${root}/${name}`,
    name,
    root: `~/${root}`,
    remote: `git@github.com:acme/${name}.git`,
    branch: "main",
    dirty: false,
    ahead: 0,
    behind: 0,
    last_commit: "Update dependencies",
    last_commit_ts: ago(180),
    last_change_ts: ago(180),
    stack: "TypeScript",
    stacks: ["TypeScript"],
    ...over,
  };
}

export const PROJECTS: ProjectInfo[] = [
  project("code", "api", { dirty: true, ahead: 2, stack: "TypeScript", last_change_ts: ago(8) }),
  project("code", "web", { branch: "feat/login", behind: 4, last_change_ts: ago(25) }),
  project("code", "design-tokens", { dirty: true, stack: "TypeScript", last_change_ts: ago(300) }),
  project("code", "terp", { stack: "Rust", stacks: ["Rust", "TypeScript"], last_change_ts: ago(40) }),
  project("code", "muorg", { stack: "Kotlin", stacks: ["Kotlin"] }),
  project("code", "docs", { stack: "Markdown", stacks: ["Markdown"] }),
  project("repos", "infra", {
    branch: "chore/tf",
    ahead: 1,
    stack: "Terraform",
    stacks: ["Terraform", "Python"],
  }),
  project("repos", "billing", { stack: "Python", stacks: ["Python"] }),
  project("repos", "mobile", { stack: "Kotlin", stacks: ["Kotlin"] }),
  project("repos", "scripts", { stack: "Python", stacks: ["Python"] }),
];

const session = (
  id: number,
  cli: string,
  cwd: string,
  goal: string,
  startedMin: number,
  quietSec: number,
): AgentSession => ({
  id,
  cli,
  cwd: `${HOME}/${cwd}`,
  pid: 4000 + id,
  started_at: ago(startedMin),
  status: "running",
  goal,
  last_output_at: Date.now() - quietSec * 1000,
  conversation_id: null,
});

export const SESSIONS: AgentSession[] = [
  session(1, "vibe", "code/web", "Fix login redirect", 52, 240),
  session(2, "claude", "code/api", "Add rate limiting", 35, 2),
  session(3, "codex", "repos/infra", "Bump runners", 20, 1),
  session(4, "zsh", "code/terp", "", 90, 15),
  session(5, "claude", "code/api.feat-rate-limit", "Write tests for the limiter", 18, 400),
  session(6, "vibe", "repos/billing", "Migrate invoices to v2", 9, 1),
];

/** Session 1 is the one waiting for the user. */
export const ATTENTION_IDS = [1];

const history = (cli: string, cwd: string, goal: string, minutes: number): HistoryEntry => ({
  cli,
  cwd: `${HOME}/${cwd}`,
  goal,
  started_at: ago(minutes),
  model: null,
});

export const HISTORY: HistoryEntry[] = [
  history("claude", "code/api", "Add rate limiting", 12),
  history("vibe", "code/web", "Fix login redirect", 70),
  history("codex", "repos/infra", "Bump runners", 190),
  history("claude", "code/docs", "Write release notes", 1500),
];

export const WORKTREES: WorktreeOverview[] = [
  {
    project: `${HOME}/code/api`,
    project_name: "api",
    path: `${HOME}/code/api.feat-rate-limit`,
    branch: "feat/rate-limit",
    dirty: true,
    last_active: ago(2 * 24 * 60),
  },
  {
    project: `${HOME}/code/web`,
    project_name: "web",
    path: `${HOME}/code/web.fix-login`,
    branch: "fix/login",
    dirty: false,
    last_active: ago(5 * 24 * 60),
  },
  {
    project: `${HOME}/repos/infra`,
    project_name: "infra",
    path: `${HOME}/repos/infra.tf-1.9`,
    branch: "infra/tf-1.9",
    dirty: false,
    last_active: ago(16 * 24 * 60),
  },
];

export const PRS: PrInfo[] = [
  {
    repo: `${HOME}/code/api`,
    repo_name: "api",
    number: 214,
    title: "Add rate limiting to public routes",
    author: "user",
    bot: null,
    url: "https://github.com/acme/api/pull/214",
    head_ref: "feat/rate-limit",
    base_ref: "main",
    draft: false,
    mergeable: "MERGEABLE",
    checks: "passing",
  } as PrInfo,
  {
    repo: `${HOME}/code/web`,
    repo_name: "web",
    number: 98,
    title: "Bump vite from 6.3 to 7.0",
    author: "dependabot",
    bot: "dependabot",
    url: "https://github.com/acme/web/pull/98",
    head_ref: "dependabot/npm_and_yarn/vite-7.0",
    base_ref: "main",
    draft: false,
    mergeable: "MERGEABLE",
    checks: "pending",
  } as PrInfo,
];

export const CONFIG: TerpConfig = {
  roots: {
    "~/code": { tracker: "github", agent: "claude", team: null, args: null },
    "~/repos": { tracker: "linear", agent: "vibe", team: "ACME", args: null },
  },
  integrations: { swrm: false },
  trackers: { linear: { api_key: null } },
  agent_modes: { claude: "acceptEdits", vibe: "smart-approve" },
  extra_agents: [],
};

export const BOOKMARKS = PROJECTS.slice(0, 6).map((p) => p.path);

export const CONFIG_TEXT = `# ~/.terp/config.toml
[roots."~/code"]
tracker = "github"
agent = "claude"

[roots."~/repos"]
tracker = "linear"
agent = "vibe"
team = "ACME"
`;

/** What the terminal of the waiting session shows. */
export const WAITING_TERMINAL = [
  "\x1b[1m> Fix the login redirect\x1b[0m",
  "",
  "I found the cause in src/auth/redirect.ts. To fix it I need to change the callback URL handling.",
  "",
  "\x1b[33mDo you want to proceed?\x1b[0m",
  "  \x1b[36m❯ 1. Yes\x1b[0m",
  "    2. Yes, and don't ask again for edits in this session",
  "    3. No, and tell me what to do differently",
  "",
].join("\r\n");

/** Vibe uses an alternate screen and synchronized full-screen redraws. */
export const VIBE_FULL_SCREEN_TERMINAL = [
  "\x1b[?1049h",
  "\x1b[?2026h",
  "\x1b[2;3HMistral Vibe",
  "\x1b[4;15HType /help for more information",
  "\x1b[31;1HInitializing…",
  "\x1b[8;1H← sessions · ~/repos",
  "\x1b[?2026l",
].join("");

/** Stale raw history used to verify alternate-screen reattachment uses the current screen. */
export const VIBE_STALE_FULL_SCREEN_TERMINAL = [
  "\x1b[?1049h",
  "\x1b[2;3HStale Vibe screen",
  "\x1b[?2026l",
].join("");

/** What a busy agent's terminal shows. */
export const WORKING_TERMINAL = [
  "\x1b[1m> Add rate limiting to the public routes\x1b[0m",
  "",
  "\x1b[32m●\x1b[0m Read(src/routes/index.ts)",
  "  \x1b[2m⎿  Read 84 lines\x1b[0m",
  "\x1b[32m●\x1b[0m Write(src/middleware/rateLimit.ts)",
  "  \x1b[2m⎿  Wrote 41 lines\x1b[0m",
  "\x1b[32m●\x1b[0m Update(src/routes/index.ts)",
  "  \x1b[2m⎿  Updated src/routes/index.ts with 3 additions\x1b[0m",
  "\x1b[32m●\x1b[0m Bash(npm test -- rateLimit)",
  "  \x1b[2m⎿  PASS  src/middleware/rateLimit.test.ts (6 tests)\x1b[0m",
  "",
  "\x1b[33m✻ Running the full suite…\x1b[0m",
  "",
].join("\r\n");
