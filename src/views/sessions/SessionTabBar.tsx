//! Top tab strip for the Sessions view: draggable/renamable tabs, split presets, filter, history, and `+ New`.
import type { RefObject } from "react";
import { ChevronDown, Columns2, Copy, Folder, Pencil, Plus, Search, Square, X } from "@/shell/icons";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { AgentStateDot } from "@/shell/AgentStateDot";
import { sessionDotState } from "@/lib/agents";
import { shortcutLabelFor } from "@/lib/shortcut";
import type { ShortcutBindings } from "@/lib/shortcuts";
import type { SplitPreset } from "@/lib/splitPresets";
import type { HistoryEntry } from "@/lib/tauri";
import { HistoryMenu } from "./HistoryMenu";
import { NewSessionMenu } from "./NewSessionMenu";
import type { SessionTab } from "./types";

interface SessionTabBarProps {
  scopeCwd: string;
  filteredTabs: SessionTab[];
  visibleOrderedTabs: SessionTab[];
  active: SessionTab | null;
  splitId: number | null;
  attentionSessionIds: Record<number, true>;
  watchingSessionIds: Record<number, true>;
  shortcutBindings: ShortcutBindings;
  dragId: number | null;
  dropBeforeId: number | null;
  renamingId: number | null;
  renameDraft: string;
  presets: SplitPreset[];
  presetsOpen: boolean;
  presetsRef: RefObject<HTMLDivElement>;
  filterOpen: boolean;
  tabFilter: string;
  menuOpen: boolean;
  menuRef: RefObject<HTMLDivElement>;
  historyOpen: boolean;
  historyRef: RefObject<HTMLDivElement>;
  history: HistoryEntry[] | undefined;
  busy: boolean;
  configuredAgent: string;
  openWithAgentChoices: string[];
  onDragStart: (id: number) => void;
  onDragOver: (id: number) => void;
  onDragLeave: (id: number) => void;
  onDrop: (id: number) => void;
  onDragEnd: () => void;
  onSelectTab: (id: number) => void;
  onShowBeside: (id: number) => void;
  onStartRename: (t: SessionTab) => void;
  onRenameDraftChange: (value: string) => void;
  onCommitRename: (id: number) => void;
  onCancelRename: () => void;
  onCopyPath: (t: SessionTab) => void;
  onCopyCommand: (t: SessionTab) => void;
  onKillTab: (id: number) => void;
  onHideTab: (id: number) => void;
  onToggleSplit: () => void;
  onTogglePresets: () => void;
  onSavePreset: () => void;
  onApplyPreset: (p: SplitPreset) => void;
  onRemovePreset: (name: string) => void;
  onOpenFilter: () => void;
  onFilterChange: (value: string) => void;
  onCloseFilter: () => void;
  onOpenPalette: () => void;
  onToggleHistory: () => void;
  onToggleMenu: () => void;
  onSpawn: (cli: string, args: string[]) => void;
  onResume: (cli: string, fork: boolean, model?: string | null) => void;
}

