//! Empty-state launcher shown when a project or root has no running sessions.
import { RotateCcw, TerminalSquare } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { shortcutLabelFor } from "@/lib/shortcut";
import type { ShortcutBindings } from "@/lib/shortcuts";
import type { HistoryEntry } from "@/lib/tauri";

interface EmptySessionsProps {
  scopeName: string;
  configuredAgent: string;
  shortcutBindings: ShortcutBindings;
  latestHistory: HistoryEntry | undefined;
  onSpawn: (cli: string, args: string[]) => void;
  onResume: (cli: string, fork: boolean, model?: string | null) => void;
  onPlan: () => void;
}

export function EmptySessions({
  scopeName,
  configuredAgent,
  shortcutBindings,
  latestHistory,
  onSpawn,
  onResume,
  onPlan,
}: EmptySessionsProps) {
  return (
    <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-dim text-[14px] p-4 text-center">
      <span>No sessions in {scopeName} yet.</span>
      <div className="flex items-center gap-2">
        <button
          className="btn-ghost !py-1 !px-2.5 text-[13px] inline-flex items-center gap-1"
          onClick={() => onSpawn(configuredAgent, [])}
          title={`Start a ${configuredAgent} session`}
        >
          <AgentLogo agent={configuredAgent} size={12} />
          Start agent
        </button>
        <button
          className="btn-ghost !py-1 !px-2.5 text-[13px] inline-flex items-center gap-1"
          onClick={() => onSpawn("zsh", ["-l"])}
          title={`New shell session — opens in this project (${shortcutLabelFor("new-shell", shortcutBindings)})`}
        >
          <TerminalSquare size={12} />
          Open shell
        </button>
        {latestHistory && (
          <button
            className="btn-ghost !py-1 !px-2.5 text-[13px] inline-flex items-center gap-1"
            onClick={() => onResume(latestHistory.cli, false, latestHistory.model)}
          >
            <RotateCcw size={12} />
            Resume last {latestHistory.cli}
          </button>
        )}
        <button className="btn-ghost !py-1 !px-2.5 text-[13px]" onClick={onPlan}>
          Plan…
        </button>
      </div>
    </div>
  );
}
