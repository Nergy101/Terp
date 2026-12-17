//! Compact list of every running session for the Focus sidebar, grouped by what needs you first.
import { EmptyState } from "@/shell/EmptyState";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/tauri";
import { rankRunningSessions, type RankedSession } from "@/lib/agents";
import { goIntoSession } from "@/lib/goIntoSession";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { AgentStateDot, AgentStateLabel } from "@/shell/AgentStateDot";
import { SessionTimes } from "@/shell/SessionTimes";
import { Trash2 } from "@/shell/icons";
import { useTerp } from "@/store";

function folderName(cwd: string): string {
  return cwd.split("/").filter(Boolean).pop() ?? cwd;
}

function SessionItem({ ranked, current }: { ranked: RankedSession; current: boolean }) {
  const queryClient = useQueryClient();
  const { session, state } = ranked;

  const stop = () => {
    api
      .killSession(session.id)
      .catch(() => {})
      .then(() => queryClient.invalidateQueries({ queryKey: ["sessions"] }));
  };

  return (
    <li
      className={`group flex items-center rounded-sm border transition-colors ${
        current
          ? "bg-accent-soft border-accent/40"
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
        <ProjectLogo cwd={session.cwd} agent={session.cli} size={15} className="shrink-0" />
        <span className="flex flex-col min-w-0 leading-tight">
          <span className="text-[13.5px] text-text2 truncate">{folderName(session.cwd)}</span>
          <span className="flex items-center gap-1.5 text-[12px]">
            <span className="mono text-faint">{session.cli}</span>
            <AgentStateLabel state={state} />
          </span>
          <SessionTimes session={session} state={state} />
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
  const { data: sessions } = useQuery({ queryKey: ["sessions"], queryFn: api.listSessions, refetchInterval: 1500 });
  const attention = useTerp((s) => s.attentionSessionIds);
  const watching = useTerp((s) => s.watchingSessionIds);
  const focusSessionId = useTerp((s) => s.focusSessionId);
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
            <SessionItem key={r.session.id} ranked={r} current={r.session.id === focusSessionId} />
          ))}
        </ul>
      )}
    </div>
  );
}
