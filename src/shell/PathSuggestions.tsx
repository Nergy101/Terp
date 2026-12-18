//! Dropdown of path matches shown under a field while Tab-completing.
import { File, Folder } from "@/shell/icons";
import type { PathCompletion } from "@/lib/tauri";
import type { Suggestions } from "@/shell/usePathCompletion";

export function PathSuggestions({
  suggestions,
  onPick,
}: {
  suggestions: Suggestions | null;
  onPick: (item: PathCompletion) => void;
}) {
  if (!suggestions) return null;
  return (
    <ul
      role="listbox"
      className="absolute left-0 top-full mt-1 z-50 min-w-[220px] max-w-[420px] max-h-[240px] overflow-y-auto rounded-md border border-border-strong bg-panel2 shadow-lg shadow-black/40 py-1"
    >
      {suggestions.items.map((item, i) => (
        <li key={item.completion} role="option" aria-selected={i === suggestions.index}>
          <button
            type="button"
            // mousedown, not click: the field must not lose focus (and with it the list) first.
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(item);
            }}
            className={`w-full flex items-center gap-2 px-2.5 py-1 text-left mono text-[13px] ${
              i === suggestions.index ? "bg-accent-soft text-accent" : "text-text2 hover:bg-panel"
            }`}
          >
            {item.is_dir ? (
              <Folder size={13} className="text-accent shrink-0" />
            ) : (
              <File size={13} className="text-faint shrink-0" />
            )}
            <span className="truncate">
              {item.name}
              {item.is_dir ? "/" : ""}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
