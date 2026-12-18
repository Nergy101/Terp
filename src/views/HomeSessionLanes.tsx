//! Home "Sessions" card as Project lanes: one lane per project, its running sessions inside.
//! Lanes in a grid row grow to the tallest one; the spare height goes to the "+ New session in …" row.
import { ArrowRight, Folder, Plus, Square } from "@/shell/icons";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { AgentStateDot, AgentStateLabel } from "@/shell/AgentStateDot";
import { SessionTimes } from "@/shell/SessionTimes";
import { agentDisplayName } from "@/lib/agentCatalog";
import { shortPath } from "@/lib/quickActions";
import type { LaneSession, SessionLane } from "@/lib/sessionLanes";
import type { AgentSession, ProjectInfo } from "@/lib/tauri";

export interface LaneActions {
  onGoInto: (s: AgentSession) => void;
  onStop: (s: AgentSession) => void;
  /** Open the project (or folder) the lane is for. */
  onOpenLane: (lane: SessionLane) => void;
  /** Start the lane's configured agent in its project (or folder). */
  onNewSession: (lane: SessionLane) => void;
  /** Agent CLI that "+ New session" would start, for its label. */
  agentFor: (lane: SessionLane) => string;
}

export function HomeSessionLanes({
  lanes,
  cols,
  ...actions
}: { lanes: SessionLane[]; cols: number } & LaneActions) {
  return (
    <div
      className="grid gap-3 items-stretch"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {lanes.map((lane) => (
        <ProjectLane key={lane.key} lane={lane} {...actions} />
      ))}
    </div>
  );
}

function laneName(lane: SessionLane) {
  return lane.project?.name ?? shortPath(lane.root ?? "");
}

function ProjectLane({
  lane,
  onGoInto,
  onStop,
  onOpenLane,
  onNewSession,
  agentFor,
}: { lane: SessionLane } & LaneActions) {
  const name = laneName(lane);
  const count = lane.sessions.length;
  const agent = agentFor(lane);
  return (
    <section
      aria-label={`${name}, ${count} session${count === 1 ? "" : "s"}`}
      className={`h-full flex flex-col rounded border overflow-hidden min-w-0 ${
        lane.needsYou ? "border-warn/60" : "border-border"
      } bg-panel2/30`}
    >
      <LaneHeader lane={lane} name={name} count={count} onOpen={() => onOpenLane(lane)} />
      <ul className="flex-1 flex flex-col">
        {lane.sessions.map((s) => (
          <LaneSessionRow
            key={s.session.id}
            item={s}
            onGoInto={() => onGoInto(s.session)}
            onStop={() => onStop(s.session)}
          />
        ))}
        <li className="flex-1 flex items-start px-3 py-1.5 border-t border-dashed border-border/60">
          <button
            className="inline-flex items-center gap-1.5 py-0.5 text-[12px] text-faint hover:text-accent transition-colors"
            title={`Start ${agentDisplayName(agent)} in ${name}`}
            onClick={() => onNewSession(lane)}
          >
            <Plus size={12} /> New session in <span className="mono text-muted">{name}</span>
          </button>
        </li>
      </ul>
    </section>
  );
}

function LaneHeader({
  lane,
  name,
  count,
  onOpen,
}: {
  lane: SessionLane;
  name: string;
  count: number;
  onOpen: () => void;
}) {
  const p = lane.project;
  return (
    <header className="flex items-center gap-2.5 px-3 py-2 border-b border-border/70 bg-panel2/60 min-w-0">
      <button
        className="flex items-center gap-2.5 min-w-0 text-left group"
        title={`Open ${name}`}
        onClick={onOpen}
      >
        <span className="w-8 h-8 shrink-0 rounded-sm grid place-items-center bg-bg border border-border">
          {p ? (
            <ProjectLogo cwd={p.path} size={28} fallbackAgent={false} />
          ) : (
            <Folder size={18} className="text-faint" />
          )}
        </span>
        <span className="flex flex-col leading-tight min-w-0">
          <span className="text-[15px] font-semibold text-text truncate group-hover:text-accent">{name}</span>
          <span className="mono text-[11.5px] text-faint truncate">
            {p ? shortPath(p.path) : "not in a project"}
          </span>
        </span>
      </button>
      <span className="ml-auto flex items-center gap-2 shrink-0">
        {p && <GitBits p={p} />}
        <span className="text-[11px] px-1.5 py-0.5 rounded-sm bg-bg border border-border text-muted tabular-nums">
          {count} session{count === 1 ? "" : "s"}
        </span>
      </span>
    </header>
  );
}

/** Same conventions as the project rows: dirty dot, ↑ ahead in green, ↓ behind in amber. */
function GitBits({ p }: { p: ProjectInfo }) {
  return (
    <span className="hidden sm:inline-flex items-center gap-1.5 mono text-[12px] min-w-0">
      {p.branch && (
        <span className="text-muted truncate max-w-[140px]" title={`Branch ${p.branch}`}>
          {p.branch}
        </span>
      )}
      {p.dirty && <span className="w-2 h-2 rounded-full bg-warn shrink-0" title="Uncommitted changes" />}
      {p.ahead > 0 && <span className="text-ok">↑{p.ahead}</span>}
      {p.behind > 0 && <span className="text-warn">↓{p.behind}</span>}
    </span>
  );
}

function LaneSessionRow({
  item,
  onGoInto,
  onStop,
}: {
  item: LaneSession;
  onGoInto: () => void;
  onStop: () => void;
}) {
  const { session, state, worktreeBranch } = item;
  const needsYou = state === "needs-attention";
  const title =
    session.goal?.trim() || (state === "shell" ? "Shell" : `${agentDisplayName(session.cli)} session`);
  return (
    <li
      className={`flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3 py-2 border-b border-border/50 group transition-colors ${
        needsYou ? "bg-warn/10 hover:bg-warn/15" : "hover:bg-panel2"
      }`}
    >
      <button
        className="flex items-center gap-2.5 flex-1 basis-[180px] min-w-0 text-left"
        title={`Go into: ${title}`}
        onClick={onGoInto}
      >
        <AgentStateDot state={state} className="w-2.5 h-2.5" />
        <ProjectLogo cwd={session.cwd} agent={session.cli} size={24} className="shrink-0" />
        <span className="flex flex-col leading-tight min-w-0">
          <span
            className={`text-[14px] truncate group-hover:text-accent ${state === "shell" && !session.goal ? "text-faint" : "text-text2"}`}
          >
            {title}
          </span>
          <span className="flex items-center gap-1.5 text-[12px] min-w-0">
            <AgentStateLabel state={state} />
            <SessionTimes session={session} state={state} />
            {worktreeBranch && (
              <span className="mono text-accent truncate" title={`Worktree on ${worktreeBranch}`}>
                ⎇ {worktreeBranch}
              </span>
            )}
          </span>
        </span>
      </button>
      <span className="flex items-center gap-1 shrink-0 ml-auto">
        <button
          className="inline-flex items-center gap-0.5 px-2 py-1 rounded-sm border border-border text-[12px] text-muted hover:text-accent hover:border-accent/40 hover:bg-panel2 transition-colors"
          title="Go into this session"
          onClick={onGoInto}
        >
          <ArrowRight size={12} /> Go into
        </button>
        <button
          className="inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-border text-[12px] text-faint hover:text-danger hover:border-danger/40 hover:bg-panel2 transition-colors"
          title="Stop this session"
          onClick={onStop}
        >
          <Square size={11} /> Stop
        </button>
      </span>
    </li>
  );
}
