//! Compact list of every running session for the Focus sidebar, grouped by what needs you first.
import { EmptyState } from "@/shell/EmptyState";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/tauri";
import { rankRunningSessions, type RankedSession } from "@/lib/agents";
import { goIntoSession } from "@/lib/goIntoSession";
import { killSessionWithConfirmation } from "@/lib/sessionActions";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { AgentStateDot, AgentStateLabel } from "@/shell/AgentStateDot";
import { cliDisplayName, sessionModelLabel, sessionStatusLabel } from "@/lib/sessionPresentation";
import { Trash2 } from "@/shell/icons";
import { useTerp } from "@/store";

function SessionItem({ ranked, current }: { ranked: RankedSession; current: boolean }) {
  const queryClient = useQueryClient();
  const { session, state } = ranked;

  const stop = () => {
    void killSessionWithConfirmation(session, {
      onKilled: () => queryClient.invalidateQueries({ queryKey: ["sessions"] }),
    });
  };
  const statusLabel = sessionStatusLabel(session.cli, state);
  const modelLabel = sessionModelLabel(session.cli, session.model, session.is_agent);

  return (
    <li
      aria-current={current ? "true" : undefined}
      className={`group flex items-center rounded-sm border transition-colors ${
        current
          ? "bg-blue-500/20 border-blue-500/80 shadow-[inset_3px_0_0_#3b82f6]"
          : state === "needs-attention"
            ? "border-warn/60 bg-warn/10 hover:bg-warn/15"
            : "border-border/70 bg-panel2/30 hover:bg-panel2 hover:border-border-strong"
      }`}
    >
      <button
        className="flex-1 min-w-0 flex items-center gap-2 pl-2.5 pr-1 py-2 text-left"
        title={`Go into this session — ${session.cwd}${session.goal ? `\n${session.goal}` : ""}`}
        onClick={() => goIntoSession(session)}
      >
        <AgentStateDot state={state} className="w-2.5 h-2.5" />
        <ProjectLogo
          cwd={session.cwd}
          agent={session.cli}
          size={18}
          className="shrink-0"
          title={session.cli}
        />
        <span className="flex flex-col min-w-0 leading-tight">
          <span className={`text-[13.5px] truncate ${current ? "text-text font-semibold" : "text-text2"}`}>
            {cliDisplayName(session.cwd)}
          </span>
          <span className="flex items-center gap-1.5 text-[12px]">
            <AgentStateLabel state={state} label={statusLabel} />
          </span>
          <span
            className={`text-[12px] truncate min-w-0 max-w-full ${current ? "text-muted" : "text-faint"}`}
            title={modelLabel === "default model" ? "No model flag; using the agent default" : modelLabel}
          >
            {modelLabel}
          </span>
        </span>
      </button>
      <button
        className="shrink-0 mr-1.5 p-1.5 rounded-sm text-faint hover:text-danger hover:bg-panel transition-colors"
        title="Stop this session and remove it from the list"
        onClick={stop}
      >
        <Trash2 size={14} />
      </button>
    </li>
  );
}

export function SessionsSidebar() {
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 1500,
  });
  const attention = useTerp((s) => s.attentionSessionIds);
  const watching = useTerp((s) => s.watchingSessionIds);
  const watchedSessionId = useTerp((s) => s.watchedSessionId);
  const focusSessionId = useTerp((s) => s.focusSessionId);
  const currentSessionId = watchedSessionId ?? focusSessionId;
  const ranked = rankRunningSessions(sessions ?? [], Date.now(), attention, watching);

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-3 py-2 border-b border-border text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
        Sessions <span className="normal-case tracking-normal font-normal text-dim">({ranked.length})</span>
      </div>
      {ranked.length === 0 ? (
        <EmptyState state="quiet" size={48} className="px-3 py-3">
          No sessions running.
        </EmptyState>
      ) : (
        <ul className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {ranked.map((r) => (
            <SessionItem key={r.session.id} ranked={r} current={r.session.id === currentSessionId} />
          ))}
        </ul>
      )}
    </div>
  );
}