export function SessionTabBar(props: SessionTabBarProps) {
  const {
    scopeCwd,
    filteredTabs,
    visibleOrderedTabs,
    active,
    splitId,
    attentionSessionIds,
    watchingSessionIds,
    shortcutBindings,
    dragId,
    dropBeforeId,
    renamingId,
    renameDraft,
    presets,
    presetsOpen,
    presetsRef,
    filterOpen,
    tabFilter,
    menuOpen,
    menuRef,
    historyOpen,
    historyRef,
    history,
    busy,
    configuredAgent,
    openWithAgentChoices,
  } = props;

  return (
    <div className="relative z-30 shrink-0 border-b border-border bg-panel/60 flex items-center">
      <div className="flex-1 min-w-0 flex items-center gap-1 px-2 py-1 overflow-x-auto overflow-y-hidden">
        {filteredTabs.map((t) => {
          const i = visibleOrderedTabs.findIndex((x) => x.id === t.id);
          return (
            <button
              key={t.id}
              draggable
              onDragStart={(e) => {
                props.onDragStart(t.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (dragId == null || dragId === t.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                props.onDragOver(t.id);
              }}
              onDragLeave={() => props.onDragLeave(t.id)}
              onDrop={(e) => {
                e.preventDefault();
                props.onDrop(t.id);
              }}
              onDragEnd={props.onDragEnd}
              className={`group inline-flex items-center gap-1.5 px-2 py-1 rounded-sm shrink-0 text-[13px] transition-colors ${
                dropBeforeId === t.id && dragId !== t.id ? "border-l-2 border-l-accent " : ""
              }${dragId === t.id ? "opacity-50 " : ""}${
                t.id === active?.id
                  ? "bg-panel2 text-text border border-border-strong"
                  : t.id === splitId
                    ? "bg-panel2/60 text-text border border-accent/40"
                    : "text-muted hover:text-text hover:bg-panel2/60 border border-transparent"
              }`}
              title={`${t.title || t.cli}  (${i < 9 ? shortcutLabelFor(`session-tab-${i + 1}`, shortcutBindings) : ""})\n⌥-click: show it beside the current terminal\nDouble-click: rename\nDrag: reorder`}
              onClick={(e) =>
                e.altKey && t.id !== active?.id ? props.onShowBeside(t.id) : props.onSelectTab(t.id)
              }
              onDoubleClick={() => props.onStartRename(t)}
            >
              {i < 9 && <span className="mono text-[11px] text-faint tabular-nums">{i + 1}</span>}
              <AgentStateDot
                state={sessionDotState(
                  { id: t.id, cli: t.cli, is_agent: t.session.is_agent, last_output_at: t.lastOutputAt },
                  Date.now(),
                  Boolean(attentionSessionIds[t.id]),
                  watchingSessionIds,
                )}
                className="w-2 h-2"
              />
              <ProjectLogo cwd={t.cwd} agent={t.cli} size={16} title={t.cli} />
              {renamingId === t.id ? (
                <input
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => props.onRenameDraftChange(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") props.onCommitRename(t.id);
                    if (e.key === "Escape") props.onCancelRename();
                    e.stopPropagation();
                  }}
                  onBlur={() => props.onCommitRename(t.id)}
                  className="max-w-[26ch] bg-panel border border-accent/40 rounded-sm px-1 py-0 text-[13px] text-text outline-none"
                />
              ) : (
                t.title && <span className="max-w-[26ch] truncate text-faint">{t.title}</span>
              )}
              <span
                role="button"
                tabIndex={-1}
                className="ml-1 p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-accent hover:bg-panel"
                title="Copy session path"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCopyPath(t);
                }}
              >
                <Folder size={10} />
              </span>
              <span
                role="button"
                tabIndex={-1}
                className="ml-1 p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-accent hover:bg-panel"
                title="Copy session command"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCopyCommand(t);
                }}
              >
                <Copy size={10} />
              </span>
              <span
                role="button"
                tabIndex={-1}
                className="p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-accent hover:bg-panel"
                title="Rename tab (double-click)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onStartRename(t);
                }}
              >
                <Pencil size={10} />
              </span>
              <span
                role="button"
                tabIndex={-1}
                className="p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-danger hover:bg-panel"
                title="Kill session… (asks for confirmation)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onKillTab(t.id);
                }}
              >
                <Square size={9} />
              </span>
              <span
                role="button"
                tabIndex={-1}
                className="p-0.5 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-accent hover:bg-panel"
                title="Hide tab (keep process running)"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onHideTab(t.id);
                }}
              >
                <X size={10} />
              </span>
            </button>
          );
        })}
        {active && (
          <div className="relative shrink-0" ref={presetsRef}>
            <div className="flex items-center">
              <button
                className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] border transition-colors ${
                  splitId != null
                    ? "border-accent/50 bg-accent-soft text-accent"
                    : "border-transparent text-muted hover:text-text hover:bg-panel2"
                }`}
                title={
                  splitId != null
                    ? "Back to one terminal"
                    : "Show two terminals side by side (⌥-click a tab to pick the second one)"
                }
                aria-pressed={splitId != null}
                onClick={props.onToggleSplit}
              >
                <Columns2 size={13} />
                {splitId != null ? "Unsplit" : "Split"}
              </button>
              {splitId != null && (
                <button
                  className={`shrink-0 inline-flex items-center px-1 py-1 rounded-sm text-[13px] border transition-colors ${
                    presetsOpen
                      ? "border-accent/50 bg-accent-soft text-accent"
                      : "border-transparent text-faint hover:text-text hover:bg-panel2"
                  }`}
                  title="Split layout presets"
                  onClick={props.onTogglePresets}
                >
                  <ChevronDown size={10} />
                </button>
              )}
            </div>
            {presetsOpen && splitId != null && (
              <div className="absolute left-0 top-full mt-1 z-20 min-w-[180px] card p-1 shadow-lg shadow-black/40">
                <button
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 text-left"
                  onClick={props.onSavePreset}
                >
                  <Plus size={12} className="text-faint" />
                  Save current layout…
                </button>
                {presets.length > 0 && <div className="border-t border-border/60 my-1" />}
                {presets.map((p) => (
                  <div key={p.name} className="flex items-center gap-1 group">
                    <button
                      className="flex-1 flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 text-left truncate"
                      onClick={() => props.onApplyPreset(p)}
                      title={`Apply “${p.name}”`}
                    >
                      <Columns2 size={12} className="text-faint shrink-0" />
                      <span className="truncate">{p.name}</span>
                    </button>
                    <button
                      className="p-1 rounded-sm text-faint opacity-0 group-hover:opacity-100 hover:text-danger hover:bg-panel"
                      title={`Delete preset “${p.name}”`}
                      onClick={() => props.onRemovePreset(p.name)}
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="shrink-0 flex items-center">
        {filterOpen ? (
          <input
            autoFocus
            value={tabFilter}
            onChange={(e) => props.onFilterChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") props.onCloseFilter();
            }}
            onBlur={() => {
              if (!tabFilter) props.onCloseFilter();
            }}
            placeholder="Filter tabs…"
            className="w-32 bg-panel2 border border-border rounded-sm px-2 py-1 text-[13px] text-text placeholder:text-dim outline-none"
          />
        ) : (
          <button
            className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors"
            title="Filter session tabs"
            onClick={props.onOpenFilter}
          >
            <Search size={12} />
          </button>
        )}
      </div>
      <div className="shrink-0">
        <button
          className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel2 border border-transparent hover:border-border transition-colors"
          title={`Command palette (${shortcutLabelFor("palette", shortcutBindings)})`}
          onClick={props.onOpenPalette}
        >
          <span className="text-[12px] text-faint">{shortcutLabelFor("palette", shortcutBindings)}</span>
        </button>
      </div>
      <HistoryMenu
        menuRef={historyRef}
        open={historyOpen}
        busy={busy}
        scopeCwd={scopeCwd}
        history={history}
        onToggle={props.onToggleHistory}
        onResume={props.onResume}
      />
      <NewSessionMenu
        menuRef={menuRef}
        open={menuOpen}
        busy={busy}
        configuredAgent={configuredAgent}
        openWithAgentChoices={openWithAgentChoices}
        shortcutBindings={shortcutBindings}
        onToggle={props.onToggleMenu}
        onSpawn={props.onSpawn}
      />
    </div>
  );
}
