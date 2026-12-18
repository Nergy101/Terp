//! Top strip + swarm strip — always visible, 36–40px.
import { shortcutLabelFor } from "@/lib/shortcut";
import { Settings } from "@/shell/icons";
import { Lockup, THEME_ICON } from "@/brand";
import { useWorkspaceScene } from "@/shell/useWorkspaceScene";
import { useWindowIcon } from "@/shell/useWindowIcon";
import { useTerp } from "@/store";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/tauri";
import { isRunningAgent } from "@/lib/agents";
import { NotificationBell } from "@/shell/Notifications";

export function TopStrip() {
  const { setMode, setPaletteOpen, setSettingsOpen, theme, shortcutBindings } = useTerp();
  const updateAvailable = useTerp((s) => s.updateAvailable);
  const scene = useWorkspaceScene();
  useWindowIcon(scene);
  const icon = THEME_ICON[theme];
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 3000,
  });
  const { data: boards } = useQuery({
    queryKey: ["boards"],
    queryFn: api.listBoards,
    refetchInterval: 5000,
  });

  const runningSessions = (sessions ?? []).filter((s) => s.status === "running").length;
  const runningAgents = (sessions ?? []).filter(isRunningAgent).length;
  const blocked = (boards ?? []).reduce(
    (acc, b) => acc + b.cards.filter((c) => c.column === "blocked").length,
    0,
  );

  return (
    <div className="h-12 flex items-center gap-2 px-3.5 border-b border-border bg-bg/95 backdrop-blur sticky top-0 z-20 min-w-0 overflow-x-clip">
      <button
        className="flex items-center shrink-0 hover:opacity-80 transition-opacity"
        onClick={() => setMode("home")}
        title={`Terp — Home (Esc) · ${scene}`}
      >
        <Lockup size={22} scene={scene} palette={icon.palette} padding={icon.padding} />
      </button>

      <button
        className="ml-2 flex items-center gap-2 border border-border bg-panel rounded-sm px-3 py-1.5 text-[13.5px] text-faint hover:text-text hover:border-border-strong transition-colors shrink-0"
        onClick={() => setPaletteOpen(true)}
      >
        <span>{shortcutLabelFor("palette", shortcutBindings)}</span>
        <span className="text-dim hidden min-[1150px]:inline">quick actions</span>
      </button>

      {/* Swarm strip */}
      <div className="hidden min-[560px]:flex items-center gap-1.5 ml-3 min-w-0 overflow-hidden">
        <span className="chip" title="Running AI agents / all running terminal sessions">
          <span className="w-1.5 h-1.5 rounded-full bg-ok inline-block" />
          {runningAgents} agent{runningAgents === 1 ? "" : "s"} · {runningSessions} session
          {runningSessions === 1 ? "" : "s"}
        </span>
        {blocked > 0 && (
          <span className="chip">
            <span className="w-1.5 h-1.5 rounded-full bg-warn inline-block" />
            {blocked} blocked
          </span>
        )}
      </div>

      <div className="ml-auto flex items-center gap-1">
        <NotificationBell />
        <button
          className="icon-btn border-border bg-panel text-faint hover:text-text hover:border-border-strong"
          onClick={() => setSettingsOpen(true)}
          title={
            updateAvailable
              ? `New version v${updateAvailable} available — open settings (${shortcutLabelFor("settings", shortcutBindings)})`
              : `Open settings (${shortcutLabelFor("settings", shortcutBindings)})`
          }
          aria-label="Settings"
        >
          <Settings size={15} />
          {updateAvailable && (
            <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-ok" />
          )}
        </button>
      </div>
    </div>
  );
}
