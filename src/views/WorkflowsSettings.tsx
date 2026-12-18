//! Settings → Workflows: edit the `[[workflows]]` definitions in
//! ~/.terp/config.toml as a form (the raw TOML editor also works).
//! Sequences chain agent steps in one worktree; races run one prompt
//! through several agents in twin worktrees for comparison.
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Workflow, X } from "@/shell/icons";
import { api, type Advance, type WorkflowDef, type WorkflowKind, type WorkflowStepDef } from "@/lib/tauri";
import { TEMPLATE_VARS } from "@/lib/workflows";
import { DEFAULT_AGENTS } from "@/lib/agentCatalog";
import { useTerp } from "@/store";

const inputCls =
  "bg-input border border-border rounded-sm px-2 py-1.5 text-[13px] text-text outline-none focus:border-accent/50";
const tinyBtn =
  "inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12px] text-muted hover:text-accent hover:border-accent/40 transition-colors";

function blankStep(): WorkflowStepDef {
  return { role: "implement", agent: "", prompt: "" };
}

function blankWorkflow(): WorkflowDef {
  return {
    name: "",
    description: "",
    kind: "sequence",
    advance: "gate",
    roots: [],
    steps: [blankStep()],
    agents: [],
    prompt: "",
  };
}

function StepEditor({
  step,
  onChange,
  onRemove,
}: {
  step: WorkflowStepDef;
  onChange: (s: WorkflowStepDef) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<WorkflowStepDef>) => onChange({ ...step, ...patch });
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <div className="border border-border/70 rounded-sm p-2.5 space-y-2 bg-panel2/30">
      <div className="flex items-center gap-2 flex-wrap">
        <input
          className={`${inputCls} w-[130px]`}
          value={step.role}
          placeholder="role"
          title="Role label (also picks the built-in prompt when prompt is empty)"
          onChange={(e) => set({ role: e.target.value })}
        />
        <input
          className={`${inputCls} w-[150px]`}
          value={step.agent ?? ""}
          placeholder="agent (empty = folder agent)"
          list="wf-agents"
          onChange={(e) => set({ agent: e.target.value })}
        />
        <input
          className={`${inputCls} flex-1 min-w-[180px]`}
          value={(step.fan_out_agents ?? []).join(", ")}
          placeholder="fan-out agents, comma-separated (optional)"
          list="wf-agents"
          onChange={(e) =>
            set({
              fan_out_agents: e.target.value
                .split(",")
                .map((a) => a.trim())
                .filter(Boolean),
            })
          }
        />
        <button className="text-faint hover:text-danger p-1" title="Remove step" onClick={onRemove}>
          <X size={12} />
        </button>
      </div>
      <textarea
        className={`${inputCls} w-full resize-y`}
        rows={3}
        value={step.prompt ?? ""}
        placeholder={
          "Prompt template — empty uses the built-in skeleton for the role.\nVars: " +
          TEMPLATE_VARS.map((v) => `{${v}}`).join(" ")
        }
        onChange={(e) => set({ prompt: e.target.value })}
      />
      <div className="flex items-center gap-2 flex-wrap">
        <select
          className={`${inputCls}`}
          value={step.advance ?? ""}
          title="Advance policy for this step"
          onChange={(e) => set({ advance: (e.target.value || null) as Advance | null })}
        >
          <option value="">advance: inherit</option>
          <option value="gate">gate (wait for me)</option>
          <option value="auto">auto</option>
        </select>
        <select
          className={`${inputCls}`}
          value={step.session ?? "fresh"}
          title="Fresh session per step, or write into the previous session"
          onChange={(e) => set({ session: e.target.value })}
        >
          <option value="fresh">fresh session</option>
          <option value="continue">continue previous session</option>
        </select>
        <input
          className={`${inputCls} w-[190px]`}
          value={step.mode ?? ""}
          placeholder="mode override (optional)"
          onChange={(e) => set({ mode: e.target.value })}
        />
        <input
          className={`${inputCls} w-[190px]`}
          value={step.args ?? ""}
          placeholder="extra args, e.g. --model opus"
          onChange={(e) => set({ args: e.target.value })}
        />
        <input
          className={`${inputCls} w-[210px]`}
          value={step.verify ?? ""}
          placeholder="verify command, e.g. cargo test"
          onChange={(e) => set({ verify: e.target.value })}
        />
        <input
          className={`${inputCls} w-[110px]`}
          type="number"
          min={0}
          value={step.timeout_mins ?? ""}
          placeholder="timeout min"
          title="Step timeout in minutes (empty = 60, 0 = none)"
          onChange={(e) => set({ timeout_mins: num(e.target.value) })}
        />
        <input
          className={`${inputCls} w-[110px]`}
          type="number"
          min={1}
          value={step.idle_secs ?? ""}
          placeholder="idle secs"
          title="Seconds of silence that count as 'looks done' (empty = 30)"
          onChange={(e) => set({ idle_secs: num(e.target.value) })}
        />
        <select
          className={`${inputCls}`}
          value={step.on_fail ?? ""}
          title="What to do when verify fails"
          onChange={(e) => set({ on_fail: e.target.value || null })}
        >
          <option value="">on verify fail: pause</option>
          <option value="retry-once">retry once with fix prompt</option>
        </select>
      </div>
      {step.on_fail === "retry-once" && (
        <textarea
          className={`${inputCls} w-full resize-y`}
          rows={2}
          value={step.retry_prompt ?? ""}
          placeholder={"Retry prompt template ({verify_output} available). Empty = built-in fix prompt."}
          onChange={(e) => set({ retry_prompt: e.target.value })}
        />
      )}
    </div>
  );
}

