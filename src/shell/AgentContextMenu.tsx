//! Right-click agent picker for actions that normally use a folder's configured agent.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AgentLogo } from "@/shell/AgentLogo";
import { agentDisplayName } from "@/lib/agentCatalog";

interface MenuPosition {
  x: number;
  y: number;
}

/** Keep the portal menu inside the viewport instead of clipping it at the button edge. */
function menuPosition(pos: MenuPosition) {
  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 768 : window.innerHeight;
  return {
    left: Math.max(8, Math.min(pos.x, viewportWidth - 248)),
    top: Math.max(8, Math.min(pos.y, viewportHeight - 328)),
  };
}

export function AgentContextMenu({
  agents,
  currentAgent,
  onSelect,
  children,
  label = "Choose another agent",
  heading = "Fix with...",
  disabled = false,
}: {
  agents: readonly string[];
  currentAgent?: string | null;
  onSelect: (agent: string) => void;
  children: ReactNode;
  label?: string;
  heading?: string;
  disabled?: boolean;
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

  const menu = menuPos
    ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="fixed z-[80] w-60 card p-1 shadow-lg shadow-black/40 overflow-y-auto"
          style={{ ...menuPosition(menuPos), maxHeight: "min(320px, calc(100vh - 16px))" }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div className="px-2 py-1 text-[10.5px] uppercase tracking-wide text-faint">{heading}</div>
          {agents.length === 0 ? (
            <div className="px-2 py-2 text-[12px] text-dim">No agents selected in Settings</div>
          ) : (
            agents.map((id) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[13px] text-muted hover:text-text hover:bg-panel text-left"
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuPos(null);
                  onSelect(id);
                }}
              >
                <AgentLogo agent={id} size={16} />
                <span className="flex-1 truncate">{agentDisplayName(id)}</span>
                {id === currentAgent && <span className="text-[10px] uppercase text-faint">current</span>}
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
        className="inline-flex"
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!disabled) setMenuPos({ x: event.clientX, y: event.clientY });
        }}
      >
        {children}
      </span>
      {menu}
    </>
  );
}
