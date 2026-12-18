//! History dropdown for reopening or forking previous sessions in the current scope.
import type { RefObject } from "react";
import { ChevronDown, History, RotateCcw, Split } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { isAgentSession } from "@/lib/agents";
import type { HistoryEntry } from "@/lib/tauri";
import { timeAgo } from "@/lib/time";
import { folderLabelOf, groupSessionHistory } from "./types";

interface HistoryMenuProps {
  menuRef: RefObject<HTMLDivElement>;
  open: boolean;
  busy: boolean;
  scopeCwd: string;
  history: HistoryEntry[] | undefined;
  onToggle: () => void;
  onResume: (cli: string, fork: boolean, model?: string | null) => void;
}

export function HistoryMenu({
  menuRef,
  open,
  busy,
  scopeCwd,
  history,
  onToggle,
  onResume,
}: HistoryMenuProps) {
  const historyGroups = groupSessionHistory(history);

  return (
    <div className="relative shrink-0" ref={menuRef}>
      <button
        className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors disabled:opacity-50"
        disabled={busy}
        onClick={onToggle}
        title="Reopen or fork a previous session"
      >
        <History size={12} />
        History
        <ChevronDown size={10} className="text-faint" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-20 w-[320px] max-h-[320px] overflow-y-auto card p-1 shadow-lg shadow-black/40">
          {!history || history.length === 0 ? (
            <div className="px-2 py-2 text-[13px] text-dim">No previous sessions in this project.</div>
          ) : (
            historyGroups.map((g, gi) => (
              <div key={g.key}>
                <div
                  className={`px-2 pb-0.5 text-[10.5px] uppercase tracking-wide text-faint ${
                    gi > 0 ? "mt-1 pt-2 border-t border-border/60" : "pt-1"
                  }`}
                >
                  {g.label}
                </div>
                {g.items.map((h, i) => (
                  <div
                    key={`${h.cli}-${h.started_at}-${i}`}
                    className="flex items-center gap-1.5 px-2 py-1.5 rounded-sm hover:bg-panel2"
                  >
                    <AgentLogo agent={h.cli} size={13} />
                    <span
                      className="truncate text-[12.5px] text-faint min-w-0"
                      title={`${h.cwd}${h.goal ? ` — ${h.goal}` : ""}`}
                    >
                      <span className="mono text-[11px] text-dim">{folderLabelOf(h.cwd, scopeCwd)}</span>{" "}
                      {h.goal ?? "no goal"}
                    </span>
                    <span className="ml-auto flex items-center gap-1.5 shrink-0">
                      <span
                        className="mono text-[11px] text-dim tabular-nums"
                        title={new Date(h.started_at * 1000).toLocaleString()}
                      >
                        {timeAgo(h.started_at)}
                      </span>
                      {h.imported_from != null ? (
                        <span
                          className="text-[11px] text-dim"
                          title={`Imported from ${h.imported_from}; reopen is not available`}
                        >
                          imported
                        </span>
                      ) : isAgentSession(h) ? (
                        <button
                          className="p-1 rounded-sm text-faint hover:text-accent hover:bg-panel"
                          title={`Reopen: ${h.cli} --continue`}
                          onClick={() => onResume(h.cli, false, h.model)}
                        >
                          <RotateCcw size={11} />
                        </button>
                      ) : (
                        <span className="text-[11px] text-dim">shell</span>
                      )}
                      {h.imported_from == null && h.cli.includes("claude") && (
                        <button
                          className="p-1 rounded-sm text-faint hover:text-accent hover:bg-panel"
                          title={`Fork: ${h.cli} --continue --fork-session`}
                          onClick={() => onResume(h.cli, true, h.model)}
                        >
                          <Split size={11} />
                        </button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
