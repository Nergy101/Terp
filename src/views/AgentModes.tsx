//! Settings → Agent modes: the built-in default list of coding agents (2
//! columns of 4) each with its default CLI mode, plus a little `+` per agent
//! to add custom modes (a name + raw CLI args) and delete them again.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Search, X } from "@/shell/icons";
import { api, type TerpConfig, type AgentModesInfo } from "@/lib/tauri";
import { AgentLogo } from "@/shell/AgentLogo";
import { useTerp } from "@/store";
import { AGENT_CATALOG, DEFAULT_AGENTS, catalogAddable } from "@/lib/agentCatalog";

/** Row for one agent: logo, name, mode select, custom-mode `+`, custom modes. */
function AgentModeRow({
  info,
  cfg,
  onChanged,
  onRemoveAgent,
}: {
  info: AgentModesInfo;
  cfg: TerpConfig | undefined;
  onChanged: () => void;
  /** Present for agents added from the extended catalog (not the 8 defaults). */
  onRemoveAgent?: () => void;
}) {
  const { agent, choices, custom } = info;
  const current = cfg?.agent_modes?.[agent] ?? "";
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [args, setArgs] = useState("");

  const toast = useTerp.getState().pushToast;

  const setMode = async (v: string) => {
    try {
      await api.setAgentMode(agent, v || null);
      onChanged();
      toast(v ? `${agent} mode → ${v}` : `${agent} mode → default`, "ok");
    } catch (err) {
      toast(`Could not set ${agent} mode: ${err}`, "error");
    }
  };

  const addMode = async () => {
    const n = name.trim();
    if (!n) return;
    try {
      await api.addAgentMode(agent, n, args.trim());
      setName("");
      setArgs("");
      setAdding(false);
      onChanged();
      toast(`Added ${agent} mode "${n}"`, "ok");
    } catch (err) {
      toast(`Could not add mode: ${err}`, "error");
    }
  };

  const removeMode = async (n: string) => {
    try {
      await api.removeAgentMode(agent, n);
      onChanged();
      toast(`Removed ${agent} mode "${n}"`, "ok");
    } catch (err) {
      toast(`Could not remove mode: ${err}`, "error");
    }
  };

  return (
    <li className="min-w-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <AgentLogo agent={agent} size={16} className="shrink-0" />
        <span className="mono text-[13.5px] text-text2 w-[70px] shrink-0 truncate" title={agent}>
          {agent}
        </span>
        <select
          className="bg-panel2 border border-border rounded-sm text-[13px] text-muted px-1.5 py-1 hover:border-border-strong outline-none flex-1 min-w-0"
          value={current}
          title={`Default mode for ${agent} sessions started by Terp`}
          onChange={(e) => void setMode(e.target.value)}
        >
          {choices.map((c) => (
            <option key={c.value || "default"} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <button
          className={`shrink-0 p-1 rounded-sm border transition-colors ${
            adding
              ? "border-accent/50 text-accent bg-accent-soft"
              : "border-border text-faint hover:text-accent hover:border-accent/40"
          }`}
          title={`Add a custom mode for ${agent} (name + CLI args)`}
          onClick={() => {
            setAdding((v) => !v);
          }}
        >
          <Plus size={12} />
        </button>
        {onRemoveAgent && (
          <button
            className="shrink-0 p-1 rounded-sm text-faint hover:text-danger transition-colors"
            title={`Remove ${agent} from the agent list`}
            onClick={onRemoveAgent}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {(custom.length > 0 || adding) && (
        <div className="ml-[22px] mt-1 space-y-1">
          {custom.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              {custom.map((c) => (
                <span
                  key={c.name}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-panel2/60 pl-2 pr-1 py-0.5 text-[11.5px] text-muted max-w-full"
                  title={c.args ? `${c.name}: ${c.args}` : c.name}
                >
                  <span className="mono truncate">{c.name}</span>
                  {c.args && <span className="text-faint truncate max-w-[120px]">{c.args}</span>}
                  <button
                    className="p-0.5 rounded-full text-faint hover:text-danger"
                    title={`Remove custom mode "${c.name}"`}
                    onClick={() => void removeMode(c.name)}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {adding && (
            <div className="flex items-center gap-1">
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void addMode();
                  if (e.key === "Escape") setAdding(false);
                }}
                placeholder="mode name"
                className="w-[84px] min-w-0 bg-input border border-border rounded-sm px-1.5 py-0.5 text-[12px] mono text-text outline-none focus:border-accent/50"
              />
              <input
                value={args}
                onChange={(e) => setArgs(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void addMode();
                  if (e.key === "Escape") setAdding(false);
                }}
                placeholder="CLI args, e.g. --thinking high"
                className="flex-1 min-w-0 bg-input border border-border rounded-sm px-1.5 py-0.5 text-[12px] mono text-text outline-none focus:border-accent/50"
              />
              <button
                className="shrink-0 p-1 rounded-sm border border-accent/50 bg-accent-soft text-accent disabled:opacity-40"
                title="Add mode"
                disabled={!name.trim()}
                onClick={() => void addMode()}
              >
                <Check size={12} />
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function AgentModesSection() {
  const qc = useQueryClient();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: modeChoices } = useQuery({
    queryKey: ["agentModeChoices"],
    queryFn: api.agentModeChoices,
  });
  const [picking, setPicking] = useState(false);
  const [pickQuery, setPickQuery] = useState("");
  const toast = useTerp.getState().pushToast;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["config"] });
    qc.invalidateQueries({ queryKey: ["configText"] });
    qc.invalidateQueries({ queryKey: ["agentModeChoices"] });
  };

  const list = modeChoices ?? [];
  const current = list.map((m) => m.agent);
  const addable = catalogAddable(current);
  const ql = pickQuery.trim().toLowerCase();
  const matches = addable.filter(
    (c) =>
      !ql ||
      `${c.name} ${c.id} ${c.hint ?? ""}`.toLowerCase().includes(ql) ||
      c.name
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.startsWith(ql)),
  );

  const addAgent = async (id: string) => {
    try {
      await api.addExtraAgent(id);
      refresh();
      setPickQuery("");
      setPicking(false);
      toast(`Added agent "${id}"`, "ok");
    } catch (err) {
      toast(`Could not add agent: ${err}`, "error");
    }
  };

  const removeAgent = async (id: string) => {
    try {
      await api.removeExtraAgent(id);
      refresh();
      toast(`Removed agent "${id}"`, "ok");
    } catch (err) {
      toast(`Could not remove agent: ${err}`, "error");
    }
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
          Agent modes
        </div>
      </div>
      {/* 2 columns × 4 rows for the 8 defaults, extras added below */}
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
        {list.map((info) => (
          <AgentModeRow
            key={info.agent}
            info={info}
            cfg={cfg}
            onChanged={refresh}
            onRemoveAgent={
              (DEFAULT_AGENTS as readonly string[]).includes(info.agent)
                ? undefined
                : () => void removeAgent(info.agent)
            }
          />
        ))}
      </ul>

      {/* + Add another CLI agent from the awesome-cli-coding-agents catalog */}
      {addable.length > 0 && (
        <div className="mt-2.5">
          {!picking ? (
            <button
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors"
              title="Add another CLI coding agent from the extended catalog"
              onClick={() => setPicking(true)}
            >
              <Plus size={12} />
              Add agent…
              <span className="text-faint">({addable.length} more CLI agents)</span>
            </button>
          ) : (
            <div className="rounded-sm border border-border bg-panel2/40 p-1.5">
              <div className="flex items-center gap-1.5 px-1.5 pb-1.5">
                <Search size={12} className="text-faint shrink-0" />
                <input
                  autoFocus
                  value={pickQuery}
                  onChange={(e) => setPickQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setPicking(false);
                      setPickQuery("");
                    }
                    if (e.key === "Enter" && matches.length > 0) void addAgent(matches[0].id);
                  }}
                  placeholder="Search CLI coding agents…"
                  className="flex-1 min-w-0 bg-transparent text-[13px] text-text placeholder:text-dim outline-none py-0.5"
                />
                <button
                  className="shrink-0 p-0.5 text-faint hover:text-text"
                  title="Close (Esc)"
                  onClick={() => {
                    setPicking(false);
                    setPickQuery("");
                  }}
                >
                  <X size={12} />
                </button>
              </div>
              {matches.length === 0 ? (
                <div className="px-1.5 py-2 text-[12.5px] text-dim">
                  No more agents match “{pickQuery}”.
                </div>
              ) : (
                <ul className="max-h-[132px] overflow-y-auto divide-y divide-border/50">
                  {matches.map((c) => {
                    const info = AGENT_CATALOG.find((x) => x.id === c.id);
                    return (
                      <li key={c.id}>
                        <button
                          className="w-full flex items-center gap-2 px-1.5 py-1.5 rounded-sm text-left hover:bg-panel text-[13px] text-text2 transition-colors"
                          onClick={() => void addAgent(c.id)}
                        >
                          <AgentLogo agent={c.id} size={16} className="shrink-0" />
                          <span className="truncate">{c.name}</span>
                          <span className="mono text-[11.5px] text-faint">{c.id}</span>
                          {info?.hint && (
                            <span className="ml-auto text-[11.5px] text-faint shrink-0">
                              {info.hint}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      <p className="text-[12.5px] text-dim mt-2">
        Applied to every session Terp starts for that agent — spawn, resume, plan and agent
        tasks (unless a folder's extra agent args override the same flag).{" "}
        <span className="text-text2">vibe</span> defaults to{" "}
        <span className="mono">smart-approve</span>. Click{" "}
        <span className="inline-flex align-middle text-accent">
          <Plus size={11} />
        </span>{" "}
        next to an agent to add a custom mode (name + raw CLI args); use{" "}
        <span className="text-text2">Add agent…</span> to bring in more CLI agents from the
        awesome-cli-coding-agents catalog.
      </p>
    </div>
  );
}
