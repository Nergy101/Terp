//! Second-stage folder/project picker modal for commands that require a target.
import { Command } from "cmdk";
import { FolderGit2, GitBranch } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentForRoot } from "@/lib/agents";
import type { TerpConfig } from "@/lib/tauri";
import { fuzzy, rankPaletteTarget, type PaletteTarget, type PendingAction } from "./types";

interface TargetPickerProps {
  pending: PendingAction;
  query: string;
  targets: PaletteTarget[];
  cfg: TerpConfig | undefined;
  onQueryChange: (value: string) => void;
  onBack: () => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function TargetPicker({
  pending,
  query,
  targets,
  cfg,
  onQueryChange,
  onBack,
  onClose,
  onError,
}: TargetPickerProps) {
  const ql = query.trim();
  const matches = targets
    .filter((t) => !pending.projectsOnly || t.kind === "project")
    .filter((t) => !ql || fuzzy(`${t.name} ${t.path} ${t.kind}`, ql))
    .sort((a, b) => rankPaletteTarget(a, ql) - rankPaletteTarget(b, ql) || a.name.localeCompare(b.name));
  const rootTargets = matches.filter((t) => t.kind === "root");
  const projectTargets = matches.filter((t) => t.kind === "project");

  const runTarget = async (t: PaletteTarget) => {
    onClose();
    try {
      await pending.run(t);
    } catch (err) {
      onError(String(err));
    }
  };

  const groupCls =
    "[&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:text-faint [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5";
  const itemCls =
    "flex items-center gap-2 px-2 py-1.5 rounded-sm text-[14.5px] text-muted aria-selected:bg-panel2 aria-selected:text-text aria-disabled:opacity-40 cursor-pointer";

  return (
    <div
      className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-start justify-center pt-[10vh] px-3"
      onClick={onClose}
    >
      <div
        className="w-[560px] max-w-full max-h-[85vh] flex flex-col bg-panel border border-border-strong rounded-[10px] shadow-overlay overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <Command
          key={`pick-${pending.title}`}
          label={`Pick target for ${pending.title}`}
          shouldFilter={false}
          loop
        >
          <div className="flex items-center gap-2 border-b border-border px-3">
            <button
              className="text-faint hover:text-text p-1 -ml-1 shrink-0"
              title="Back (Esc)"
              onClick={onBack}
            >
              ‹
            </button>
            <span className="text-[13px] text-faint shrink-0 max-w-[45%] truncate" title={pending.title}>
              {pending.title}
            </span>
            <input
              autoFocus
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={pending.placeholder}
              className="w-full bg-transparent py-3 text-[15.5px] text-text placeholder:text-dim outline-none"
            />
          </div>
          <Command.List className="flex-1 min-h-0 max-h-[55vh] overflow-y-auto p-1.5">
            {matches.length === 0 && (
              <div className="px-2 py-3 text-[14px] text-dim">
                No matching folders or projects for “{ql}”.
              </div>
            )}
            {rootTargets.length > 0 && (
              <Command.Group heading="Folders" className={groupCls}>
                {rootTargets.map((t) => (
                  <Command.Item
                    key={`root-${t.path}`}
                    value={`root-${t.path}`}
                    className={itemCls}
                    onSelect={() => void runTarget(t)}
                  >
                    <FolderGit2 size={13} className="text-faint" />
                    <AgentLogo agent={agentForRoot(cfg, t.path)} size={14} className="shrink-0" />
                    <span className="mono">{t.name}</span>
                    <span className="text-faint truncate text-[13px]">{t.path}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
            {projectTargets.length > 0 && (
              <Command.Group heading="Projects" className={groupCls}>
                {projectTargets.map((t) => (
                  <Command.Item
                    key={`proj-${t.path}`}
                    value={`proj-${t.path}`}
                    className={itemCls}
                    onSelect={() => void runTarget(t)}
                  >
                    <GitBranch size={13} className="text-faint" />
                    <span>{t.name}</span>
                    <span className="mono text-[12.5px] text-dim ml-auto truncate">{t.path}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
