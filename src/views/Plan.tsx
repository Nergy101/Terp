//! Plan tab — start planning work on the selected project.
//! Two ways in:
//!  1. Ticket number (Azure DevOps / Linear / GitHub) → creates/reuses a
//!     worktree + gathers context, then optionally starts the planning agent.
//!  2. Free-text prompt → spawns the root's configured agent CLI in planning
//!     mode and opens Sessions.
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles, Ticket, Play, Loader2, GitBranch, Workflow } from "@/shell/icons";
import { api, type BeginWorkResult, type TicketResult } from "@/lib/tauri";
import { firstLiveSessionId, workflowSummary } from "@/lib/workflows";
import { WorkflowRuns } from "@/views/WorkflowRuns";
import { PathSuggestions } from "@/shell/PathSuggestions";
import { usePathCompletion } from "@/shell/usePathCompletion";
import { useTerp } from "@/store";
import { matchesShortcut, SHORTCUT_DEFINITIONS } from "@/lib/shortcuts";
import { shortcutLabelFor } from "@/lib/shortcut";
import { AgentLogo } from "@/shell/AgentLogo";
import { EmptyState } from "@/shell/EmptyState";

type Mode = "ticket" | "prompt" | "workflow";

const PLAN_SEND_DEFINITION = SHORTCUT_DEFINITIONS.find((definition) => definition.id === "plan-send")!;

