//! Settings — manage workspace roots via GUI + raw ~/.terp/config.toml editor.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderPlus, SunMoon, X } from "@/shell/icons";
import { TerpMark, THEMES, THEME_ICON, SCENE_CHOICES } from "@/brand";
import { THEME_SWATCH } from "@/theme/swatches";
import { api } from "@/lib/tauri";
import { invalidateRootQueries, rescanAndRefresh } from "@/lib/rootsRefresh";
import { UpdatesPanel } from "@/views/UpdatesPanel";
import { CliPanel } from "@/views/CliPanel";
import { DepsPanel } from "@/views/DepsPanel";
import { AgentModesSection } from "@/views/AgentModes";
import { AgentEnvSection } from "@/views/AgentEnvSettings";
import { OpenWithAgentsSection } from "@/views/OpenWithAgents";
import { ShortcutSettings } from "@/views/ShortcutSettings";
import { WrappedSection } from "@/views/WrappedSettings";
import { WorkflowsSection } from "@/views/WorkflowsSettings";
import { availableAgents, useAgentDetection } from "@/lib/agentDetection";
import { useTerp } from "@/store";

const TRACKERS = ["linear", "azure-devops", "github"];

function withoutRoot<T>(roots: Record<string, T>, path: string): Record<string, T> {
  return Object.fromEntries(Object.entries(roots).filter(([key]) => key !== path));
}

