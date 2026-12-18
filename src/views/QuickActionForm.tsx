//! The "add / edit" form of Home → Quick actions: a shell command or an agent prompt,
//! aimed at one project or at a whole folder.
import { useState } from "react";
import { Play, Plus, Terminal } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentDisplayName } from "@/lib/agentCatalog";
import type { CommandPreset, ProjectInfo } from "@/lib/tauri";
import {
  commandSuggestions,
  PROMPT_SUGGESTIONS,
  scopeOf,
  kindOf,
  type ActionKind,
  type ActionScope,
  type FolderOption,
} from "@/lib/quickActions";

export interface QuickActionDraft {
  kind: ActionKind;
  scope: ActionScope;
  /** Project path, or folder root path when scope is "folder". */
  target: string;
  label: string;
  /** Command or prompt text. */
  text: string;
  /** Agent CLI for prompts; "" = the folder's configured agent. */
  agent: string;
}

export function draftFromPreset(p: CommandPreset): QuickActionDraft {
  return {
    kind: kindOf(p),
    scope: scopeOf(p),
    target: p.project,
    label: p.label,
    text: p.command,
    agent: p.agent ?? "",
  };
}

export function emptyDraft(target: string): QuickActionDraft {
  return { kind: "command", scope: "project", target, label: "", text: "", agent: "" };
}

const fieldCls =
  "bg-input border border-border rounded-sm text-[13px] text-text px-2 py-1.5 outline-none focus:border-accent/50";
const selectCls =
  "bg-panel2 border border-border rounded-sm text-[13px] text-muted px-2 py-1.5 hover:border-border-strong outline-none";

function Segment<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-sm border border-border overflow-hidden">
      {options.map(([id, label]) => (
        <button
          key={id}
          aria-pressed={value === id}
          className={`px-2.5 py-1 text-[13px] transition-colors ${
            value === id ? "bg-accent-soft text-accent" : "text-muted hover:text-text"
          }`}
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function QuickActionForm({
  projects,
  folders,
  agents,
  initial,
  editing,
  onSave,
  onRunOnce,
  onCancel,
}: {
  projects: ProjectInfo[];
  folders: FolderOption[];
  agents: string[];
  initial: QuickActionDraft;
  /** True when changing an existing action rather than adding one. */
  editing: boolean;
  onSave: (draft: QuickActionDraft) => void;
  onRunOnce: (draft: QuickActionDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<QuickActionDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const valid = draft.target !== "" && draft.text.trim() !== "";
  const project = projects.find((p) => p.path === draft.target) ?? null;
  const suggestions = draft.kind === "prompt" ? PROMPT_SUGGESTIONS : commandSuggestions(draft.scope, project);

  const sortedProjects = [...projects].sort((a, b) => a.name.localeCompare(b.name));
  const targetValue = `${draft.scope}:${draft.target}`;
  const onTarget = (value: string) => {
    const [scope, ...rest] = value.split(":");
    set({ scope: scope as ActionScope, target: rest.join(":") });
  };

  return (
    <div className="rounded-sm border border-border bg-panel2/40 p-2.5 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Segment
          value={draft.kind}
          options={[
            ["command", "Command"],
            ["prompt", "Agent prompt"],
          ]}
          onChange={(kind) => set({ kind, text: "" })}
        />
        <select
          className={`${selectCls} min-w-[180px]`}
          value={targetValue}
          onChange={(e) => onTarget(e.target.value)}
          title="Where this runs: one project, or every project in a folder"
        >
          <optgroup label="Whole folder">
            {folders.map((f) => (
              <option key={f.root} value={`folder:${f.root}`}>
                {f.label} ({f.projects.length} projects)
              </option>
            ))}
          </optgroup>
          <optgroup label="Project">
            {sortedProjects.map((p) => (
              <option key={p.path} value={`project:${p.path}`}>
                {p.name}
              </option>
            ))}
          </optgroup>
        </select>
        {draft.kind === "prompt" && (
          <span className="inline-flex items-center gap-1.5">
            {draft.agent && <AgentLogo agent={draft.agent} size={14} />}
            <select
              className={selectCls}
              value={draft.agent}
              onChange={(e) => set({ agent: e.target.value })}
              title="Agent CLI that gets the prompt"
            >
              <option value="">Folder's agent</option>
              {draft.agent && !agents.includes(draft.agent) && (
                <option value={draft.agent} disabled>
                  {draft.agent} (not detected)
                </option>
              )}
              {agents.map((a) => (
                <option key={a} value={a}>
                  {agentDisplayName(a)}
                </option>
              ))}
            </select>
          </span>
        )}
        <input
          className={`${fieldCls} w-[150px]`}
          placeholder="Label (e.g. Test)"
          value={draft.label}
          onChange={(e) => set({ label: e.target.value })}
        />
      </div>

      {draft.kind === "prompt" ? (
        <textarea
          className={`${fieldCls} w-full min-h-[84px] resize-y`}
          placeholder={
            draft.scope === "folder"
              ? "What should the agent do across this folder? It gets the list of projects as context."
              : "What should the agent do in this project?"
          }
          value={draft.text}
          onChange={(e) => set({ text: e.target.value })}
        />
      ) : (
        <input
          className={`${fieldCls} w-full mono`}
          placeholder={
            draft.scope === "folder"
              ? "command to run in every project, e.g. git pull --ff-only"
              : "command, e.g. cargo test"
          }
          value={draft.text}
          onChange={(e) => set({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && valid) onSave(draft);
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] text-dim">Suggestions:</span>
        {suggestions.map((s) => (
          <button
            key={s.label}
            className="chip !text-[12px] !py-0.5 !px-2 hover:border-accent/40 hover:text-accent"
            title={s.text}
            onClick={() => set({ label: s.label, text: s.text })}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
          disabled={!valid}
          onClick={() => onSave(draft)}
        >
          {draft.kind === "prompt" ? <Plus size={13} /> : <Terminal size={13} />}{" "}
          {editing ? "Save changes" : "Pin it"}
        </button>
        <button
          className="btn-ghost inline-flex items-center gap-1.5 disabled:opacity-50"
          disabled={!valid}
          onClick={() => onRunOnce(draft)}
          title="Run now without pinning"
        >
          <Play size={12} /> Run once
        </button>
        <button className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