export function WorkflowsSection() {
  const qc = useQueryClient();
  const pushToast = useTerp.getState().pushToast;
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const [defs, setDefs] = useState<WorkflowDef[]>([]);
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    if (cfg && !initialized.current) {
      initialized.current = true;
      setDefs(JSON.parse(JSON.stringify(cfg.workflows ?? [])) as WorkflowDef[]);
    }
  }, [cfg]);

  const update = (i: number, patch: Partial<WorkflowDef>) =>
    setDefs((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const updateStep = (wi: number, si: number, step: WorkflowStepDef) =>
    setDefs((ds) =>
      ds.map((d, j) =>
        j === wi ? { ...d, steps: (d.steps ?? []).map((s, k) => (k === si ? step : s)) } : d,
      ),
    );

  const save = async () => {
    setBusy(true);
    try {
      await api.setWorkflows(defs);
      pushToast("Workflows saved", "ok");
      qc.invalidateQueries({ queryKey: ["config"] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
    } catch (e) {
      pushToast(`Could not save workflows: ${e}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <datalist id="wf-agents">
        {DEFAULT_AGENTS.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      <div className="flex items-center gap-2 mb-2">
        <Workflow size={13} className="text-accent" />
        <span className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">Workflows</span>
        <span className="text-[12px] text-dim">
          multi-agent sequences and races · prompts support {`{`}
          {TEMPLATE_VARS.join("} {")}
          {`}`}
        </span>
      </div>

      <div className="space-y-3">
        {defs.map((def, wi) => (
          <div key={wi} className="border border-border rounded-sm p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <input
                className={`${inputCls} w-[180px] font-medium`}
                value={def.name}
                placeholder="workflow name"
                onChange={(e) => update(wi, { name: e.target.value })}
              />
              <select
                className={inputCls}
                value={def.kind ?? "sequence"}
                onChange={(e) => update(wi, { kind: e.target.value as WorkflowKind })}
              >
                <option value="sequence">sequence</option>
                <option value="race">race</option>
              </select>
              <select
                className={inputCls}
                value={def.advance ?? "gate"}
                title="Gate = you press Continue between steps; Auto = advance on a strong done signal"
                onChange={(e) => update(wi, { advance: e.target.value as Advance })}
              >
                <option value="gate">gate</option>
                <option value="auto">auto</option>
              </select>
              <input
                className={`${inputCls} flex-1 min-w-[180px]`}
                value={def.description ?? ""}
                placeholder="description (optional)"
                onChange={(e) => update(wi, { description: e.target.value })}
              />
              <input
                className={`${inputCls} w-[180px]`}
                value={(def.roots ?? []).join(", ")}
                placeholder="roots filter, comma-separated"
                title="Only offer this workflow under these root keys (e.g. ~/code). Empty = everywhere."
                onChange={(e) =>
                  update(wi, {
                    roots: e.target.value
                      .split(",")
                      .map((r) => r.trim())
                      .filter(Boolean),
                  })
                }
              />
              <button
                className="text-faint hover:text-danger p-1"
                title="Remove workflow"
                onClick={() => setDefs((ds) => ds.filter((_, j) => j !== wi))}
              >
                <Trash2 size={13} />
              </button>
            </div>

            {(def.kind ?? "sequence") === "race" ? (
              <div className="space-y-2">
                <input
                  className={`${inputCls} w-full`}
                  value={(def.agents ?? []).join(", ")}
                  placeholder="agents, comma-separated (at least 2), e.g. claude, codex, vibe"
                  list="wf-agents"
                  onChange={(e) =>
                    update(wi, {
                      agents: e.target.value
                        .split(",")
                        .map((a) => a.trim())
                        .filter(Boolean),
                    })
                  }
                />
                <textarea
                  className={`${inputCls} w-full resize-y`}
                  rows={3}
                  value={def.prompt ?? ""}
                  placeholder={"Race prompt template — vars: " + TEMPLATE_VARS.map((v) => `{${v}}`).join(" ")}
                  onChange={(e) => update(wi, { prompt: e.target.value })}
                />
              </div>
            ) : (
              <div className="space-y-2">
                {(def.steps ?? []).map((step, si) => (
                  <StepEditor
                    key={si}
                    step={step}
                    onChange={(s) => updateStep(wi, si, s)}
                    onRemove={() =>
                      setDefs((ds) =>
                        ds.map((d, j) =>
                          j === wi ? { ...d, steps: (d.steps ?? []).filter((_, k) => k !== si) } : d,
                        ),
                      )
                    }
                  />
                ))}
                <button
                  className={tinyBtn}
                  onClick={() =>
                    setDefs((ds) =>
                      ds.map((d, j) => (j === wi ? { ...d, steps: [...(d.steps ?? []), blankStep()] } : d)),
                    )
                  }
                >
                  <Plus size={11} /> Add step
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 mt-3">
        <button className={tinyBtn} onClick={() => setDefs((ds) => [...ds, blankWorkflow()])}>
          <Plus size={11} /> Add workflow
        </button>
        <button
          className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save workflows"}
        </button>
        <span className="text-[11.5px] text-faint">
          stored as <span className="mono">[[workflows]]</span> in ~/.terp/config.toml
        </span>
      </div>
    </div>
  );
}
