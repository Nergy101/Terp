//! Settings → Agent environment: extra environment variables per agent CLI,
//! applied to every session Terp spawns for that agent (`[agent_env.<agent>]`).
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/tauri";
import { AgentLogo } from "@/shell/AgentLogo";
import { DEFAULT_AGENTS } from "@/lib/agentCatalog";
import { formatEnvText, parseEnvText } from "@/lib/agentEnv";
import { useTerp } from "@/store";

export function AgentEnvSection() {
  const qc = useQueryClient();
  const pushToast = useTerp.getState().pushToast;
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busyAgent, setBusyAgent] = useState<string | null>(null);
  const initialized = useRef(false);

  useEffect(() => {
    if (cfg && !initialized.current) {
      initialized.current = true;
      const initial: Record<string, string> = {};
      for (const [agent, env] of Object.entries(cfg.agent_env ?? {})) {
        initial[agent] = formatEnvText(env);
      }
      setTexts(initial);
    }
  }, [cfg]);

  const agents = [
    ...new Set([
      ...DEFAULT_AGENTS,
      ...(cfg?.extra_agents ?? []),
      ...Object.keys(cfg?.agent_executables ?? {}),
      ...Object.keys(cfg?.agent_env ?? {}),
    ]),
  ];

  const save = async (agent: string) => {
    setBusyAgent(agent);
    try {
      await api.setAgentEnv(agent, parseEnvText(texts[agent] ?? ""));
      pushToast(`Environment for ${agent} saved`, "ok");
      qc.invalidateQueries({ queryKey: ["config"] });
    } catch (e) {
      pushToast(`Could not save environment for ${agent}: ${e}`, "error");
    } finally {
      setBusyAgent(null);
    }
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold mb-1">
        Agent environment
      </div>
      <p className="text-[12px] text-dim mb-2.5">
        Extra environment variables for sessions Terp starts with each agent, one{" "}
        <span className="mono">KEY=value</span> per line. Example for OpenCode:
        <span className="mono"> OPENCODE_CLI_CONFIG_CONTENT={"{tabs…off}"}</span> disables its session tab
        strip.
      </p>
      <div className="space-y-2.5">
        {agents.map((agent) => {
          const hasEnv = Object.keys(cfg?.agent_env?.[agent] ?? {}).length > 0;
          return (
            <div key={agent} className="flex items-start gap-2">
              <span className="flex items-center gap-1.5 w-[130px] shrink-0 pt-1.5">
                <AgentLogo agent={agent} size={14} />
                <span className="text-[13px]">{agent}</span>
                {hasEnv && <span className="w-1.5 h-1.5 rounded-full bg-ok" title="Has env vars" />}
              </span>
              <textarea
                className="flex-1 bg-input border border-border rounded-sm px-2 py-1.5 mono text-[12.5px] text-text outline-none focus:border-accent/50 resize-y"
                rows={2}
                value={texts[agent] ?? ""}
                placeholder="KEY=value"
                spellCheck={false}
                onChange={(e) => setTexts((t) => ({ ...t, [agent]: e.target.value }))}
              />
              <button
                className="btn-ghost !py-0.5 !px-2 text-[12.5px] shrink-0 mt-1"
                disabled={busyAgent === agent}
                onClick={() => void save(agent)}
              >
                {busyAgent === agent ? "Saving…" : "Save"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
