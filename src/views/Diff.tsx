//! Diff tab — working-tree + branch diff for the selected project.
//! Left: changed files (status letter, +/- counts); right: unified hunks of
//! the selected file, colored by add/del/context.
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileDiff as FileDiffIcon, GitCompare, RefreshCw } from "@/shell/icons";
import { api, type DiffFile } from "@/lib/tauri";
import { useTerp } from "@/store";
import { Spinner } from "@/shell/BentoCard";
import { EmptyState } from "@/shell/EmptyState";

const STATUS_META: Record<string, { letter: string; cls: string; label: string }> = {
  added: { letter: "A", cls: "text-ok", label: "added" },
  modified: { letter: "M", cls: "text-warn", label: "modified" },
  deleted: { letter: "D", cls: "text-danger", label: "deleted" },
  renamed: { letter: "R", cls: "text-accent", label: "renamed" },
  copied: { letter: "C", cls: "text-accent", label: "copied" },
  untracked: { letter: "?", cls: "text-ok", label: "untracked" },
  conflicted: { letter: "!", cls: "text-danger", label: "conflicted" },
  typechange: { letter: "T", cls: "text-faint", label: "typechange" },
};

function statusMeta(s: string) {
  return STATUS_META[s] ?? { letter: "M", cls: "text-warn", label: s };
}

