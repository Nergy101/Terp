import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderPlus, X } from "@/shell/icons";
import { api, type TerpConfig } from "@/lib/tauri";
import { rescanAndRefresh } from "@/lib/rootsRefresh";

function selectedPaths(value: string | string[] | null | undefined): string[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).filter((path) => path.trim().length > 0);
}

/** First-run workspace setup. Existing configs without the flag never see it. */
export function WorkspaceOnboarding() {
  const qc = useQueryClient();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const [folders, setFolders] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (finished || cfg?.onboarding_completed !== false) return null;

  const finish = async (paths: string[]) => {
    setBusy(true);
    setError(null);
    try {
      await api.completeOnboarding(paths);
      qc.setQueryData<TerpConfig>(["config"], (old) =>
        old
          ? {
              ...old,
              onboarding_completed: true,
              tutorial_completed: paths.length === 0 ? true : (old.tutorial_completed ?? false),
            }
          : old,
      );
      setFinished(true);
      await rescanAndRefresh(qc);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickFolders = async () => {
    setError(null);
    try {
      const picked = await open({
        directory: true,
        multiple: true,
        title: "Choose workspace folders",
      });
      const paths = selectedPaths(picked);
      if (paths.length > 0) {
        setFolders((current) =>
          [...current, ...paths].filter((path, index, all) => all.indexOf(path) === index),
        );
      }
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-[color:var(--overlay)] flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-onboarding-title"
        className="w-[520px] max-w-full bg-panel border border-border-strong rounded-[10px] shadow-overlay overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border">
          <div>
            <div className="text-[12px] uppercase tracking-[0.08em] text-faint font-semibold">
              Welcome to Terp
            </div>
            <h2 id="workspace-onboarding-title" className="mt-1 text-[18px] font-semibold text-text">
              Choose your workspace folders
            </h2>
          </div>
          <button
            type="button"
            className="text-faint hover:text-text p-1 shrink-0"
            title="Skip folder setup"
            aria-label="Skip folder setup"
            disabled={busy}
            onClick={() => void finish([])}
          >
            <X size={14} />
          </button>
        </div>
        <div className="p-5">
          <p className="text-[13.5px] leading-relaxed text-dim">
            Pick one or more folders that contain your git projects. You can add or change them later in
            Settings.
          </p>

          {folders.length > 0 && (
            <ul className="mt-4 space-y-1.5" aria-label="Selected workspace folders">
              {folders.map((folder) => (
                <li
                  key={folder}
                  className="flex items-center gap-2 rounded-sm border border-border bg-panel2/40 px-2.5 py-2"
                >
                  <FolderPlus size={13} className="text-faint shrink-0" />
                  <span className="mono text-[12.5px] text-text2 truncate flex-1" title={folder}>
                    {folder}
                  </span>
                  <button
                    type="button"
                    className="text-faint hover:text-danger p-0.5 shrink-0"
                    title={`Remove ${folder}`}
                    aria-label={`Remove ${folder}`}
                    onClick={() => setFolders((current) => current.filter((path) => path !== folder))}
                  >
                    <X size={11} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <p role="alert" className="mt-4 text-[12.5px] text-danger break-words">
              {error}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-primary inline-flex items-center gap-1.5"
              disabled={busy}
              onClick={() => void pickFolders()}
            >
              <FolderPlus size={14} />
              {folders.length > 0 ? "Add more folders…" : "Choose folders…"}
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={busy || folders.length === 0}
              onClick={() => void finish(folders)}
            >
              Start with selected folders
            </button>
            <button
              type="button"
              className="btn-ghost ml-auto"
              disabled={busy}
              onClick={() => void finish([])}
            >
              Skip for now
            </button>
          </div>
          <p className="mt-3 text-[12px] text-faint">
            Skipping leaves your workspace empty. You can add folders anytime.
          </p>
        </div>
      </div>
    </div>
  );
}
