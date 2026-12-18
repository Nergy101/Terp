//! "Add directory…" button — opens the native folder picker and registers the
//! picked directory as a workspace root. Falls back to a paste-path input if
//! the native dialog errors. Errors are shown inline, never swallowed.
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderPlus, X } from "@/shell/icons";
import { api } from "@/lib/tauri";
import { rescanAndRefresh } from "@/lib/rootsRefresh";
import { PathSuggestions } from "@/shell/PathSuggestions";
import { usePathCompletion } from "@/shell/usePathCompletion";

export function AddRootButton({
  className = "",
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const [showInput, setShowInput] = useState(false);
  const [pathInput, setPathInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const completion = usePathCompletion({ value: pathInput, setValue: setPathInput, dirsOnly: true });

  const addRoot = async (path: string) => {
    setErr(null);
    try {
      await api.setRoot(path, null, null);
      await rescanAndRefresh(qc);
      setShowInput(false);
      setPathInput("");
    } catch (e) {
      setErr(String(e));
    }
  };

  const onClick = async () => {
    setErr(null);
    try {
      const picked = await open({ directory: true, multiple: false, title: "Add workspace root" });
      if (typeof picked === "string" && picked.length > 0) {
        await addRoot(picked);
      }
    } catch (e) {
      setErr(String(e));
      setShowInput(true);
    }
  };

  return (
    <span className={`inline-flex items-center gap-1.5 min-w-0 max-w-full ${className}`}>
      {showInput && (
        <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
          <span className="relative inline-flex min-w-0 flex-1 sm:flex-none">
            <input
              ref={inputRef}
              autoFocus
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              onKeyDown={(e) => {
                completion.onKeyDown(e);
                if (e.key === "Enter" && pathInput.trim()) addRoot(pathInput.trim());
              }}
              placeholder="/path/to/projects  (Tab completes)"
              className="w-32 min-w-0 flex-1 sm:w-56 sm:flex-none bg-input border border-border rounded-sm px-2 py-1 mono text-[13px] text-text outline-none focus:border-accent/50"
            />
            <PathSuggestions
              suggestions={completion.suggestions}
              onPick={(item) => completion.pick(inputRef.current, item)}
            />
          </span>
          <button
            className="btn-primary !py-0.5"
            onClick={() => pathInput.trim() && addRoot(pathInput.trim())}
          >
            Add
          </button>
          <button className="text-faint hover:text-text p-0.5" onClick={() => setShowInput(false)}>
            <X size={11} />
          </button>
        </span>
      )}
      {compact ? (
        <button
          className="p-1 rounded-sm text-faint hover:text-accent hover:bg-accent-soft transition-colors"
          title="Add workspace directory…"
          onClick={onClick}
        >
          <FolderPlus size={13} />
        </button>
      ) : (
        <button className="btn-primary inline-flex items-center gap-1.5" onClick={onClick}>
          <FolderPlus size={13} /> Add directory…
        </button>
      )}
      {err && (
        <span className="text-danger text-[12.5px] max-w-[220px] truncate" title={err}>
          {err}
        </span>
      )}
    </span>
  );
}
