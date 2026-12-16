//! Center tabs for Focus: Settings / Plan / Sessions / Diff / Board.
import { useTerp } from "@/store";
import { Checklist, FileDiff, Kanban, Settings, SquareTerminal } from "@/shell/icons";

const TABS = [
  { id: "settings", label: "Settings", icon: Settings },
  { id: "plan", label: "Plan", icon: Checklist },
  { id: "sessions", label: "Sessions", icon: SquareTerminal },
  { id: "diff", label: "Diff", icon: FileDiff },
  { id: "board", label: "Board", icon: Kanban },
] as const;

export function Tabs() {
  const { focusTab, setFocusTab } = useTerp();
  return (
    <div className="flex items-center gap-0 border-b border-border bg-panel/60 px-2 h-10 shrink-0 overflow-x-auto overflow-y-hidden">
      {TABS.map((t) => (
        <button
          key={t.id}
          className={`px-4 h-full shrink-0 flex items-center gap-1.5 text-[14.5px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            focusTab === t.id
              ? "border-accent-strong text-text bg-panel2"
              : "border-transparent text-faint hover:text-muted"
          }`}
          onClick={() => setFocusTab(t.id)}
        >
          <t.icon size={15} className="shrink-0" />
          {t.label}
        </button>
      ))}
    </div>
  );
}
