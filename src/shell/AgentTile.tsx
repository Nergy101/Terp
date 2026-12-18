//! The big square on the left of a project / folder card: the agent that works there.
//! Clicking it starts a new session with that agent. Right-clicking offers another agent.
//! It sits inside a card that is itself a button, so it is a span with role=button.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentDisplayName, DEFAULT_AGENTS } from "@/lib/agentCatalog";

interface MenuPosition {
  x: number;
  y: number;
}

/** Keep the menu inside the viewport instead of clipping it at the card edge. */
function menuPosition(pos: MenuPosition) {
  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 768 : window.innerHeight;
  return {
    left: Math.max(8, Math.min(pos.x, viewportWidth - 248)),
    top: Math.max(8, Math.min(pos.y, viewportHeight - 328)),
  };
}

export function AgentTile({
  agent,
  title,
  onStart,
  agents,
}: {
  agent: string | null;
  title: string;
  /** Start a new agent session; omit for a plain, non-clickable tile. */
  onStart?: (agent?: string) => void;
  /** Agent choices for the right-click menu; defaults to the built-in catalog. */
  agents?: readonly string[];
}) {
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuPos) return;
    const dismiss = () => setMenuPos(null);
    const onMouseDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      dismiss();
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      dismiss();
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuPos]);

  const tone = "bg-accent-soft text-accent border-r border-accent/30";
  const menuAgents = agents ?? DEFAULT_AGENTS;
  const tileTitle = onStart ? `${title}\nRight-click: choose a different agent` : title;
  if (!onStart) {
    return (
      <span className={`w-16 shrink-0 self-stretch inline-flex items-center justify-center ${tone}`}>
        <AgentLogo agent={agent} size={30} />
      </span>
    );
  }

  const menu = menuPos
    ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label="Open project with another agent"
          className="fixed z-[80] w-60 card p-1 shadow-lg shadow-black/40 overflow-y-auto"
          style={{ ...menuPosition(menuPos), maxHeight: "min(320px, calc(100vh - 16px))" }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
        >
          <div className="px-2 py-1 text-[10.5px] uppercase tracking-wide text-faint">Open with…</div>
          {menuAgents.length === 0 ? (
            <div className="px-2 py-2 text-[12px] text-dim">No agents selected in Settings</div>
          ) : (
            menuAgents.map((id) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel text-left"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuPos(null);
                  onStart(id);
                }}
              >
                <AgentLogo agent={id} size={16} />
                <span className="flex-1 truncate">{agentDisplayName(id)}</span>
                {id === agent && <span className="text-[10px] uppercase text-faint">current</span>}
              </button>
            ))
          )}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <span
        role="button"
        tabIndex={-1}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={menuPos !== null}
        title={tileTitle}
        className={`w-16 shrink-0 self-stretch inline-flex items-center justify-center ${tone} hover:bg-accent hover:text-bg active:brightness-90 transition-colors cursor-pointer`}
        onClick={(e) => {
          e.stopPropagation();
          onStart();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPos({ x: e.clientX, y: e.clientY });
        }}
      >
        <AgentLogo agent={agent} size={30} />
      </span>
      {menu}
    </>
  );
}