export function Settings() {
  const {
    settingsOpen,
    setSettingsOpen,
    theme,
    themePref,
    setTheme,
    systemThemePicks,
    setSystemThemePick,
    windowIcon,
    setWindowIcon,
    sceneOverride,
    setSceneOverride,
    ambientMotion,
    setAmbientMotion,
  } = useTerp();
  const qc = useQueryClient();
  const { data: text } = useQuery({
    queryKey: ["configText"],
    queryFn: api.getConfigText,
    enabled: settingsOpen,
  });
  const { data: cfg } = useQuery({
    queryKey: ["config"],
    queryFn: api.getConfig,
    enabled: settingsOpen,
  });
  const { data: detectedAgents } = useAgentDetection();
  const agentChoices = availableAgents(cfg, detectedAgents);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (text !== undefined) setDraft(text);
  }, [text]);

  if (!settingsOpen) return null;

  const refresh = () => {
    invalidateRootQueries(qc);
  };

  const removeRoot = async (path: string) => {
    // Drop it from the visible lists first so the UI reacts at once; the rescan below then confirms.
    qc.setQueryData<typeof cfg>(["config"], (old) =>
      old ? { ...old, roots: withoutRoot(old.roots, path) } : old,
    );
    try {
      await api.removeRoot(path);
      await rescanAndRefresh(qc);
    } catch (e) {
      setError(String(e));
      invalidateRootQueries(qc);
    }
  };

  const roots = Object.entries(cfg?.roots ?? {});

  const pickDir = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: "Add workspace root" });
      if (typeof picked === "string" && picked.length > 0) {
        await api.setRoot(picked, null, null);
        await rescanAndRefresh(qc);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const selectCls =
    "bg-panel2 border border-border rounded-sm text-[13px] text-muted px-1.5 py-1 hover:border-border-strong outline-none";

  return (
    <div
      className="fixed inset-0 z-50 bg-[color:var(--overlay)] flex items-center justify-center p-4"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        className="w-[1180px] max-w-full h-[92vh] flex flex-col bg-panel border border-border-strong rounded-[10px] shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
          <div>
            <div className="text-[15.5px] font-semibold text-text">Settings</div>
            <div className="mono text-[12.5px] text-dim">~/.terp/config.toml</div>
          </div>
          <button className="btn-ghost" onClick={() => setSettingsOpen(false)}>
            Close
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Left: every setting, scrolling on its own */}
          <div className="flex-1 min-w-0 overflow-y-auto">
            {/* Updates — check for a newer Terp release and install it in place */}
            <UpdatesPanel active={settingsOpen} />

            {/* CLI — put the bundled `terp` on PATH, right under Updates */}
            <CliPanel active={settingsOpen} />

            {/* Dependencies — external CLIs Terp relies on, installed or not, with install links */}
            <DepsPanel active={settingsOpen} />

            {/* Appearance — every Terp theme, each with its paired icon */}
            <div className="px-4 py-3 border-b border-border shrink-0">
              <div className="text-[14px] uppercase tracking-[0.07em] text-faint font-semibold mb-2">
                Appearance
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
                <button
                  key="system"
                  title="Follow the operating system light/dark setting"
                  aria-pressed={themePref === "system"}
                  className={`flex items-center gap-3 p-2 rounded-sm border text-left transition-colors ${
                    themePref === "system"
                      ? "border-accent/50 bg-accent-soft text-accent"
                      : "border-border text-muted hover:text-text hover:border-border-strong"
                  }`}
                  onClick={() => setTheme("system")}
                >
                  <span className="w-12 h-12 shrink-0 grid place-items-center rounded-sm bg-panel2 border border-border">
                    <SunMoon size={26} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-medium truncate">System</span>
                    <span className="block text-[12.5px] text-dim">light / dark</span>
                    <span className="mt-1 flex items-center gap-1" aria-hidden>
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-border-strong"
                        style={{ background: THEME_SWATCH.dark.bg }}
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-border-strong"
                        style={{ background: THEME_SWATCH.light.bg }}
                      />
                    </span>
                  </span>
                </button>
                {THEMES.map((t) => {
                  const icon = THEME_ICON[t.id];
                  const sw = THEME_SWATCH[t.id];
                  return (
                    <button
                      key={t.id}
                      title={t.note}
                      aria-pressed={theme === t.id}
                      className={`flex items-center gap-3 p-2 rounded-sm border text-left transition-colors ${
                        theme === t.id
                          ? "border-accent/50 bg-accent-soft text-accent"
                          : "border-border text-muted hover:text-text hover:border-border-strong"
                      }`}
                      onClick={() => setTheme(t.id)}
                    >
                      <TerpMark
                        palette={icon.palette}
                        scene={icon.scene}
                        padding={icon.padding}
                        size={48}
                        title={t.name}
                      />
                      <span className="min-w-0">
                        <span className="block text-[15px] font-medium truncate">{t.name}</span>
                        <span className="block text-[12.5px] text-dim">{t.mode}</span>
                        <span className="mt-1 flex items-center gap-1" aria-hidden>
                          {[sw.bg, sw.panel, sw.accent].map((c) => (
                            <span
                              key={c}
                              className="w-2.5 h-2.5 rounded-full border border-border-strong"
                              style={{ background: c }}
                            />
                          ))}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {themePref === "system" && (
                <div className="mt-3 space-y-3">
                  {(["light", "dark"] as const).map((mode) => (
                    <div key={mode}>
                      <div className="text-[12px] uppercase tracking-[0.07em] text-faint font-semibold mb-1.5">
                        When the system is {mode}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {THEMES.filter((t) => t.mode === mode).map((t) => {
                          const icon = THEME_ICON[t.id];
                          const selected = systemThemePicks[mode] === t.id;
                          return (
                            <button
                              key={t.id}
                              title={t.note}
                              aria-pressed={selected}
                              className={`flex items-center gap-2 px-2 py-1.5 rounded-sm border text-left transition-colors ${
                                selected
                                  ? "border-accent/50 bg-accent-soft text-accent"
                                  : "border-border text-muted hover:text-text hover:border-border-strong"
                              }`}
                              onClick={() => setSystemThemePick(mode, t.id)}
                            >
                              <TerpMark
                                palette={icon.palette}
                                scene={icon.scene}
                                padding={icon.padding}
                                size={28}
                                title={t.name}
                              />
                              <span className="text-[13.5px] font-medium">{t.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="text-[14px] text-dim mt-2">Theme is saved for the next launch.</div>
              <div className="flex items-center gap-2 mt-3 text-[14px] text-muted">
                <span className="whitespace-nowrap">App icon</span>
                {(["scene", "delft"] as const).map((style) => (
                  <button
                    key={style}
                    aria-pressed={windowIcon === style}
                    className={`px-2.5 py-1 rounded-sm border text-[14px] whitespace-nowrap transition-colors ${
                      windowIcon === style
                        ? "border-accent/50 bg-accent-soft text-accent"
                        : "border-border hover:border-border-strong"
                    }`}
                    onClick={() => setWindowIcon(style)}
                  >
                    {style === "scene" ? "Follows status" : "Delft"}
                  </button>
                ))}
                <span className="text-dim">
                  The Dock (macOS) or taskbar (Windows, Linux) icon; it changes at once.
                </span>
              </div>
              <label className="flex items-center gap-2 mt-3 text-[14px] text-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={ambientMotion}
                  onChange={(e) => setAmbientMotion(e.target.checked)}
                />
                <span>Ambient motion</span>
                <span className="text-dim">
                  Animated marks, loaders and snow/fireflies. The system's reduced-motion setting always wins.
                </span>
              </label>
              <div className="flex items-center gap-2 mt-3 text-[14px] text-muted flex-wrap">
                <span>Scene</span>
                <button
                  aria-pressed={sceneOverride === null}
                  className={`px-2.5 py-1 rounded-sm border text-[14px] transition-colors ${
                    sceneOverride === null
                      ? "border-accent/50 bg-accent-soft text-accent"
                      : "border-border hover:border-border-strong"
                  }`}
                  onClick={() => setSceneOverride(null)}
                  title="The header mark and app icon follow your workspace status"
                >
                  Follows status
                </button>
                {SCENE_CHOICES.map((s) => (
                  <button
                    key={s.id}
                    aria-pressed={sceneOverride === s.id}
                    title={s.note}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-sm border text-[14px] transition-colors ${
                      sceneOverride === s.id
                        ? "border-accent/50 bg-accent-soft text-accent"
                        : "border-border hover:border-border-strong"
                    }`}
                    onClick={() => setSceneOverride(s.id)}
                  >
                    <TerpMark
                      palette={THEME_ICON[theme].palette}
                      scene={s.id}
                      padding={THEME_ICON[theme].padding}
                      size={20}
                      title={s.name}
                    />
                    {s.name}
                  </button>
                ))}
                <span className="text-dim">
                  Pinned scene for the header mark and app icon — “Follows status” uses the live one.
                </span>
              </div>
            </div>

            <ShortcutSettings />

            {/* Roots — GUI */}
            <div className="px-4 py-3 border-b border-border shrink-0">
              <div className="flex items-center justify-between mb-2">
                <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
                  Workspace roots
                </div>
                <button className="btn-primary flex items-center gap-1.5" onClick={pickDir}>
                  <FolderPlus size={12} /> Add directory…
                </button>
              </div>
              {roots.length === 0 && (
                <p className="text-[14px] text-dim">
                  No roots yet — add a directory that contains git projects.
                </p>
              )}
              <ul className="space-y-1.5">
                {roots.map(([path, r]) => (
                  <li key={path} className="flex items-center gap-2 flex-wrap">
                    <span className="mono text-[13px] text-text2 truncate flex-1 min-w-[120px]" title={path}>
                      {path}
                    </span>
                    <select
                      className={selectCls}
                      value={r.tracker ?? ""}
                      title="Tracker for tickets in this root"
                      onChange={async (e) => {
                        await api.setRoot(path, e.target.value || null, r.agent, r.args);
                        await api.rescan().catch(() => {});
                        refresh();
                      }}
                    >
                      <option value="">no tracker</option>
                      {TRACKERS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <select
                      className={selectCls}
                      value={r.agent ?? ""}
                      title="Planning agent for this root"
                      onChange={async (e) => {
                        await api.setRoot(path, r.tracker, e.target.value || null, r.args);
                        await api.rescan().catch(() => {});
                        refresh();
                      }}
                    >
                      <option value="">no agent</option>
                      {r.agent && !agentChoices.includes(r.agent) && (
                        <option value={r.agent} disabled>
                          {r.agent} (not detected)
                        </option>
                      )}
                      {agentChoices.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                    <button
                      className="text-faint hover:text-danger p-1 shrink-0"
                      title="Remove root"
                      onClick={() => removeRoot(path)}
                    >
                      <X size={12} />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-[12.5px] text-dim mt-2">
                Each root is scanned for git projects — any child folder with a{" "}
                <span className="mono">.git</span> appears in Terp.
              </p>
            </div>

            {/* Agent modes — per-agent default CLI mode (2 columns) + custom modes */}
            <AgentModesSection />

            {/* Agent environment — extra env vars per agent CLI */}
            <AgentEnvSection />

            {/* Open with — persisted agent choices for New tab and right-click menus */}
            <OpenWithAgentsSection />

            {/* Workflows — multi-agent sequences and races */}
            <WorkflowsSection />

            {/* Wrapped — the yearly stats reel's local data */}
            <WrappedSection />

            {/* Integrations — optional, off by default */}
            <div className="px-4 py-3 border-b border-border shrink-0">
              <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold mb-2">
                Integrations
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  style={{ accentColor: "var(--accent)" }}
                  checked={!!cfg?.integrations?.swrm}
                  onChange={async (e) => {
                    const enabled = e.target.checked;
                    try {
                      await api.setIntegration("swrm", enabled);
                      refresh();
                      qc.invalidateQueries({ queryKey: ["boards"] });
                      useTerp
                        .getState()
                        .pushToast(enabled ? "swrm integration enabled" : "swrm integration disabled", "ok");
                    } catch (err) {
                      useTerp.getState().pushToast(`Could not update integration: ${err}`, "error");
                    }
                  }}
                />
                <span>
                  <span className="text-[14px] text-text">swrm (swarmboard) kanban boards</span>
                  <span className="block text-[12.5px] text-dim">
                    Reads boards registered in <span className="mono">~/.swarmboard/boards.json</span> (or{" "}
                    <span className="mono">~/.kanban/kanban.db</span>). Off by default — when disabled, Terp
                    shows no boards or cards.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Right: the raw config.toml, always in view next to the settings */}
          <div className="w-[min(440px,40%)] shrink-0 flex flex-col border-l border-border min-h-0">
            <div className="px-4 py-2.5 border-b border-border shrink-0 text-[14px] uppercase tracking-[0.07em] text-faint font-semibold">
              config.toml
            </div>
            <textarea
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setSaved(false);
                setError(null);
              }}
              spellCheck={false}
              className="flex-1 min-h-0 w-full bg-input p-4 font-mono text-[13px] leading-relaxed text-text2 outline-none resize-none"
            />
            <div className="flex items-center gap-2 px-4 py-3 border-t border-border shrink-0">
              <button
                className="btn-primary"
                onClick={async () => {
                  try {
                    await api.saveConfigText(draft);
                    setSaved(true);
                    setError(null);
                    const scan = await api.rescan().catch(() => null);
                    refresh();
                    useTerp
                      .getState()
                      .pushToast(
                        scan ? `Config saved — ${scan.projects.length} projects scanned` : "Config saved",
                        "ok",
                      );
                  } catch (e) {
                    setError(String(e));
                    useTerp.getState().pushToast(`Config not saved: ${String(e)}`, "error");
                  }
                }}
              >
                Save raw config
              </button>
              {saved && <span className="text-ok text-[13px]">Saved.</span>}
              {error && <span className="text-danger text-[13px]">{error}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
