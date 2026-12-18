//! Home → Quick actions: pinned shell commands and agent prompts, for one project or a whole folder.
//! A command opens as a shell session (`zsh -l -c …`); for a whole folder it runs in every project of
//! that folder, one after another. A prompt starts the chosen agent CLI with the text as its prompt.
//! Stored in terp.db kv (`presets`).
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Folder, Pencil, Play, Plus, Sparkles, Trash2 } from "@/shell/icons";
import { AgentLogo } from "@/shell/AgentLogo";
import { api, trackEvent, type CommandPreset, type ProjectInfo } from "@/lib/tauri";
import { availableAgents, useAgentDetection } from "@/lib/agentDetection";
import { agentForRoot } from "@/lib/agents";
import {
  folderCommandScript,
  folderOptions,
  kindOf,
  promptFor,
  scopeOf,
  shortPath,
  type FolderOption,
} from "@/lib/quickActions";
import { useTerp } from "@/store";
import { QuickActionForm, draftFromPreset, emptyDraft, type QuickActionDraft } from "@/views/QuickActionForm";

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function presetFromDraft(d: QuickActionDraft, id: string): CommandPreset {
  const text = d.text.trim();
  return {
    id,
    project: d.target,
    label: d.label.trim() || text.slice(0, 40),
    command: text,
    kind: d.kind,
    scope: d.scope,
    agent: d.kind === "prompt" && d.agent ? d.agent : null,
  };
}

export function HomeQuickActions({ projects }: { projects: ProjectInfo[] }) {
  const { setFocusTab, setFocusSessionId, setMode, pushToast } = useTerp();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["presets"], queryFn: api.listPresets });
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: detectedAgents } = useAgentDetection();
  const presets = data ?? [];
  const folders = useMemo(() => folderOptions(projects), [projects]);
  const agents = availableAgents(cfg, detectedAgents);

  /** `null` = form closed; `""` = adding; otherwise the id being edited. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const firstProject = projects[0]?.path ?? "";

  const save = (next: CommandPreset[]) => {
    qc.setQueryData(["presets"], next);
    api.setPresets(next).catch((e) => pushToast(`Could not save quick actions: ${String(e)}`, "error"));
  };

  const folderOf = (preset: CommandPreset): FolderOption | undefined =>
    scopeOf(preset) === "folder" ? folders.find((f) => f.root === preset.project) : undefined;

  const openSession = (id: number) => {
    qc.invalidateQueries({ queryKey: ["sessions"] });
    setFocusSessionId(id);
    setFocusTab("sessions");
    setMode("focus");
  };

  const run = (preset: CommandPreset) => {
    const folder = folderOf(preset);
    if (scopeOf(preset) === "folder" && !folder) {
      pushToast(`"${preset.label}": no projects found in ${shortPath(preset.project)}`, "error");
      return;
    }
    trackEvent("quick_action_run", { action: preset.label, kind: kindOf(preset) });
    const started =
      kindOf(preset) === "prompt"
        ? api
            .runAgentPrompt(
              preset.project,
              promptFor(preset, folder),
              preset.agent ?? undefined,
              preset.label,
            )
            .then((r) => r.session_id)
        : api.spawnAgent(
            "zsh",
            preset.project,
            ["-l", "-c", folder ? folderCommandScript(preset.command, folder.projects) : preset.command],
            `▶ ${preset.label}`,
          );
    started
      .then(openSession)
      .catch((e) => pushToast(`Could not run "${preset.label}": ${String(e)}`, "error"));
  };

  const onSave = (draft: QuickActionDraft) => {
    const item = presetFromDraft(draft, editingId || newId());
    save(editingId ? presets.map((p) => (p.id === editingId ? item : p)) : [...presets, item]);
    setEditingId(null);
  };

  const editing = editingId !== null ? presets.find((p) => p.id === editingId) : undefined;

  const subtitle = (p: CommandPreset) => {
    const folder = scopeOf(p) === "folder";
    const name = folder
      ? shortPath(p.project)
      : (projects.find((x) => x.path === p.project)?.name ?? p.project.split("/").pop());
    return folder ? `${name} · all projects` : name;
  };

  return (
    <div>
      {presets.length === 0 && editingId === null ? (
        <p className="text-dim text-[14px]">
          Pin what you do all the time: a shell command, or a prompt for an agent CLI. Aim it at one project
          or at a whole folder, and run it in one click.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {presets.map((p) => {
            const prompt = kindOf(p) === "prompt";
            const agent =
              p.agent ||
              agentForRoot(cfg, folderOf(p)?.root ?? projects.find((x) => x.path === p.project)?.root ?? "");
            return (
              <li key={p.id} className="flex items-center gap-2 min-w-0">
                <button
                  className="flex items-center gap-2 flex-1 min-w-0 text-left px-2 py-1.5 rounded-sm border border-border hover:border-accent/40 hover:bg-panel2 transition-colors"
                  title={`${p.command}\n(in ${p.project}${scopeOf(p) === "folder" ? ", every project" : ""})`}
                  onClick={() => run(p)}
                >
                  {prompt ? (
                    <Sparkles size={13} className="text-accent shrink-0" />
                  ) : (
                    <Play size={13} className="text-accent shrink-0" />
                  )}
                  <span className="text-[14px] text-text2 truncate">{p.label}</span>
                  <span className={`text-[12px] text-faint truncate ${prompt ? "" : "mono"}`}>
                    {p.command}
                  </span>
                  <span className="ml-auto flex items-center gap-1.5 text-[12.5px] text-dim shrink-0 max-w-[40%]">
                    {prompt && agent && <AgentLogo agent={agent} size={13} />}
                    {scopeOf(p) === "folder" && <Folder size={12} />}
                    <span className="truncate">{subtitle(p)}</span>
                  </span>
                </button>
                <button
                  className="p-1.5 rounded-sm text-faint hover:text-text shrink-0"
                  title="Edit"
                  onClick={() => setEditingId(p.id)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="p-1.5 rounded-sm text-faint hover:text-danger shrink-0"
                  title="Remove"
                  onClick={() => save(presets.filter((x) => x.id !== p.id))}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3">
        {editingId === null ? (
          <button
            className="inline-flex items-center gap-1.5 text-[13.5px] text-accent hover:underline disabled:opacity-50"
            disabled={projects.length === 0}
            onClick={() => setEditingId("")}
          >
            <Plus size={14} /> Add quick action
          </button>
        ) : (
          <QuickActionForm
            key={editingId}
            projects={projects}
            folders={folders}
            agents={agents}
            initial={editing ? draftFromPreset(editing) : emptyDraft(firstProject)}
            editing={Boolean(editing)}
            onSave={onSave}
            onRunOnce={(d) => run(presetFromDraft(d, "once"))}
            onCancel={() => setEditingId(null)}
          />
        )}
      </div>
    </div>
  );
}
