//! Settings → Open with agents: the persisted allowlist for agent-choice menus.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentDisplayName } from "@/lib/agentCatalog";
import { availableAgents, openWithAgents, useAgentDetection } from "@/lib/agentDetection";
import { api, type TerpConfig } from "@/lib/tauri";
import { useTerp } from "@/store";

export function OpenWithAgentsSection() {
  const qc = useQueryClient();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: modeChoices } = useQuery({
    queryKey: ["agentModeChoices"],
    queryFn: api.agentModeChoices,
  });
  const { data: detectedAgents } = useAgentDetection();
  const [saving, setSaving] = useState(false);
  const toast = useTerp.getState().pushToast;

  const automatic = cfg?.open_with_agents == null;
  const selected = openWithAgents(cfg, detectedAgents);
  // The mode list contains configured/custom agents; the fallback also covers
  // configs edited by hand and the demo host's smaller fixture list.
  const known = [
    ...new Set([
      ...(modeChoices ?? []).map((info) => info.agent),
      ...availableAgents(cfg, undefined),
      ...selected,
    ]),
  ];
  const detectedIds = new Set((detectedAgents ?? []).map((agent) => agent.id));

  const save = async (next: string[] | null) => {
    if (!cfg || saving) return;
    setSaving(true);
    try {
      await api.setOpenWithAgents(next);
      qc.setQueryData<TerpConfig>(["config"], (old) =>
        old ? { ...old, open_with_agents: next } : old,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["config"] }),
        qc.invalidateQueries({ queryKey: ["configText"] }),
      ]);
      toast(
        next
          ? `Open with agents updated (${next.length} selected)`
          : "Open with agents set to automatic",
        "ok",
      );
    } catch (err) {
      toast(`Could not update Open with agents: ${err}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const toggle = (agent: string) => {
    const next = selected.includes(agent)
      ? selected.filter((item) => item !== agent)
      : [...selected, agent];
    // Keep the menu order stable rather than appending newly checked agents.
    void save(known.filter((item) => next.includes(item)));
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
          Open with agents
        </div>
        {!automatic && (
          <button
            className="px-2 py-1 rounded-sm border border-border text-[12px] text-faint hover:text-accent hover:border-accent/40 disabled:opacity-50"
            disabled={saving}
            onClick={() => void save(null)}
          >
            Use automatic
          </button>
        )}
      </div>
      <p className="text-[12px] text-dim mb-2">
        Choose the agents shown in the New tab and right-click “Open with…” menus.
        {automatic
          ? " Automatic follows detected agents, or known agents before detection finishes."
          : " Custom list — you can also choose a known agent that detection did not find."}
      </p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
        {known.map((agent) => {
          const notDetected = detectedAgents != null && !detectedIds.has(agent);
          return (
            <label
              key={agent}
              className="flex items-center gap-1.5 min-w-0 text-[13px] text-muted cursor-pointer"
              title={`${agentDisplayName(agent)}${notDetected ? " — not found by detection" : ""}`}
            >
              <input
                type="checkbox"
                className="shrink-0"
                style={{ accentColor: "var(--accent)" }}
                checked={selected.includes(agent)}
                disabled={!cfg || saving}
                onChange={() => toggle(agent)}
              />
              <AgentLogo agent={agent} size={14} className="shrink-0" />
              <span className="truncate">{agentDisplayName(agent)}</span>
              {notDetected && <span className="text-[10.5px] text-faint shrink-0">not found</span>}
            </label>
          );
        })}
      </div>
      {known.length === 0 && (
        <p className="text-[12.5px] text-dim py-2">No known agents yet. Add one in Agent modes above.</p>
      )}
      <p className="text-[12px] text-dim mt-2">
        Changes apply immediately. Folder and project planning-agent selectors are not affected.
      </p>
    </div>
  );
}