function HunkLines({ hunk }: { hunk: { header: string; lines: string[] } }) {
  return (
    <div className="border border-border/70 rounded-sm overflow-hidden mb-2">
      <div className="px-2 py-1 bg-panel2/70 mono text-[12.5px] text-accent">{hunk.header}</div>
      <div className="overflow-x-auto">
        {hunk.lines.map((l, i) => {
          const cls = l.startsWith("+")
            ? "text-ok bg-ok/10"
            : l.startsWith("-")
              ? "text-danger bg-danger/10"
              : l.startsWith("\\")
                ? "text-faint"
                : "text-muted";
          return (
            <div key={i} className={`mono text-[13px] leading-[1.45] px-2 whitespace-pre ${cls}`}>
              {l || " "}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Diff tab body for an explicit directory (selected project, or a workflow race lane). */
export function DiffInner({ cwd }: { cwd: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [baseOverride, setBaseOverride] = useState<string | null>(null);

  const {
    data: diff,
    isLoading,
    isFetching,
    refetch,
    error,
  } = useQuery({
    queryKey: ["diff", cwd, baseOverride],
    queryFn: () => api.repoDiff(cwd!, baseOverride ?? undefined),
    enabled: !!cwd,
    refetchInterval: 5000,
  });

  const files: DiffFile[] = useMemo(() => diff?.files ?? [], [diff?.files]);
  // Keep the selection valid as the file list changes.
  useEffect(() => {
    if (selected && files.some((f) => f.path === selected)) return;
    setSelected(files[0]?.path ?? null);
  }, [files, selected]);

  // Reset base override / selection when switching projects.
  useEffect(() => {
    setSelected(null);
    setBaseOverride(null);
  }, [cwd]);

  const rev = diff?.base_sha ?? "HEAD";
  const selectedFile = useMemo(() => files.find((f) => f.path === selected) ?? null, [files, selected]);

  const { data: fileDiff, isLoading: fileLoading } = useQuery({
    queryKey: ["fileDiff", cwd, selected, rev],
    queryFn: () => api.fileDiff(cwd!, selected!, rev),
    enabled: !!cwd && !!selected,
  });

  if (!cwd) {
    return (
      <div className="h-full flex items-center justify-center p-4">
        <EmptyState>Select a project to see its diff.</EmptyState>
      </div>
    );
  }

  const totalAdd = files.reduce((a, f) => a + f.additions, 0);
  const totalDel = files.reduce((a, f) => a + f.deletions, 0);

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header strip */}
      <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-border text-[13px] shrink-0">
        <GitCompare size={12} className="text-accent" />
        <span className="text-faint">base</span>
        <select
          className="bg-panel2 border border-border rounded-sm text-[12.5px] text-muted px-1.5 py-0.5 outline-none hover:border-border-strong"
          value={baseOverride ?? ""}
          onChange={(e) => setBaseOverride(e.target.value || null)}
          title="Diff base — merge-base with a mainline branch, or HEAD for the working tree"
        >
          <option value="">{diff?.base ?? "auto"}</option>
          <option value="HEAD">HEAD (working tree)</option>
          <option value="origin/main">origin/main</option>
          <option value="origin/master">origin/master</option>
          <option value="main">main</option>
          <option value="master">master</option>
        </select>
        <span className="text-faint">
          {files.length} {files.length === 1 ? "file" : "files"}
        </span>
        <span className="text-ok">+{totalAdd}</span>
        <span className="text-danger">-{totalDel}</span>
        <button
          className="ml-auto inline-flex items-center gap-1 text-faint hover:text-text"
          onClick={() => refetch()}
          title="Refresh"
        >
          {isFetching ? <Spinner size={11} /> : <RefreshCw size={11} />}
          <span className="text-[12.5px]">refresh</span>
        </button>
      </div>

      {isLoading ? (
        <div className="flex-1 p-4 space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-2.5 rounded bg-panel2 animate-pulse"
              style={{ width: `${88 - (i % 4) * 12}%` }}
            />
          ))}
        </div>
      ) : error ? (
        <div className="p-3 text-danger text-[13.5px]">{String(error)}</div>
      ) : files.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-4">
          <EmptyState>
            No changes{diff?.base && diff.base !== "HEAD" ? ` against ${diff.base}` : ""} — working tree is
            clean.
          </EmptyState>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 min-[700px]:grid-cols-[minmax(180px,260px)_minmax(0,1fr)]">
          {/* File list */}
          <div className="border-b min-[700px]:border-b-0 min-[700px]:border-r border-border overflow-y-auto min-h-0">
            {files.map((f) => {
              const m = statusMeta(f.status);
              const active = f.path === selected;
              return (
                <button
                  key={f.path}
                  className={`w-full flex items-center gap-1.5 px-2 py-1 text-left text-[13px] transition-colors ${
                    active ? "bg-panel2 text-text" : "text-muted hover:bg-panel2/50 hover:text-text"
                  }`}
                  title={`${m.label}: ${f.path}${f.old_path ? ` (was ${f.old_path})` : ""}`}
                  onClick={() => setSelected(f.path)}
                >
                  <span className={`mono text-[12px] w-3 shrink-0 ${m.cls}`}>{m.letter}</span>
                  <span className="mono truncate flex-1 min-w-0">{f.path}</span>
                  <span className="mono text-[12px] text-ok shrink-0">
                    {f.additions ? `+${f.additions}` : ""}
                  </span>
                  <span className="mono text-[12px] text-danger shrink-0">
                    {f.deletions ? `-${f.deletions}` : ""}
                  </span>
                </button>
              );
            })}
          </div>

          {/* File diff */}
          <div className="overflow-y-auto min-h-0 p-2.5">
            {selectedFile ? (
              <>
                <div className="flex items-center gap-1.5 mb-2 text-[13px]">
                  <FileDiffIcon size={12} className="text-faint" />
                  <span className="mono text-text2 truncate">{selectedFile.path}</span>
                  {selectedFile.old_path && (
                    <span className="mono text-faint text-[12.5px]">← {selectedFile.old_path}</span>
                  )}
                  <span className={`chip !py-0 ${statusMeta(selectedFile.status).cls}`}>
                    {statusMeta(selectedFile.status).label}
                  </span>
                </div>
                {fileLoading ? (
                  <div className="flex items-center gap-2 text-dim text-[13px]">
                    <Spinner size={11} /> Loading…
                  </div>
                ) : fileDiff && fileDiff.hunks.length > 0 ? (
                  fileDiff.hunks.map((h, i) => <HunkLines key={i} hunk={h} />)
                ) : (
                  <div className="text-dim text-[13px]">
                    No textual changes (binary, mode-only, or empty).
                  </div>
                )}
              </>
            ) : (
              <div className="text-dim text-[13px]">Select a file.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function Diff() {
  const { selectedProject, selectedRoot } = useTerp();
  if (!selectedProject) {
    return (
      <div className="h-full flex items-center justify-center p-4">
        <EmptyState>
          {selectedRoot
            ? "This is a folder root — pick a project in the sidebar to see its diff."
            : "Select a project to see its diff."}
        </EmptyState>
      </div>
    );
  }
  return <DiffInner cwd={selectedProject.path} />;
}
