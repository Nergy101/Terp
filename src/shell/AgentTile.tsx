//! The big square on the left of a project / folder card: the agent that works there.
//! Clicking it starts a new session with that agent. It sits inside a card that is itself a button,
//! so it is a span with role=button.
import { AgentLogo } from "@/shell/AgentLogo";

export function AgentTile({
  agent,
  title,
  onStart,
}: {
  agent: string | null;
  title: string;
  /** Start a new agent session; omit for a plain, non-clickable tile. */
  onStart?: () => void;
}) {
  const tone = "bg-accent-soft text-accent border-r border-accent/30";
  if (!onStart) {
    return (
      <span className={`w-16 shrink-0 self-stretch inline-flex items-center justify-center ${tone}`}>
        <AgentLogo agent={agent} size={30} />
      </span>
    );
  }
  return (
    <span
      role="button"
      tabIndex={-1}
      title={title}
      className={`w-16 shrink-0 self-stretch inline-flex items-center justify-center ${tone} hover:bg-accent hover:text-bg active:brightness-90 transition-colors cursor-pointer`}
      onClick={(e) => {
        e.stopPropagation();
        onStart();
      }}
    >
      <AgentLogo agent={agent} size={30} />
    </span>
  );
}
