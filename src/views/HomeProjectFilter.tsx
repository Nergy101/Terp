//! Filter + sort bar for the project lists on Home (shared by Folders and Bookmarked).
import { X } from "@/shell/icons";
import { DEFAULT_PROJECT_VIEW, isFiltering, type ProjectView } from "@/lib/projectView";

const CHIP = "px-2 h-7 rounded-sm border text-[12.5px] transition-colors";
const chipClass = (on: boolean) =>
  `${CHIP} ${on ? "border-accent/50 bg-accent-soft text-accent" : "border-border text-muted hover:text-text hover:border-border-strong"}`;

export function ProjectFilterBar({
  view,
  onChange,
}: {
  view: ProjectView;
  onChange: (view: ProjectView) => void;
}) {
  const set = (patch: Partial<ProjectView>) => onChange({ ...view, ...patch });
  return (
    <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
      <div className="relative flex-1 min-w-[160px] max-w-[320px]">
        <input
          className="w-full h-7 pl-2 pr-7 rounded-sm border border-border bg-panel2 text-[13px] text-text outline-none focus:border-accent/60"
          placeholder="Filter by name, stack or branch…"
          value={view.query}
          onChange={(e) => set({ query: e.target.value })}
        />
        {view.query && (
          <button
            className="absolute right-1.5 top-1.5 text-faint hover:text-text"
            title="Clear the search"
            onClick={() => set({ query: "" })}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <button
        className={chipClass(view.dirtyOnly)}
        aria-pressed={view.dirtyOnly}
        title="Only projects with uncommitted changes"
        onClick={() => set({ dirtyOnly: !view.dirtyOnly })}
      >
        Dirty
      </button>
      <button
        className={chipClass(view.behindOnly)}
        aria-pressed={view.behindOnly}
        title="Only projects behind their upstream"
        onClick={() => set({ behindOnly: !view.behindOnly })}
      >
        Behind
      </button>
      <label
        className={`${CHIP} inline-flex items-center gap-1.5 cursor-pointer ${view.showWorktrees ? "border-accent/50 bg-accent-soft text-accent" : "border-border text-muted hover:text-text"}`}
        title="Also list linked git worktrees"
      >
        <input
          type="checkbox"
          className="accent-[var(--accent)]"
          checked={view.showWorktrees}
          onChange={(e) => set({ showWorktrees: e.target.checked })}
        />
        Worktrees
      </label>
      <select
        className={`${CHIP} bg-panel2 border-border text-muted`}
        value={view.sort}
        title="Order of the projects in each folder"
        onChange={(e) => set({ sort: e.target.value as ProjectView["sort"] })}
      >
        <option value="recent">Recently changed</option>
        <option value="name">Name</option>
      </select>
      {isFiltering(view) && (
        <button
          className="text-[12.5px] text-accent hover:underline"
          onClick={() => onChange({ ...DEFAULT_PROJECT_VIEW, sort: view.sort })}
        >
          Reset filters
        </button>
      )}
    </div>
  );
}
