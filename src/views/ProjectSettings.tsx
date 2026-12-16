//! Focus → Settings: lets one project deviate from its workspace root's ticket tracker, coding agent and args.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type ProjectOverride, type RootConfig } from "@/lib/tauri";
import { agentsWithExtras } from "@/lib/agentCatalog";
import { useTerp } from "@/store";

const TRACKERS = ["linear", "azure-devops", "github"];
const NO_OVERRIDE: ProjectOverride = { tracker: null, agent: null, args: null };
const selectCls = "bg-input border border-border rounded-sm px-2 py-1 text-[14px] text-text outline-none focus:border-accent/50";

/** What the project uses once its override is laid over the root, and where each value comes from. */
export function describeInheritance(root: RootConfig | undefined, over: ProjectOverride) {
  const pick = (own: string | null, inherited: string | null | undefined) =>
    own ? { value: own, own: true } : { value: inherited ?? null, own: false };
  return {
    tracker: pick(over.tracker, root?.tracker),
    agent: pick(over.agent, root?.agent),
    args: pick(over.args, root?.args),
  };
}

function Field({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[13px] uppercase tracking-[0.07em] text-faint font-semibold">{label}</span>
      {children}
      <span className="text-[13px] text-dim">{hint}</span>
    </label>
  );
}

export function ProjectSettings() {
  const qc = useQueryClient();
  const { selectedProject } = useTerp();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const path = selectedProject?.path ?? null;
  const saved = (path && cfg?.projects?.[path]) || NO_OVERRIDE;
  const rootKey = selectedProject?.root ?? null;
  const root = rootKey ? cfg?.roots[rootKey] : undefined;
  const [args, setArgs] = useState(saved.args ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setArgs(saved.args ?? ""), [path, saved.args]);

  if (!selectedProject || !path) {
    return <p className="text-dim">Pick a project to see its settings.</p>;
  }

  const save = async (next: ProjectOverride) => {
    setError(null);
    try {
      await api.setProjectOverride(path, next);
      await qc.invalidateQueries({ queryKey: ["config"] });
      qc.invalidateQueries({ queryKey: ["configText"] });
    } catch (e) {
      setError(String(e));
    }
  };

  const inherited = describeInheritance(root, saved);
  const followRoot = (value: string | null | undefined) => `Same as the root${value ? ` (${value})` : ""}`;
  const deviates = saved.tracker || saved.agent || saved.args;

  return (
    <div className="max-w-xl flex flex-col gap-5">
      <div>
        <h2 className="text-[16px] font-semibold text-text">{selectedProject.name} · settings</h2>
        <p className="text-dim mt-1">
          Tickets and coding agents follow the workspace root{rootKey ? ` (${rootKey})` : ""}. Change a value
          here to deviate for this project only.
        </p>
      </div>

      <Field label="Ticket tracker" hint={inherited.tracker.own ? "Set for this project." : "Following the root."}>
        <select
          className={selectCls}
          value={saved.tracker ?? ""}
          onChange={(e) => save({ ...saved, tracker: e.target.value || null })}
        >
          <option value="">{followRoot(root?.tracker)}</option>
          {TRACKERS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Coding agent (CLI)" hint={inherited.agent.own ? "Set for this project." : "Following the root."}>
        <select
          className={selectCls}
          value={saved.agent ?? ""}
          onChange={(e) => save({ ...saved, agent: e.target.value || null })}
        >
          <option value="">{followRoot(root?.agent)}</option>
          {agentsWithExtras(cfg?.extra_agents).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Extra CLI args" hint={inherited.args.own ? "Set for this project." : "Following the root."}>
        <input
          className={`${selectCls} mono`}
          value={args}
          placeholder={root?.args ?? "e.g. --model opus"}
          onChange={(e) => setArgs(e.target.value)}
          onBlur={() => args.trim() !== (saved.args ?? "") && save({ ...saved, args: args.trim() || null })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </Field>

      {deviates && (
        <button className="self-start text-[14px] text-faint hover:text-text underline" onClick={() => save(NO_OVERRIDE)}>
          Reset to the root's settings
        </button>
      )}
      {error && <p className="text-danger text-[13px]">{error}</p>}
    </div>
  );
}
