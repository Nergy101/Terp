//! Focus — 3-pane workbench: [Navigator / Sessions] | Tabs+content | ContextPanel.
import { Navigator } from "@/shell/Navigator";
import { SessionsSidebar } from "@/shell/SessionsSidebar";
import { ResizeHandle } from "@/shell/ResizeHandle";
import { Tabs } from "@/shell/Tabs";
import { ContextPanel } from "@/shell/ContextPanel";
import { Plan } from "@/views/Plan";
import { ProjectSettings } from "@/views/ProjectSettings";
import { Sessions } from "@/views/Sessions";
import { Diff } from "@/views/Diff";
import { Board } from "@/views/Board";
import { useTerp } from "@/store";

function CenterPane() {
  const { focusTab } = useTerp();

  return (
    <div className="h-full flex flex-col bg-bg min-w-0">
      <Tabs />
      {focusTab === "settings" ? (
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 text-[14px]">
          <ProjectSettings />
        </div>
      ) : focusTab === "sessions" ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <Sessions />
        </div>
      ) : focusTab === "diff" ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <Diff />
        </div>
      ) : focusTab === "board" ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <Board />
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 text-[14px]">
          <Plan />
        </div>
      )}
    </div>
  );
}

export function Focus() {
  const { navWidth, setNavWidth } = useTerp();
  // The sidebar width is user-set (drag its right edge); it is handed to the grid as a CSS variable
  // so the responsive breakpoints below keep working.
  const gridCls =
    "min-[560px]:grid-cols-[var(--nav-w)_minmax(0,1fr)] min-[900px]:grid-cols-[var(--nav-w)_minmax(0,1fr)_clamp(170px,18vw,300px)]";
  return (
    <div
      className={`h-full grid min-w-0 min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)] ${gridCls}`}
      style={{ "--nav-w": `${navWidth}px` } as React.CSSProperties}
    >
      {/* Left sidebar, split in the middle: folders & projects above, running sessions below. */}
      <div className="relative border-r border-border bg-panel/40 h-full min-w-0 min-h-0 hidden min-[560px]:flex flex-col">
        {/* Each half is its own positioning box: its content can never push the pane taller than the half. */}
        <div className="flex-1 basis-0 min-h-0 relative">
          <div className="absolute inset-0 overflow-hidden">
            <Navigator />
          </div>
        </div>
        <div className="flex-1 basis-0 min-h-0 relative border-t-2 border-border-strong">
          <div className="absolute inset-0 overflow-hidden">
            <SessionsSidebar />
          </div>
        </div>
        <ResizeHandle width={navWidth} onResize={setNavWidth} />
      </div>
      <div className="min-w-0 min-h-0 overflow-hidden">
        <CenterPane />
      </div>
      <div className="border-l border-border bg-panel/40 h-full overflow-hidden min-w-0 hidden min-[900px]:block">
        <ContextPanel />
      </div>
    </div>
  );
}