export function Plan() {
  const {
    selectedProject,
    selectedRoot,
    setFocusTab,
    planSessions,
    setPlanSession,
    setFocusSessionId,
    shortcutBindings,
    pendingWorkflow,
    setPendingWorkflow,
    pushToast,
  } = useTerp();
  const planSession = selectedProject
    ? (Object.values(planSessions)
        .filter((ps) => ps.cwd === selectedProject.path || ps.cwd.startsWith(`${selectedProject.path}/`))
        .sort((a, b) => b.startedAt - a.startedAt)[0] ?? null)
    : null;
  const qc = useQueryClient();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: workflows } = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.listWorkflows(),
  });
  const [wfName, setWfName] = useState("");
  const [wfSource, setWfSource] = useState<"goal" | "ticket">("goal");

  // Palette → "Run workflow: …" lands here with the workflow preselected.
  useEffect(() => {
    if (pendingWorkflow) {
      setMode("workflow");
      setWfName(pendingWorkflow);
      setPendingWorkflow(null);
    }
  }, [pendingWorkflow, setPendingWorkflow]);
  const [mode, setMode] = useState<Mode>("ticket");
  const [ticket, setTicket] = useState("");
  const [prompt, setPrompt] = useState("");
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const promptCompletion = usePathCompletion({
    value: prompt,
    setValue: setPrompt,
    base: selectedProject?.path,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticketResult, setTicketResult] = useState<BeginWorkResult | null>(null);
  const [ticketInfo, setTicketInfo] = useState<TicketResult | null>(null);
  const [ticketLookup, setTicketLookup] = useState<"idle" | "loading" | "error">("idle");
  const [ticketLookupErr, setTicketLookupErr] = useState<string | null>(null);

  // Reset state when switching projects.
  useEffect(() => {
    setTicket("");
    setPrompt("");
    setError(null);
    setTicketResult(null);
    setTicketInfo(null);
    setTicketLookup("idle");
    setTicketLookupErr(null);
  }, [selectedProject?.path]);

  /** Live ticket details from the project's tracker (GitHub / ADO / Linear). */
  const lookupTicket = async () => {
    const number = ticket.trim();
    if (!number || ticketLookup === "loading") return;
    setTicketLookup("loading");
    setTicketLookupErr(null);
    setTicketInfo(null);
    try {
      const info = await api.fetchTicket(selectedProject?.path ?? ".", number, rootEntry?.[0]);
      setTicketInfo(info);
      setTicketLookup("idle");
    } catch (e) {
      setTicketLookupErr(String(e));
      setTicketLookup("error");
    }
  };

  if (!selectedProject) {
    return (
      <div className="p-4">
        <EmptyState>
          {selectedRoot
            ? "This is a folder root — pick a project in the sidebar to start planning, or open Sessions for agents running in this folder."
            : `Select a project to start planning. Press ${shortcutLabelFor("palette", shortcutBindings)} to jump to one.`}
        </EmptyState>
      </div>
    );
  }

  // `selectedProject.root` is the absolute path (e.g. /Users/chris/repos);
  // config keys are `~/repos` — match on the key's path suffix.
  const rootEntry = Object.entries(cfg?.roots ?? {}).find(([k]) =>
    selectedProject.root.endsWith(k.replace(/^~\//, "")),
  );

  const agent = rootEntry?.[1].agent ?? "claude";
  const tracker = rootEntry?.[1].tracker ?? null;
  const rootLabel = rootEntry?.[0] ?? "—";

  const startPlanning = async (text: string, ticketNumber?: string, cwdOverride?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.planWork(cwdOverride ?? selectedProject.path, text, ticketNumber, rootEntry?.[0]);
      setPlanSession({
        sessionId: res.session_id,
        agent: res.agent,
        cwd: res.cwd,
        prompt: res.prompt,
        title: ticketNumber ? `${ticketNumber} — ${text.slice(0, 60)}` : text.slice(0, 80),
        startedAt: Date.now(),
      });
      setFocusSessionId(res.session_id);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      setFocusTab("sessions");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onTicketSubmit = async () => {
    const number = ticket.trim();
    if (!number) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.beginWorkPlan(selectedProject.path, number);
      setTicketResult(res);
      // Gather done — hand the ticket + context bundle to the planning agent,
      // running in the ticket's branch worktree.
      const b = res.context_bundle;
      const lines: string[] = [];
      lines.push(
        res.ticket_title ? `Work on ticket ${number}: ${res.ticket_title}` : `Work on ticket ${number}`,
      );
      lines.push(`Branch: ${res.branch} (worktree at ${res.worktree_path})`);
      if (b.ticket) lines.push(`\nTicket description:\n${b.ticket}`);
      if (b.comments.length) {
        lines.push(`\nTicket comments:\n${b.comments.map((c) => `- ${c}`).join("\n")}`);
      }
      if (b.linked_prs.length) {
        lines.push(`\nLinked PRs:\n${b.linked_prs.map((c) => `- ${c}`).join("\n")}`);
      }
      if (b.board_card) lines.push(`\nBoard card:\n${b.board_card}`);
      if (b.docs.length) lines.push(`\nProject docs to read: ${b.docs.join(", ")}`);
      if (b.git_log.length) {
        lines.push(
          `\nRecent commits:\n${b.git_log
            .slice(0, 10)
            .map((c) => `- ${c}`)
            .join("\n")}`,
        );
      }
      if (b.status) lines.push(`\nWorking tree status:\n\`\`\`\n${b.status}\n\`\`\``);
      lines.push("\nPlan the implementation concretely.");
      await startPlanning(lines.join("\n"), number, res.worktree_path);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onPromptSubmit = async () => {
    const text = prompt.trim();
    if (!text) return;
    await startPlanning(text);
  };

  const onWorkflowSubmit = async () => {
    const name = wfName.trim();
    if (!name || busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = await api.startWorkflow({
        workflow: name,
        project_path: selectedProject.path,
        goal: wfSource === "goal" ? prompt.trim() || null : null,
        ticket: wfSource === "ticket" ? ticket.trim() || null : null,
        root_key: rootEntry?.[0],
      });
      const sid = firstLiveSessionId(run);
      if (sid != null) setFocusSessionId(sid);
      qc.invalidateQueries({ queryKey: ["workflow-runs", selectedProject.path] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      pushToast(`Workflow ${name} started`, "ok");
      setFocusTab("sessions");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const selectedWorkflow = workflows?.find((w) => w.name === wfName) ?? workflows?.[0] ?? null;

  return (
    <div className="max-w-[820px] space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="text-faint uppercase tracking-[0.07em] text-[12px] font-semibold">
          Plan • {selectedProject.name}
        </span>
        <span className="chip">
          <GitBranch size={11} className="text-accent" />
          {rootLabel}
        </span>
        <span className="chip inline-flex items-center gap-1.5" title={agent}>
          <AgentLogo agent={agent} size={13} />
        </span>
        <span className="chip">
          tracker <span className="mono text-text2">{tracker ?? "none"}</span>
        </span>
        <span className="text-dim">change these per folder in Home → Folders</span>
      </div>

      {/* Mode switch */}
      <div className="inline-flex border border-border rounded-sm overflow-hidden">
        <button
          className={`px-3 py-1.5 text-[14px] transition-colors ${
            mode === "ticket" ? "bg-accent-soft text-accent" : "text-muted hover:text-text"
          }`}
          onClick={() => setMode("ticket")}
        >
          <Ticket size={12} className="inline mr-1.5 -mt-0.5" />
          Ticket number
        </button>
        <button
          className={`px-3 py-1.5 text-[14px] transition-colors border-l border-border ${
            mode === "prompt" ? "bg-accent-soft text-accent" : "text-muted hover:text-text"
          }`}
          onClick={() => setMode("prompt")}
        >
          <Sparkles size={12} className="inline mr-1.5 -mt-0.5" />
          Free prompt
        </button>
        <button
          className={`px-3 py-1.5 text-[14px] transition-colors border-l border-border ${
            mode === "workflow" ? "bg-accent-soft text-accent" : "text-muted hover:text-text"
          }`}
          onClick={() => setMode("workflow")}
          title="Run a configured multi-agent workflow (sequence or race)"
        >
          <Workflow size={12} className="inline mr-1.5 -mt-0.5" />
          Workflow
        </button>
      </div>

      {mode === "ticket" ? (
        <div className="card p-3.5 space-y-2.5">
          <label className="block text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
            Ticket number ({tracker ?? "no tracker configured"})
          </label>
          <div className="flex gap-2">
            <input
              autoFocus
              value={ticket}
              onChange={(e) => {
                setTicket(e.target.value);
                setError(null);
                setTicketInfo(null);
                setTicketLookup("idle");
                setTicketLookupErr(null);
              }}
              onBlur={() => {
                if (ticket.trim() && !ticketInfo) lookupTicket();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) onTicketSubmit();
              }}
              placeholder={tracker === "azure-devops" ? "162352" : "NER-123 or 162352"}
              className="flex-1 bg-input border border-border rounded-sm px-2.5 py-1.5 mono text-[14.5px] text-text outline-none focus:border-accent/50"
            />
            <button
              className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
              disabled={busy || !ticket.trim()}
              onClick={onTicketSubmit}
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              Begin work
            </button>
          </div>
          <p className="text-[12.5px] text-dim">
            Creates/reuses a branch + worktree for the ticket, gathers repo context, then starts a planning
            session with <AgentLogo agent={agent} size={13} className="align-middle" />.
          </p>
          {/* Live ticket preview from the tracker (gh / az boards / Linear GraphQL) */}
          {ticketLookup === "loading" && (
            <div className="flex items-center gap-1.5 text-[12.5px] text-dim">
              <Loader2 size={11} className="animate-spin" /> Fetching ticket from {tracker ?? "tracker"}…
            </div>
          )}
          {ticketLookup === "error" && ticketLookupErr && (
            <div className="text-[12.5px] text-warn flex items-start gap-1.5">
              <span className="shrink-0">Ticket lookup:</span>
              <span className="break-words min-w-0">{ticketLookupErr}</span>
              <button className="btn-ghost !py-0 !px-1 text-[12px] shrink-0" onClick={lookupTicket}>
                retry
              </button>
            </div>
          )}
          {ticketInfo && (
            <div className="rounded-sm border border-border bg-panel2/40 p-2 text-[13px] space-y-1">
              <div className="flex items-center gap-1.5">
                <Ticket size={12} className="text-accent shrink-0" />
                <span className="text-text font-medium truncate">{ticketInfo.title}</span>
                <span className="chip !py-0 !px-1.5 text-[11px] ml-auto shrink-0">{ticketInfo.state}</span>
              </div>
              <div className="flex items-center gap-2 text-[12px] text-faint">
                <span className="mono">
                  {ticketInfo.tracker} · {ticketInfo.id}
                </span>
                {ticketInfo.url && (
                  <a
                    href={ticketInfo.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent hover:underline ml-auto"
                  >
                    open ↗
                  </a>
                )}
              </div>
              {ticketInfo.body && (
                <div className="text-[12.5px] text-muted max-h-[110px] overflow-y-auto whitespace-pre-wrap leading-relaxed">
                  {ticketInfo.body.slice(0, 800)}
                  {ticketInfo.body.length > 800 ? "…" : ""}
                </div>
              )}
              {ticketInfo.comments.length > 0 && (
                <div className="text-[12px] text-faint">
                  {ticketInfo.comments.length} comment{ticketInfo.comments.length > 1 ? "s" : ""}
                </div>
              )}
            </div>
          )}
          {ticketResult && (
            <div className="mt-2 border-t border-border pt-2.5 text-[13px] space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-faint">branch</span>
                <span className="mono text-accent">{ticketResult.branch}</span>
                {ticketResult.reused && <span className="chip !py-0">reused</span>}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-faint">worktree</span>
                <span className="mono text-muted truncate">{ticketResult.worktree_path}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-faint">session</span>
                <span className="text-muted">planning in the worktree</span>
                <button
                  className="btn-ghost !py-0 !px-1.5 text-[12.5px] ml-auto"
                  onClick={() => setFocusTab("sessions")}
                >
                  Open sessions
                </button>
              </div>
              {ticketResult.ticket_title && (
                <div className="flex items-start gap-2">
                  <span className="text-faint shrink-0">ticket</span>
                  <span className="text-text2">{ticketResult.ticket_title}</span>
                </div>
              )}
            </div>
          )}
        </div>
      ) : mode === "prompt" ? (
        <div className="card p-3.5 space-y-2.5">
          <label className="block text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
            What do you want to plan?
          </label>
          <div className="relative">
            <textarea
              ref={promptRef}
              autoFocus
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                promptCompletion.onKeyDown(e);
                if (
                  matchesShortcut(
                    e,
                    shortcutBindings[PLAN_SEND_DEFINITION.id] ?? PLAN_SEND_DEFINITION.defaultBinding,
                  ) &&
                  !busy
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  onPromptSubmit();
                }
              }}
              rows={5}
              placeholder="e.g. Add a dark-mode toggle to the settings page and persist the choice…"
              className="w-full bg-input border border-border rounded-sm px-2.5 py-2 text-[14.5px] text-text outline-none focus:border-accent/50 resize-y leading-relaxed"
            />
            <PathSuggestions
              suggestions={promptCompletion.suggestions}
              onPick={(item) => promptCompletion.pick(promptRef.current, item)}
            />
          </div>
          <div className="flex items-center justify-between">
            <p className="text-[12.5px] text-dim">
              Starts <AgentLogo agent={agent} size={13} className="align-middle" /> in planning mode
              (read-only suggestions, no edits).{" "}
              <span className="mono">{shortcutLabelFor("plan-send", shortcutBindings)}</span> to send ·{" "}
              <span className="mono">Tab</span> completes paths.
            </p>
            <button
              className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
              disabled={busy || !prompt.trim()}
              onClick={onPromptSubmit}
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              Start planning
            </button>
          </div>
        </div>
      ) : (
        <div className="card p-3.5 space-y-2.5">
          <label className="block text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
            Workflow
          </label>
          <select
            value={selectedWorkflow?.name ?? ""}
            onChange={(e) => setWfName(e.target.value)}
            className="bg-panel2 border border-border rounded-sm text-[13px] text-text px-1.5 py-1 outline-none hover:border-border-strong w-full"
          >
            {(workflows ?? []).map((w) => (
              <option key={w.name} value={w.name}>
                {w.name} ({w.kind})
              </option>
            ))}
          </select>
          {selectedWorkflow?.description && (
            <p className="text-[12.5px] text-dim">{selectedWorkflow.description}</p>
          )}
          {selectedWorkflow && (
            <p className="text-[12.5px] text-faint">
              {selectedWorkflow.kind === "race"
                ? `Race: ${selectedWorkflow.agents.join(" vs ")} — same prompt, twin worktrees, compare the diffs below`
                : selectedWorkflow.steps
                    .map((s) => `${s.role || "step"}${s.agent ? ` · ${s.agent}` : ""}`)
                    .join("  →  ")}
              {"  ·  advance: "}
              {selectedWorkflow.advance}
            </p>
          )}
          {selectedWorkflow?.error && (
            <p className="text-[12.5px] text-warn">Invalid workflow: {selectedWorkflow.error}</p>
          )}
          {(!workflows || workflows.length === 0) && (
            <p className="text-[12.5px] text-dim">
              No workflows defined yet — add <span className="mono">[[workflows]]</span> to{" "}
              <span className="mono">~/.terp/config.toml</span> or use Settings → Workflows.
            </p>
          )}
          <div className="inline-flex border border-border rounded-sm overflow-hidden">
            <button
              className={`px-2.5 py-1 text-[12.5px] transition-colors ${
                wfSource === "goal" ? "bg-accent-soft text-accent" : "text-muted hover:text-text"
              }`}
              onClick={() => setWfSource("goal")}
            >
              Goal text
            </button>
            <button
              className={`px-2.5 py-1 text-[12.5px] transition-colors border-l border-border ${
                wfSource === "ticket" ? "bg-accent-soft text-accent" : "text-muted hover:text-text"
              }`}
              onClick={() => setWfSource("ticket")}
            >
              Ticket number
            </button>
          </div>
          {wfSource === "goal" ? (
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder="e.g. Fix the login redirect loop"
              className="w-full bg-input border border-border rounded-sm px-2.5 py-2 text-[14px] text-text outline-none focus:border-accent/50 resize-y leading-relaxed"
            />
          ) : (
            <input
              value={ticket}
              onChange={(e) => setTicket(e.target.value)}
              placeholder={tracker === "azure-devops" ? "162352" : "NER-123 or 162352"}
              className="w-full bg-input border border-border rounded-sm px-2.5 py-1.5 mono text-[14px] text-text outline-none focus:border-accent/50"
            />
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12.5px] text-dim">
              Steps run in one worktree (races: one per lane). Gate steps pause for your Continue; agent
              questions are answered in the step's own session.
            </p>
            <button
              className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
              disabled={
                busy ||
                !selectedWorkflow ||
                !!selectedWorkflow.error ||
                (wfSource === "goal" ? !prompt.trim() : !ticket.trim())
              }
              onClick={onWorkflowSubmit}
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              Start workflow
            </button>
          </div>
          {selectedWorkflow && (
            <p className="text-[11.5px] text-faint">
              {workflowSummary({
                name: selectedWorkflow.name,
                kind: selectedWorkflow.kind as "race",
                agents: selectedWorkflow.agents,
                steps: selectedWorkflow.steps.map((s) => ({ role: s.role, agent: s.agent })),
              })}
            </p>
          )}
        </div>
      )}

      <WorkflowRuns projectPath={selectedProject.path} showEmpty={mode === "workflow"} />

      {error && <div className="text-danger text-[13.5px]">{error}</div>}

      {planSession && (
        <div className="card p-3 text-[13.5px] text-muted flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-ok" />
          Planning session running with <span className="mono text-text2">{planSession.agent}</span>
          <button className="ml-auto btn-ghost !py-1 !px-2.5" onClick={() => setFocusTab("sessions")}>
            Open sessions
          </button>
        </div>
      )}
    </div>
  );
}
