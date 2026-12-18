//! Workflow runs for the selected project: step timeline, gate steering
//! (Continue / Skip / Resume / Cancel) and, for races, per-lane diff compare
//! with Keep / Cherry-pick / Discard. Data comes from terp-core via Tauri
//! commands; `workflow://changed` events + polling keep it fresh.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { Check, GitBranch, RotateCcw, Workflow, X } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { DiffInner } from "@/views/Diff";
import { api, type WorkflowRun, type WorkflowStepRun } from "@/lib/tauri";
import { isRunActive, runProgress, stateMeta, stepGroups } from "@/lib/workflows";
import { useTerp } from "@/store";

const btn =
  "inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors disabled:opacity-50 disabled:pointer-events-none";
const btnDanger =
  "inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-danger hover:border-danger/40 transition-colors disabled:opacity-50 disabled:pointer-events-none";

/** Two-click confirm button (first click arms it for a few seconds). */
function ConfirmButton({
  label,
  confirmLabel,
  danger,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={danger ? btnDanger : btn}
      onClick={async () => {
        if (armed) {
          setArmed(false);
          await onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      <X size={11} />
      {armed ? confirmLabel : label}
    </button>
  );
}

function StepLine({ step }: { step: WorkflowStepRun }) {
  const setFocusSessionId = useTerp((s) => s.setFocusSessionId);
  const setFocusTab = useTerp((s) => s.setFocusTab);
  const meta = stateMeta(step.state);
  const label = step.lane ?? step.role ?? "step";
  return (
    <div className="flex items-start gap-2 py-1">
      <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${meta.dot}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[13px] flex-wrap">
          <AgentLogo agent={step.agent} size={13} />
          <span className="text-text2">{label}</span>
          <span className="text-faint">· {meta.label}</span>
          {step.verify_ok === true && (
            <span className="chip !py-0 !px-1.5 text-[11px] text-ok" title={step.verify_output ?? ""}>
              <Check size={10} /> verify
            </span>
          )}
          {step.verify_ok === false && (
            <span className="chip !py-0 !px-1.5 text-[11px] text-danger" title={step.verify_output ?? ""}>
              <X size={10} /> verify failed
            </span>
          )}
          {step.session_id != null && (
            <button
              className="btn-ghost !py-0 !px-1 text-[12px] ml-auto shrink-0"
              onClick={() => {
                setFocusSessionId(step.session_id);
                setFocusTab("sessions");
              }}
            >
              Open session
            </button>
          )}
        </div>
        {step.detail && step.detail !== "waiting for you" && (
          <div className="text-[12px] text-warn break-words">{step.detail}</div>
        )}
        {step.detail === "waiting for you" && (
          <div className="text-[12px] text-warn">waiting for you — answer in its session, then Continue</div>
        )}
        {step.summary && (
          <div className="text-[12px] text-faint break-words line-clamp-2" title={step.summary}>
            {step.summary}
          </div>
        )}
      </div>
    </div>
  );
}

function RunCard({ run }: { run: WorkflowRun }) {
  const qc = useQueryClient();
  const pushToast = useTerp((s) => s.pushToast);
  const setFocusSessionId = useTerp((s) => s.setFocusSessionId);
  const setFocusTab = useTerp((s) => s.setFocusTab);
  const meta = stateMeta(run.state);
  const active = isRunActive(run.state);
  const pausedStep = run.steps.find((s) => s.state === "paused");
  const canResume = run.state === "paused-gate" && !!pausedStep?.conversation_id;

  const act = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      pushToast(label, "ok");
      qc.invalidateQueries({ queryKey: ["workflow-runs", run.project_path] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (e) {
      pushToast(`${label} failed: ${e}`, "error");
    }
  };

  return (
    <div className="card p-3.5 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Workflow size={14} className="text-accent shrink-0" />
        <span className="font-medium text-[14px]">{run.workflow}</span>
        <span className="chip !py-0 !px-1.5 text-[11px]">{run.kind}</span>
        {run.ticket && <span className="chip !py-0 !px-1.5 text-[11px] mono">{run.ticket}</span>}
        <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
        <span className="text-[12.5px] text-muted">{runProgress(run)}</span>
        <span className="text-[12px] text-faint ml-auto truncate max-w-[320px]" title={run.goal}>
          {run.goal}
        </span>
      </div>
      <div className="flex items-center gap-1.5 text-[12px] text-faint flex-wrap">
        <GitBranch size={11} className="text-accent" />
        <span className="mono text-accent">{run.branch}</span>
        <span className="mono truncate">{run.worktree_path}</span>
      </div>

      <div className="divide-y divide-border/50">
        {stepGroups(run).map((group, gi) => (
          <div key={gi}>
            {group.map((s) => (
              <StepLine key={s.idx} step={s} />
            ))}
          </div>
        ))}
      </div>

      {active && (
        <div className="flex items-center gap-1.5 flex-wrap pt-1">
          <button
            className={btn}
            title="Finish this step and start the next one (the step session stays alive)"
            onClick={() => void act("Continuing workflow", () => api.advanceWorkflow(run.id))}
          >
            <Check size={11} /> Continue
          </button>
          <button
            className={btn}
            title="Skip the current step without running it to completion"
            onClick={() => void act("Skipped step", () => api.skipWorkflowStep(run.id))}
          >
            Skip step
          </button>
          {canResume && (
            <button
              className={btn}
              title="Start a new session resuming the paused step's conversation"
              onClick={() => void act("Resumed step session", () => api.resumeWorkflowStep(run.id))}
            >
              <RotateCcw size={11} /> Resume session
            </button>
          )}
          <ConfirmButton
            label="Cancel run"
            confirmLabel="Confirm cancel (session keeps running)"
            danger
            onConfirm={() => act("Cancelled workflow", () => api.cancelWorkflow(run.id, false))}
          />
          <span className="text-[11.5px] text-faint ml-auto">cancel leaves the agent session running</span>
        </div>
      )}

      {run.kind === "race" && (
        <div className="space-y-3 pt-2">
          <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
            Lanes — compare the diffs
            {run.base_branch ? ` (base ${run.base_branch})` : ""}
          </div>
          <div className="grid grid-cols-1 min-[900px]:grid-cols-2 gap-3">
            {run.steps.map((s) => (
              <div key={s.idx} className="border border-border rounded-sm overflow-hidden">
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-border flex-wrap">
                  <AgentLogo agent={s.agent} size={14} />
                  <span className="text-[13px] font-medium">{s.lane ?? s.agent}</span>
                  {run.winner_lane === s.lane && (
                    <span className="chip !py-0 !px-1.5 text-[11px] text-ok">
                      <Check size={10} /> winner
                    </span>
                  )}
                  {s.session_id != null && (
                    <button
                      className="btn-ghost !py-0 !px-1 text-[12px] ml-auto"
                      onClick={() => {
                        setFocusSessionId(s.session_id);
                        setFocusTab("sessions");
                      }}
                    >
                      Open session
                    </button>
                  )}
                </div>
                <div className="h-[340px]">
                  <DiffInner cwd={s.worktree_path} />
                </div>
                {s.state !== "discarded" && (
                  <div className="flex items-center gap-1.5 px-2.5 py-2 border-t border-border flex-wrap">
                    <button
                      className={btn}
                      onClick={() =>
                        void act(`Kept lane ${s.lane}`, () => api.keepWorkflowLane(run.id, s.lane ?? s.agent))
                      }
                    >
                      <Check size={11} /> Keep lane
                    </button>
                    <button
                      className={btn}
                      title="Cherry-pick this lane's commits onto the base branch in the main checkout"
                      onClick={() =>
                        void act(`Cherry-picked ${s.lane}`, () =>
                          api.cherryPickWorkflow(run.id, s.lane ?? s.agent),
                        )
                      }
                    >
                      Cherry-pick onto base
                    </button>
                    <ConfirmButton
                      label="Discard lane"
                      confirmLabel="Discard worktree?"
                      danger
                      onConfirm={() =>
                        act(`Discarded lane ${s.lane}`, () =>
                          api.discardWorkflowLane(run.id, s.lane ?? s.agent),
                        )
                      }
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkflowRuns({
  projectPath,
  showEmpty = false,
}: {
  projectPath: string;
  showEmpty?: boolean;
}) {
  const qc = useQueryClient();
  const { data: runs } = useQuery({
    queryKey: ["workflow-runs", projectPath],
    queryFn: () => api.listWorkflowRuns(projectPath),
    refetchInterval: 2000,
  });

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen("workflow://changed", () => {
      qc.invalidateQueries({ queryKey: ["workflow-runs", projectPath] });
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [qc, projectPath]);

  if (!runs || runs.length === 0) {
    if (!showEmpty) return null;
    return (
      <div className="text-[12.5px] text-faint">
        No workflow runs yet for this project. Define one in Settings → Workflows (or edit
        <span className="mono"> ~/.terp/config.toml</span>) and start it above.
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">Workflow runs</div>
      {runs.map((run) => (
        <RunCard key={run.id} run={run} />
      ))}
    </div>
  );
}
