//! `+ New` dropdown menu for launching a shell or configured agent session.
import type { RefObject } from "react";
import { ChevronDown, Plus, TerminalSquare } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentDisplayName } from "@/lib/agentCatalog";
import { shortcutLabelFor } from "@/lib/shortcut";
import type { ShortcutBindings } from "@/lib/shortcuts";

interface NewSessionMenuProps {
  menuRef: RefObject<HTMLDivElement>;
  open: boolean;
  busy: boolean;
  configuredAgent: string;
  openWithAgentChoices: string[];
  shortcutBindings: ShortcutBindings;
  onToggle: () => void;
  onSpawn: (cli: string, args: string[]) => void;
}

export function NewSessionMenu({
  menuRef,
  open,
  busy,
  configuredAgent,
  openWithAgentChoices,
  shortcutBindings,
  onToggle,
  onSpawn,
}: NewSessionMenuProps) {
  return (
    <div className="relative shrink-0 mr-2 group/new" ref={menuRef}>
      <button
        className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors disabled:opacity-50"
        disabled={busy}
        onClick={onToggle}
        title={`New shell session — opens in this project (${shortcutLabelFor("new-shell", shortcutBindings)})`}
      >
        <Plus size={12} />
        New
        <ChevronDown size={10} className="text-faint" />
      </button>
      <div
        className={`absolute right-0 top-full mt-1 z-20 min-w-[190px] card p-1 shadow-lg shadow-black/40 ${
          open ? "block" : "hidden group-hover/new:block"
        }`}
      >
        <button
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
          onClick={() => onSpawn("zsh", ["-l"])}
        >
          <TerminalSquare size={13} className="text-faint" />
          Shell
          <span className="ml-auto mono text-[12px] text-faint">
            zsh · {shortcutLabelFor("new-shell", shortcutBindings)}
          </span>
        </button>
        {openWithAgentChoices.includes(configuredAgent) && (
          <button
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
            onClick={() => onSpawn(configuredAgent, [])}
          >
            <AgentLogo agent={configuredAgent} size={13} />
            Agent
            <span className="ml-auto mono text-[12px] text-faint">
              {shortcutLabelFor("new-agent", shortcutBindings)}
            </span>
          </button>
        )}
        {openWithAgentChoices
          .filter((agent) => agent !== configuredAgent)
          .map((agent) => (
            <button
              key={agent}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13.5px] text-muted hover:text-text hover:bg-panel2 text-left"
              onClick={() => onSpawn(agent, [])}
            >
              <AgentLogo agent={agent} size={13} />
              <span className="truncate">{agentDisplayName(agent)}</span>
            </button>
          ))}
        {openWithAgentChoices.length === 0 && (
          <div className="px-2 py-1.5 text-[12px] text-dim">No agents selected in Settings</div>
        )}
      </div>
    </div>
  );
}
