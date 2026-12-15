//! Home → Quick actions: user-pinned commands per project.
//! Each preset is a one-click shell session running `zsh -l -c "<command>"`
//! in the project directory. Stored in terp.db kv (`presets`).
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Play, Plus, Terminal, Trash2 } from "@/shell/icons";
import { api, type CommandPreset, type ProjectInfo } from "@/lib/tauri";
import { useTerp } from "@/store";

const SUGGESTIONS: Record<string, { label: string; command: string }[]> = {
  node: [
    { label: "Dev", command: "npm run dev" },
    { label: "Test", command: "npm test" },
    { label: "Build", command: "npm run build" },
  ],
  rust: [
    { label: "Test", command: "cargo test" },
    { label: "Build", command: "cargo build" },
    { label: "Check", command: "cargo check" },
  ],
  python: [
    { label: "Pytest", command: "pytest" },
    { label: "Ruff", command: "ruff check ." },
  ],
  go: [
    { label: "Test", command: "go test ./..." },
    { label: "Build", command: "go build ./..." },
  ],
  dotnet: [
    { label: "Build", command: "dotnet build" },
    { label: "Test", command: "dotnet test" },
  ],
};

export function HomeQuickActions({ projects }: { projects: ProjectInfo[] }) {
  const { setFocusTab, setFocusSessionId, setMode, pushToast } = useTerp();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["presets"], queryFn: api.listPresets });
  const presets = data ?? [];

  const [project, setProject] = useState("");
  const [label, setLabel] = useState("");
  const [command, setCommand] = useState("");
  const [formOpen, setFormOpen] = useState(false);

  // Default the project select to the first project once projects load.
  useEffect(() => {
    if (!project && projects.length > 0) setProject(projects[0].path);
  }, [projects, project]);

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );
  const selected = projects.find((p) => p.path === project) ?? null;
  const suggestions = selected?.stack ? SUGGESTIONS[selected.stack] ?? [] : [];

  const save = (next: CommandPreset[]) => {
    qc.setQueryData(["presets"], next);
    api.setPresets(next).catch((e) => pushToast(`Could not save presets: ${String(e)}`, "error"));
  };

  const add = (l: string, c: string) => {
    const trimmedLabel = l.trim();
    const trimmedCmd = c.trim();
    if (!project || !trimmedCmd) return;
    const item: CommandPreset = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      project,
      label: trimmedLabel || trimmedCmd,
      command: trimmedCmd,
    };
    save([...presets, item]);
    setLabel("");
    setCommand("");
    setFormOpen(false);
  };

  const run = (preset: CommandPreset) => {
    api
      .spawnAgent("zsh", preset.project, ["-l", "-c", preset.command], `▶ ${preset.label}`)
      .then((id) => {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        setFocusSessionId(id);
        setFocusTab("sessions");
        setMode("focus");
      })
      .catch((e) => pushToast(`Could not run "${preset.label}": ${String(e)}`, "error"));
  };

  return (
    <div>
      {presets.length === 0 ? (
        <p className="text-dim text-[14px]">
          Pin the commands you run all the time (dev server, tests, build). Each one opens as a
          one-click shell session in its project.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {presets.map((p) => {
            const owner = projects.find((x) => x.path === p.project);
            return (
              <li key={p.id} className="flex items-center gap-2 min-w-0">
                <button
                  className="flex items-center gap-2 flex-1 min-w-0 text-left px-2 py-1.5 rounded-sm border border-border hover:border-accent/40 hover:bg-panel2 transition-colors"
                  title={`${p.command}  (in ${p.project})`}
                  onClick={() => run(p)}
                >
                  <Play size={13} className="text-accent shrink-0" />
                  <span className="text-[14px] text-text2 truncate">{p.label}</span>
                  <span className="mono text-[12px] text-faint truncate">{p.command}</span>
                  <span className="ml-auto text-[12.5px] text-dim truncate shrink-0 max-w-[30%]">
                    {owner?.name ?? p.project.split("/").pop()}
                  </span>
                </button>
                <button
                  className="p-1.5 rounded-sm text-faint hover:text-danger shrink-0"
                  title="Remove preset"
                  onClick={() => save(presets.filter((x) => x.id !== p.id))}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Add preset */}
      <div className="mt-3">
        {!formOpen ? (
          <button
            className="inline-flex items-center gap-1.5 text-[13.5px] text-accent hover:underline"
            onClick={() => setFormOpen(true)}
          >
            <Plus size={14} /> Add command
          </button>
        ) : (
          <div className="rounded-sm border border-border bg-panel2/40 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="bg-panel2 border border-border rounded-sm text-[13px] text-muted px-2 py-1.5 hover:border-border-strong outline-none min-w-[160px]"
                value={project}
                onChange={(e) => setProject(e.target.value)}
                title="Project this command runs in"
              >
                {sortedProjects.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                className="bg-input border border-border rounded-sm text-[13px] text-text px-2 py-1.5 outline-none focus:border-accent/50 w-[150px]"
                placeholder="Label (e.g. Test)"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") add(label, command);
                }}
              />
              <input
                className="flex-1 min-w-[180px] bg-input border border-border rounded-sm text-[13px] mono text-text px-2 py-1.5 outline-none focus:border-accent/50"
                placeholder="command, e.g. cargo test"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") add(label, command);
                }}
              />
            </div>
            {suggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-dim">Suggestions:</span>
                {suggestions.map((s) => (
                  <button
                    key={s.label}
                    className="chip !text-[12px] !py-0.5 !px-2 hover:border-accent/40 hover:text-accent"
                    onClick={() => {
                      setLabel(s.label);
                      setCommand(s.command);
                    }}
                  >
                    {s.label}: <span className="mono">{s.command}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
                disabled={!project || !command.trim()}
                onClick={() => add(label, command)}
              >
                <Terminal size={13} /> Pin command
              </button>
              <button
                className="btn-ghost inline-flex items-center gap-1"
                onClick={() => {
                  setFormOpen(false);
                  setLabel("");
                  setCommand("");
                }}
              >
                Cancel <ChevronDown size={12} className="rotate-90 text-faint" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
