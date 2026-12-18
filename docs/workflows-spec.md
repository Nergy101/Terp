# Workflows — spec

Status: implemented (phases 1–3, see §11) · Base: v0.1.26 · Feature #1 from the suggestions pass
(multi-agent sequences + A/B races)

## 1. Summary

Today every Terp action is one-shot: one agent, one prompt, one worktree
(Plan, Quick Actions, "Let agent clean up"). **Workflows** chain agents:
a named, config-defined sequence of steps where each step is an agent
session in a shared worktree, with a handoff packet between steps — e.g.
`claude` implements → `codex` reviews the diff → `claude` applies the
review. A second kind, **race**, runs the same prompt through several
agents concurrently in twin worktrees for A/B comparison.

Goals:

- Reuse existing machinery (spawn paths, attention states, worktrees, diff).
- Never auto-advance past a step the user hasn't approved unless the step
  explicitly opts in and the "done" signal is strong.
- Work identically from the app UI and the `terp` CLI.
- Survive app restarts as *bookkeeping* (live PTYs don't — see §5.5).

Non-goals (v1): parallel fan-out/fan-in beyond race lanes, auto-merge or
cherry-pick of race winners, retry loops, scheduling, a GUI workflow
editor (raw TOML only at first).

## 2. Current seams this builds on

| Seam | Where | Reuse |
| --- | --- | --- |
| Config model + validation | `crates/terp-core/src/config.rs` (`TerpConfig`, `save_config_text` validates by parsing) | new `workflows` field, `#[serde(default)]` = backwards compatible |
| Agent spawn w/ prompt | `sessions::run_agent_prompt`, `build_prompt_args`, `spawn_recorded_agent` (history recording) | step spawning; needs a mode/extra-args variant |
| Agent allow-list | `sessions::allowed_agent`, `allowed_dir` (private) | CLI/`workflows.start` validation |
| Session state | `procs::AgentSession` (`status`, `last_output_at`, `goal`), `screen_lines(id)`, `write(id, …)` | step liveness, handoff packet, future same-session steps |
| Attention | `attention.rs`: watcher thread (`Attention::start`, 1.5 s tick), `HookState::{Working,Idle,NeedsInput,Done}`, `AttentionReason::{Finished,Quiet,…}`, `QUIET_BEFORE_ATTENTION_MS = 12_000`, `shows_working()` | "step looks done" / "needs you" signals; engine thread follows `Attention::start` pattern |
| Hook path | PTYs get `TERP_SESSION_ID`; agents can call `terp signal … done` → IPC `attention.signal` | strongest auto-advance signal |
| Worktrees | `worktrees::create` (validates branch, `git worktree add -b ../<branch> HEAD`); `begin_work::run` (create-or-reuse + branch naming + context bundle) | sequence = 1 shared worktree; race = 1 per lane |
| Diff | `git::repo_diff` / `DiffFile{additions,deletions,…}`; `Diff.tsx` reads `selectedProject` only | handoff diffstat (new core helper, §7.3); race compare needs `Diff` to accept a cwd |
| Per-session git delta | `src-tauri/src/git_delta.rs` (`baseline`, `delta_since`) used by stats sampler | **move to terp-core** (`git::delta`); engine needs it too |
| CLI/IPC | `ipc::methods::dispatch`, `sessions.wait` streaming, `cli::wait` exit codes (0 / 10 needs-you / 124 timeout) | new `workflows.*` methods + `terp workflow …` |
| Frontend patterns | Plan modes (`ticket` \| `prompt`), react-query polling (`Sessions` 1.5 s, `Diff` 5 s), `attention://changed` event + invalidate | Workflow segment in Plan; run queries poll + event-invalidated |

The hard constraint underneath everything: **agent sessions are interactive
PTYs that do not exit when the agent finishes a task.** Claude Code sitting
at its prompt is still `SessionStatus::Running`. There is no reliable
"process exited" signal for most agents — §5.2 is built around that.

## 3. User experience

### 3.1 Defining a workflow (config)

In `~/.terp/config.toml` (raw editor in Settings already exists):

```toml
# Sequential: implement → review (different agent) → apply review.
[[workflows]]
name = "review-fix"
description = "Claude implements, Codex reviews, Claude applies the review"
# kind = "sequence"        # default
# advance = "gate"         # default; see §5.3
# roots = ["~/code"]       # optional: only offer under these roots

[[workflows.steps]]
role = "implement"
agent = "claude"
prompt = "Implement:\n\n{goal}\n\n{context}"

[[workflows.steps]]
role = "review"
agent = "codex"
prompt = """
Review the changes for: {goal}

Branch: {branch}
Commits since the previous step:
{prev_commits}

Diffstat:
{prev_diffstat}

Report blocking issues first, then nits. Do not edit files.
"""
advance = "gate"

[[workflows.steps]]
role = "apply-review"
agent = "claude"
prompt = "Apply the review from the previous session. Its final screen:\n\n{prev_screen}\n\nOriginal goal: {goal}"
args = "--model opus"
# verify = "cargo test"    # optional shell gate, §5.4 (phase 2)
# timeout_mins = 45        # per-step, default 60

# Race: same prompt, several agents, compare the diffs.
[[workflows]]
name = "ab-fix"
description = "Race claude vs codex vs vibe on one prompt"
kind = "race"
agents = ["claude", "codex", "vibe"]
prompt = "Fix the failing redirect:\n\n{goal}"
```

### 3.2 Starting a run

- **Plan tab** gains a third mode segment, **Workflow**: workflow picker
  (name, description, kind, step/lane summary with agent logos), then the
  same goal sources as today — a ticket number (→ `begin_work` branch +
  worktree + context bundle, as now) or a free-text goal (→ new branch
  `wf-<slug>` from `begin_work::branch_name` logic, worktree created).
  *Start workflow* creates the run, spawns step 1 (or all race lanes),
  and jumps to Sessions focused on the step session.
- **Palette** (`⌘K`): "Run workflow: …" entries for the selected project
  (phase 2).
- **CLI**: `terp workflow run review-fix --goal "…"` /
  `--ticket NER-123`, `--no-launch` honored like `terp new`.

### 3.3 Watching and steering a run

- **Plan tab run card** (per selected project): run state, step timeline
  (role, agent, state dot, session jump link, per-step delta
  files/commits/+−, verify result), and actions: **Continue** (gate),
  **Skip step**, **Cancel run**. Step sessions are ordinary sessions —
  the user answers agent questions inside the step's own terminal while
  the run sits paused at that step.
- **Race compare**: per-lane cards in the run view, each embedding a diff
  for that lane's worktree (`Diff` refactored to take a cwd, §9), with
  **Keep** (marks winner, suggests the existing worktree-removal flow for
  losers) and **Discard lane** (confirms, then removes that worktree via
  existing worktree commands). No auto-merge in v1.
- **CLI**: `terp workflow list|status|wait|cancel`. `wait` mirrors
  `terp wait` semantics: exit 0 = run completed, 10 = paused needing you
  (gate or agent question), 124 = timeout, 1 = failed/cancelled.

## 4. Config schema

```rust
// config.rs, next to AgentModeDef
pub struct WorkflowDef {
    pub name: String,                 // unique, required
    pub description: Option<String>,
    #[serde(default)] pub kind: WorkflowKind,      // Sequence (default) | Race
    #[serde(default)] pub advance: Advance,        // Gate (default) | Auto
    #[serde(default)] pub roots: Vec<String>,      // root keys filter; empty = all
    // sequence
    #[serde(default)] pub steps: Vec<WorkflowStepDef>,
    // race
    #[serde(default)] pub agents: Vec<String>,
    #[serde(default)] pub prompt: Option<String>,
}

pub struct WorkflowStepDef {
    pub role: String,                  // label; selects built-in prompt if prompt omitted
    pub agent: Option<String>,         // None = folder agent (then step 1 fallback "claude", like run_agent_prompt)
    pub prompt: Option<String>,        // template, §6
    #[serde(default)] pub advance: Option<Advance>,
    pub mode: Option<String>,          // agent-mode override name; None = configured default mode
    pub args: Option<String>,          // extra CLI args (split via config::split_args)
    pub verify: Option<String>,        // phase 2
    pub timeout_mins: Option<u64>,     // default 60, 0 = none
}
```

Validation (at start, and reported per-workflow by `workflows.list` with
an `error` field so one bad definition doesn't hide the rest):

- duplicate/empty `name`; sequence with zero steps; race with `<2` agents
  or steps also set; unknown agent (not in `agent_list(cfg)` — reuse
  `allowed_agent` semantics); unknown `{template_var}`; branch name from
  goal/ticket must pass `worktrees::validate_branch`.

Semantic errors must not brick config loading — same philosophy as the
current parse-fallback: show the workflow as invalid in UI/CLI output.

## 5. Runtime model

### 5.1 State machine

```
Pending ──spawn──▶ Running(step i) ──step ready──▶ (verify?) ──▶ gate? ──▶ PausedGate ──Continue──▶ Running(i+1)
                     │  ▲                              │                        │
                     │  └── agent flagged needs-you ───┴── (substate: still Running,
                     │       user answers in its terminal; run does NOT advance)
                     ├── step timeout ──▶ PausedGate (alert, session left alive)
                     ├── session exited ──▶ treated as "ready" (see §5.2)
                     └── Cancel run ──▶ Cancelled (session handling §5.6)
Running(last step) ──ready──▶ Completed
Any state ──spawn failure──▶ Failed (detail kept on the run)
```

Race: `Running` fans out to one lane state per agent; the run completes
when every lane is ready/done; per-lane Keep/Discard are post-completion
actions, not state transitions.

### 5.2 "Step ready" detection (ranked signals)

1. **Hook done** — agent lifecycle hook called `terp signal $TERP_SESSION_ID done`
   (attention reason `Finished`). Zero false positives.
2. **Process exited** — `SessionStatus != Running`. Reliable where it happens
   (shell steps later; some one-shot CLIs), rare for interactive TUIs.
3. **Idle** — silent > `idle_secs` (default 30, configurable) **and** not
   flagged needs-you (`attention.list()`) **and** screen not busy
   (`attention`'s `shows_working`, made `pub(crate)`). Heuristic only.
4. **Manual** — user clicks Continue (always available; confirms if the
   session produced output in the last 5 s).

Rules:

- **Needs-you always wins.** While the step session is flagged, the run
  shows "waiting for you in step N" and never advances, whatever `advance` says.
- `advance = "gate"` (default): signals 1–3 only *surface* the Continue
  action ("step looks done — review the diff, then continue"); nothing
  spawns until the user acts.
- `advance = "auto"`: signals 1–2 advance immediately; signal 3 advances
  only in phase 2 (heuristic), never in v1.
- Per-step timeout → pause at gate with an alert (same sink/`attention://raised`
  style notification), session untouched.

### 5.3 Fresh session per step (v1)

Each step spawns a **new** session (`sessions::run_agent_prompt` variant
accepting `mode` + extra args; folder args apply only when the step agent
is the folder's own agent, per the existing rule in `build_prompt_args`;
history recorded with goal `"<workflow> · <role>: <goal>"` so
Reopen/Fork keep working). Context crosses steps via the handoff packet
(§6), not via conversation continuity. `session = "continue"` (write the
next prompt into the same PTY via `procs::write`) is a phase-2 experiment —
TUI paste behaviour varies too much to trust blindly.

### 5.4 Verify commands (phase 2)

Optional per-step `verify = "cargo test"`: run by the engine (not a PTY)
when the step first looks ready, on its own thread with timeout
(summarize.rs timeout pattern), tail captured (last ~4 KB). Red verify →
auto runs pause at the gate instead of advancing; gate runs show the
output and require "Continue anyway". `{verify_output}` becomes a
template var. Runs via the login shell `-c` — documented as config-trusted,
same trust level as agent `args`.

### 5.5 Persistence and app restart

Runs and steps persist in SQLite (§7.2) with a snapshot of the resolved
`WorkflowDef` (editing config mid-run never mutates a live run). PTYs do
not survive app exit. On engine start, any run in `Running`/`PausedGate`
whose session id is no longer live becomes `PausedGate` with detail
"session ended — app restarted?" and actions: **Resume session** (existing
`resume_conversation` via the step's captured conversation id), **Skip
step**, **Cancel run**. Session ids are per-app-lifetime (`NEXT_ID`), so
steps also store `conversation_id` (captured from `procs.list()` after spawn).

### 5.6 Cancel semantics

Cancel stops the run; the live step session is **left running** by
default (note shown in UI; `terp workflow cancel --kill` or a UI confirm
checkbox terminates it). Worktrees/branches are never deleted by cancel —
cleanup stays with the existing worktree flows.

## 6. Handoff packet and prompt templates

Templates are plain `{var}` substitution, rendered at step spawn. Unknown
vars are a validation error (§4), never silently empty.

| Var | Value |
| --- | --- |
| `{goal}` | run goal (or ticket title) |
| `{ticket}` | ticket number, empty for free-prompt runs |
| `{branch}` / `{worktree}` | run branch / worktree path |
| `{context}` | `ContextBundle` lines from `begin_work` (ticket flow; else repo docs/log/status summary, reusing `gather_context`/`repo_state_summary`) |
| `{prev_diffstat}` | files + insertions/deletions since previous step's baseline (`git::diffstat_since`, §7.3) |
| `{prev_commits}` | `baseline..HEAD` log lines |
| `{prev_screen}` | last ~60 non-empty lines of the previous step session's screen (`procs::screen_lines`), capped ≈4 KB |
| `{verify_output}` | phase 2 tail of the verify command |

Baselines: at each step spawn, record `git::head_sha(worktree)`; the next
step's packet diffs against it. Step 1's packet is all-empty/“(clean)”.

If `step.prompt` is omitted, built-in skeletons keyed by `role`
(`implement`, `review`, `test-fix`, `plan`) provide the text; roles are
otherwise just labels. An LLM-written `{prev_summary}` via `summarize.rs`
(deterministic packet first) is a phase-3 nicety.

## 7. Engine architecture (terp-core)

### 7.1 New module `crates/terp-core/src/workflows.rs`

Following the `Attention` precedent (struct owning deps + `start()` thread):

```rust
pub struct Workflows { inner: Mutex<Inner>, procs, db, sink, attention }
impl Workflows {
    pub fn new(...) -> Arc<Self>
    pub fn start(self: &Arc<Self>)          // watcher thread, 1.5 s tick like attention
    pub fn list(&self, cfg) -> Vec<WorkflowSummary>        // + per-def validation error
    pub fn start_run(&self, req: StartRequest) -> Result<WorkflowRun, String>
    pub fn get(&self, run_id) / pub fn list_runs(&self, project: Option<&str>)
    pub fn advance(&self, run_id) / pub fn skip_step(&self, run_id) / pub fn cancel(&self, run_id, kill: bool)
}
```

Started in `src-tauri` setup next to `attention.start()`; also constructed
in `Core` so the IPC server (which the CLI talks to) shares the same
instance. CLI-started runs therefore launch the app first via the existing
`connect_or_launch` / `--no-launch` behaviour.

The per-tick transition logic is a **pure function** (mirroring
`attention::decide`) so it's table-testable without PTYs:

```rust
pub fn decide_step(input: StepInput) -> StepAction
// StepInput: advance policy, hook_done, exited, flagged_needs_you, busy_screen,
//            silent_ms, idle_ms threshold, verify: Option<VerifyState>, elapsed vs timeout
// StepAction: KeepWaiting | MarkReady | Advance | PauseGate(reason) | PauseTimeout
```

Side effects (spawn next step, run verify, persist, `sink.emit("workflow://changed", …)`)
happen in the engine around `decide_step`, never inside it.

Spawning a step needs one addition in `sessions.rs`:
`run_agent_prompt_with(core, cwd, prompt, agent, mode, extra_args, goal)`
refactoring `run_agent_prompt` to call it — keeping folder-args and
mode-flag rules in exactly one place (`build_prompt_args`).

### 7.2 Persistence (`db.rs`)

New tables, created with the existing `IF NOT EXISTS` batch in `Db::open_at`
(no migration machinery exists today; ALTER-TABLE precedent applies if
columns are ever added):

```sql
CREATE TABLE IF NOT EXISTS workflow_runs (
    id TEXT PRIMARY KEY,            -- uuid; CLI accepts short prefixes
    workflow TEXT NOT NULL,         -- def name
    kind TEXT NOT NULL,             -- sequence | race
    state TEXT NOT NULL,            -- running|paused-gate|completed|failed|cancelled
    project_path TEXT NOT NULL, root_key TEXT, branch TEXT NOT NULL,
    worktree_path TEXT NOT NULL, goal TEXT NOT NULL, ticket TEXT,
    config_snapshot TEXT NOT NULL,  -- resolved WorkflowDef, JSON
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_steps (
    run_id TEXT NOT NULL, idx INTEGER NOT NULL,
    role TEXT, agent TEXT NOT NULL, lane TEXT,        -- lane = agent for races
    session_id INTEGER, conversation_id TEXT, baseline_head TEXT,
    state TEXT NOT NULL,            -- pending|running|ready|paused|done|skipped|failed
    detail TEXT,                    -- verify tail / pause reason / error
    started_at INTEGER, ended_at INTEGER,
    PRIMARY KEY (run_id, idx)
);
```

### 7.3 Git helpers

- Move `baseline`/`delta_since` from `src-tauri/src/git_delta.rs` into
  `crates/terp-core/src/git/delta.rs`; the stats sampler imports from core.
- Add `git::diffstat_since(path, baseline_sha) -> Result<String>` (and
  commits list) reusing `diff.rs` numstat parsing — `repo_diff`'s `base`
  is merge-base-resolved, so it isn't the right tool for an arbitrary
  baseline SHA.
- Generalize `begin_work`'s create-or-reuse block into
  `worktrees::ensure(repo, branch) -> Result<(PathBuf, bool reused)>`;
  race lane branches are `<base>-<agent>` with `-2`, `-3`… suffixes when
  taken (never silently reuse a race lane branch).

## 8. App / CLI surface

IPC (additive methods on protocol v1 — no version bump; older clients
simply don't call them):

| Method | Params | Returns |
| --- | --- | --- |
| `workflows.list` | `{root_key?}` | defs + validation errors |
| `workflows.start` | `{workflow, project_path, goal?, ticket?, root_key?}` | run snapshot (validated via `allowed_dir`/`allowed_agent`) |
| `workflows.list_runs` | `{project_path?}` | runs + steps |
| `workflows.get` | `{run_id}` | one run |
| `workflows.advance` / `workflows.skip_step` | `{run_id}` | updated run |
| `workflows.cancel` | `{run_id, kill?}` | updated run |
| `workflows.wait` (streaming, like `sessions.wait`) | `{run_id, timeout_secs?}` | `step` events, final `done{state}` / `timeout` |

Tauri commands are thin wrappers (`src-tauri/src/commands/workflows.rs`,
registered beside `begin_work_plan`/`plan_work`): `start_workflow`,
`list_workflows`, `list_workflow_runs`, `get_workflow_run`,
`advance_workflow`, `skip_workflow_step`, `cancel_workflow`.

CLI (`crates/terp-core/src/cli/`, new `workflow.rs`):

```
terp workflow list [--json]
terp workflow run <name> --goal TEXT | --ticket NER-123 [--no-launch] [--json]
terp workflow status [run-prefix]
terp workflow wait <run-prefix> [--timeout SECS]   # exit 0 done · 10 paused/needs-you · 124 timeout · 1 failed/cancelled
terp workflow cancel <run-prefix> [--kill]
```

## 9. Frontend surface

- `src/lib/tauri.ts`: `WorkflowDef`, `WorkflowStepDef`, `WorkflowRun`,
  `WorkflowStepRun`, `WorkflowKind` types + api fns above.
- `src/lib/workflows.ts` (pure helpers, vitest-covered like
  `quickActions.ts`): step-state labels/dots, template-var list, run
  progress text ("Step 2/3 · review · codex").
- `src/views/Plan.tsx`: third mode segment **Workflow** reusing the
  ticket lookup and prompt textarea/path-completion; renders
  `WorkflowRuns` for the selected project.
- `src/views/WorkflowRuns.tsx` (new): run cards, step timeline, actions
  (Continue/Skip/Cancel, disabled states by state), race compare lanes.
  Data via react-query `["workflow-runs", project]` with
  `refetchInterval: 2000` while any run is active, invalidated on
  `workflow://changed` (listener pattern from `useAgentAttention`).
- `src/views/Diff.tsx`: extract `DiffInner({cwd, base?})`; existing
  `Diff` keeps current behaviour for the selected project; race compare
  mounts `DiffInner` per lane worktree.
- `src/palette/buildEntries.tsx` (phase 2): per-workflow run actions.
- Server state stays in react-query; zustand only if a "selected run"
  selection is needed for cross-view jumps (avoid in v1).

## 10. Safety

- Steps validate against the configured agent list; prompts are passed as
  argv (never through a shell) via `build_prompt_args`, including its
  `--` guard for leading-dash prompts. Verify commands are the single
  documented exception (user's own config).
- Auto-advance never fires while a step session is flagged needs-you, and
  in v1 never on the idle heuristic (§5.2).
- Cancel/serialization never deletes worktrees or branches; Discard-lane
  is an explicit confirm reusing existing removal commands.
- Workflow sessions are recorded in history like any other spawn; the
  stats sampler will count them as ordinary sessions (acceptable; per-run
  attribution is phase 3).

## 11. Phasing

**Phase 1 — sequence, gate-only (MVP).** Config defs + validation;
engine thread + persistence; pure `decide_step`; fresh session per step;
handoff vars `{goal}{ticket}{branch}{worktree}{context}{prev_diffstat}{prev_commits}{prev_screen}`;
Plan UI (picker, start, run card, Continue/Skip/Cancel); IPC + CLI
(`list/run/status/wait/cancel`); restart-interrupted handling.
Exit criteria: `claude implement → codex review → claude apply` runs
end-to-end from both UI and CLI on a scratch repo; `make check` green.

**Phase 2 — races + verify + auto-idle.** Race kind, lane branches,
compare view with Keep/Discard; `verify` commands + `{verify_output}`;
idle-heuristic auto-advance; palette entries; `session = "continue"` as
opt-in per step.

**Phase 3 — orchestration depth.** Fan-out review (N reviewers → one
synthesizer step with `{prev_screens}`), race winner cherry-pick onto
base, bounded retry on verify failure (`on_fail = "retry-once"` +
fix prompt), `{prev_summary}` via `summarize.rs`, Settings GUI editor,
per-run stats attribution in Wrapped.

## 12. Testing

- **Rust unit:** config TOML round-trip + defaults; template rendering
  (vars, unknown-var error); branch naming/dedupe; `decide_step` table
  tests in the `attention.rs` style (needs-you blocks advance; hook-done
  advances auto; gate pauses; timeout pauses; exited = ready);
  persistence round-trip on a temp DB (`Db::open_at` pattern); IPC
  dispatch tests beside the existing `methods.rs` tests; `worktrees::ensure`
  real-repo test like the existing one.
- **Frontend unit:** `workflows.ts` helpers (labels, progress, var list);
  run-card component test for action enable/disable per state
  (pattern: `Sessions.test.tsx`).
- **Manual QA checklist:** full sequence from UI and CLI; answer a
  mid-step agent question (run must not advance); cancel mid-step
  (session survives); restart app mid-run (Interrupted actions work);
  invalid workflow in config (listed with error, others still run);
  race lane with pre-existing branch name.

## 13. File inventory

Backend: `config.rs` (defs), `workflows.rs` (new engine),
`db.rs` (tables), `sessions.rs` (`run_agent_prompt_with`, `pub(crate)`
allow-lists), `git/delta.rs` (moved from `src-tauri`), `git/mod.rs`,
`worktrees.rs` (`ensure`), `ipc/methods.rs`, `cli/workflow.rs` (new),
`cli/mod.rs`, `lib.rs` (Core field + module), `src-tauri/src/lib.rs`
(start engine, register commands), `src-tauri/src/commands/workflows.rs`
(new), `src-tauri/src/stats_sampler.rs` (import delta from core).

Frontend: `src/lib/tauri.ts`, `src/lib/workflows.ts` (+test),
`src/views/Plan.tsx`, `src/views/WorkflowRuns.tsx` (new), `src/views/Diff.tsx`
(`DiffInner`), palette (phase 2). Docs: `website/docs/workflows.mdx`.

## 14. Open decisions (defaults chosen above — object if you disagree)

1. **`advance` defaults to gate; auto-idle waits for phase 2.** The idle
   heuristic alone can't distinguish "finished" from "waiting for your
   answer" — both look like silence. Gate keeps the human in the loop
   where review actually pays.
2. **Fresh session per step in v1** (§5.3) — conversation continuity via
   handoff packet, not shared PTY.
3. **Workflows are global in config** with an optional `roots` filter —
   per-repo `.terp.toml` workflows belong with the separate per-repo
   config idea, not v1 here.
4. **Cancel leaves the session alive** (§5.6).
5. **Race winner handling is manual in v1** — Keep just marks/suggests;
   cherry-pick is phase 3.

## 15. Rough effort

Phase 1: ~3–4 focused days (backend engine + persistence ~half, UI/CLI
the rest). Phase 2: ~2–3 days. Phase 3: 1–2 weeks, à la carte.
