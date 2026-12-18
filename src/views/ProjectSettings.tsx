//! Focus → Settings: lets one project deviate from its workspace root's ticket tracker, coding agent and args.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type IconCandidate, type ProjectOverride, type RootConfig } from "@/lib/tauri";
import { availableAgents, useAgentDetection } from "@/lib/agentDetection";
import { logoChoiceFor, resolveLogoDataUrl } from "@/lib/projectLogos";
import { useTerp } from "@/store";

const TRACKERS = ["linear", "azure-devops", "github"];
const NO_OVERRIDE: ProjectOverride = { tracker: null, agent: null, args: null, logo: null };
/** Select value for "no explicit choice — auto-pick the best `.ico`". */
const AUTO = "auto";
/** Select value for "no project logo — use the agent icon". */
const NONE = "none";
const selectCls =
  "bg-input border border-border rounded-sm px-2 py-1 text-[14px] text-text outline-none focus:border-accent/50";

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
  const { data: detectedAgents } = useAgentDetection();
  const agentChoices = availableAgents(cfg, detectedAgents);
  const path = selectedProject?.path ?? null;
  const saved = (path && cfg?.projects?.[path]) || NO_OVERRIDE;
  const rootKey = selectedProject?.root ?? null;
  const root = rootKey ? cfg?.roots[rootKey] : undefined;
  // `.ico` candidates found in this project (best first) for the logo picker.
  const { data: icons } = useQuery({
    queryKey: ["projectIcons", path],
    queryFn: () => api.listProjectIcons(path!),
    enabled: !!path,
    staleTime: 60_000,
  });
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
  const deviates = saved.tracker || saved.agent || saved.args || saved.logo;
  // Logo picker state: AUTO (no override), NONE ("" — agent icon), or a candidate path.
  const logoValue = saved.logo === "" ? NONE : (saved.logo ?? AUTO);
  const logoPreview = resolveLogoDataUrl(logoChoiceFor(cfg, path), icons);
  const saveLogo = (value: string) =>
    save({ ...saved, logo: value === AUTO ? null : value === NONE ? "" : value });

  return (
    <div className="max-w-xl flex flex-col gap-5">
      <div>
        <h2 className="text-[16px] font-semibold text-text">{selectedProject.name} · settings</h2>
        <p className="text-dim mt-1">
          Tickets and coding agents follow the workspace root{rootKey ? ` (${rootKey})` : ""}. Change a value
          here to deviate for this project only.
        </p>
      </div>

      <Field
        label="Ticket tracker"
        hint={inherited.tracker.own ? "Set for this project." : "Following the root."}
      >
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

      <Field
        label="Coding agent (CLI)"
        hint={inherited.agent.own ? "Set for this project." : "Following the root."}
      >
        <select
          className={selectCls}
          value={saved.agent ?? ""}
          onChange={(e) => save({ ...saved, agent: e.target.value || null })}
        >
          <option value="">{followRoot(root?.agent)}</option>
          {saved.agent && !agentChoices.includes(saved.agent) && (
            <option value={saved.agent} disabled>
              {saved.agent} (not detected)
            </option>
          )}
          {agentChoices.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label="Extra CLI args"
        hint={inherited.args.own ? "Set for this project." : "Following the root."}
      >
        <input
          className={`${selectCls} mono`}
          value={args}
          placeholder={root?.args ?? "e.g. --model opus"}
          onChange={(e) => setArgs(e.target.value)}
          onBlur={() => args.trim() !== (saved.args ?? "") && save({ ...saved, args: args.trim() || null })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </Field>

      <Field
        label="Logo"
        hint={
          logoValue === NONE
            ? "Session lists show the agent icon."
            : logoValue === AUTO
              ? icons?.length
                ? "Auto-picked from this project's .ico files."
                : "No .ico found in this project — the agent icon is used."
              : "Set for this project."
        }
      >
        <span className="flex items-center gap-2">
          {logoPreview && (
            <img
              src={logoPreview}
              alt=""
              className="w-8 h-8 rounded-[3px] border border-border bg-panel2 shrink-0"
              style={{ objectFit: "contain" }}
            />
          )}
          <select
            className={selectCls}
            value={logoValue}
            onChange={(e) => saveLogo(e.target.value)}
            disabled={!icons?.length && logoValue === AUTO}
          >
            <option value={AUTO}>Auto — best .ico in this project</option>
            <option value={NONE}>None — use agent icon</option>
            {(icons ?? []).map((c: IconCandidate) => (
              <option key={c.path} value={c.path}>
                {c.rel}
              </option>
            ))}
          </select>
        </span>
      </Field>

      {deviates && (
        <button
          className="self-start text-[14px] text-faint hover:text-text underline"
          onClick={() => save(NO_OVERRIDE)}
        >
          Reset to the root's settings
        </button>
      )}
      {error && <p className="text-danger text-[13px]">{error}</p>}
    </div>
  );
}
