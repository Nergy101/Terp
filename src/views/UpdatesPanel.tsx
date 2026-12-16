//! Settings → Updates: check for a newer Terp release and install it in place
//! (tauri-plugin-updater + tauri-plugin-process relaunch), like Muorg's desktop app.
import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { open } from "@tauri-apps/plugin-shell";
import { CheckCircle2, Download, ExternalLink, RefreshCw, RotateCw, AlertTriangle } from "@/shell/icons";
import { TerpState } from "@/shell/TerpState";
import { ThemedMark } from "@/shell/ThemedMark";
import pkg from "../../package.json";

const APP_VERSION: string = (pkg as { version?: string }).version ?? "0.0.0";
const GITHUB_REPO = "https://github.com/Nergy101/Terp";
const GITHUB_RELEASES = `${GITHUB_REPO}/releases`;

type CheckStatus = "idle" | "checking" | "up-to-date" | "available" | "error";

function releaseTagUrl(version: string): string {
  const stripped = version.startsWith("v") ? version.slice(1) : version;
  return `${GITHUB_REPO}/releases/tag/v${stripped}`;
}

function openUrl(url: string) {
  // Plugin-shell's open() hands the URL to the OS browser.
  open(url).catch(() => window.open(url, "_blank", "noopener"));
}

export function UpdatesPanel({ active }: { active: boolean }) {
  const [status, setStatus] = useState<CheckStatus>("idle");
  const [update, setUpdate] = useState<Update | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [installedVersion, setInstalledVersion] = useState<string | null>(null);
  const updateRef = useRef<Update | null>(null);
  updateRef.current = update;

  const checkForUpdates = useCallback(async () => {
    setStatus("checking");
    setError(null);
    setInstalledVersion(null);
    // Release a previously held Update resource before replacing it.
    if (updateRef.current) {
      updateRef.current.close().catch(() => {});
      updateRef.current = null;
    }
    setUpdate(null);
    try {
      const found = await check();
      if (found) {
        setUpdate(found);
        setStatus("available");
      } else {
        setStatus("up-to-date");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, []);

  // Check for updates automatically whenever Settings is opened (once per open).
  useEffect(() => {
    if (active && status === "idle") void checkForUpdates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Release the Update resource when the panel goes away.
  useEffect(() => {
    return () => {
      updateRef.current?.close().catch(() => {});
    };
  }, []);

  const installUpdate = async () => {
    const u = update;
    if (!u) return;
    setProgress(0);
    setError(null);
    let downloaded = 0;
    let contentLength: number | null = null;
    try {
      await u.downloadAndInstall((event) => {
        if (event.event === "Started") {
          contentLength = event.data.contentLength ?? null;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (contentLength != null && contentLength > 0) {
            setProgress(Math.min(100, Math.round((downloaded / contentLength) * 100)));
          }
        } else if (event.event === "Finished") {
          setProgress(100);
        }
      });
      setProgress(null);
      setInstalledVersion(u.version);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setProgress(null);
      setStatus("error");
    }
  };

  const restartNow = async () => {
    try {
      await relaunch();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1 text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold">
          <ThemedMark scene="calm" size={32} title="Terp" />
          Updates
        </div>
        <span className="mono text-[12.5px] text-dim">v{APP_VERSION}</span>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button
          className="btn-ghost inline-flex items-center gap-1.5 !py-1.5 !px-2.5 text-[13px] disabled:opacity-50"
          disabled={status === "checking" || progress !== null}
          onClick={() => void checkForUpdates()}
        >
          <RefreshCw size={13} className={status === "checking" ? "animate-spin" : ""} />
          {status === "checking" ? "Checking…" : "Check for updates"}
        </button>
        <button
          className="inline-flex items-center gap-1 text-[12.5px] text-dim hover:text-accent underline decoration-dotted underline-offset-2"
          onClick={() => openUrl(GITHUB_RELEASES)}
        >
          <ExternalLink size={12} />
          All releases on GitHub
        </button>
      </div>

      {status === "up-to-date" && (
        <div className="mt-3 rounded-sm border border-ok/40 bg-ok/10 px-2.5 py-2 flex items-start gap-2">
          <CheckCircle2 size={14} className="text-ok shrink-0 mt-0.5" />
          <div>
            <p className="text-[13px] font-medium text-text">Up to date</p>
            <p className="text-[12px] text-dim mt-0.5">
              You're running the latest version of Terp (v{APP_VERSION}).
            </p>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="mt-3 rounded-sm border border-warn/40 bg-warn/10 px-2.5 py-2 flex items-start gap-2">
          <AlertTriangle size={14} className="text-warn shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-text">Couldn't check for updates</p>
            {error && <p className="text-[12px] text-dim mt-0.5 break-words">{error}</p>}
          </div>
        </div>
      )}

      {installedVersion ? (
        <div className="mt-3 rounded-sm border border-accent/50 bg-accent-soft px-2.5 py-2">
          <p className="text-[13px] font-medium text-text">
            Update installed — v{installedVersion} is ready
          </p>
          <p className="text-[12px] text-dim mt-0.5">
            Restart Terp to start using the new version.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <button className="btn-primary inline-flex items-center gap-1.5" onClick={() => void restartNow()}>
              <RotateCw size={13} /> Restart now
            </button>
            <button
              className="btn-ghost text-[13px]"
              onClick={() => {
                setInstalledVersion(null);
                setStatus("idle");
                void checkForUpdates();
              }}
            >
              Check again
            </button>
          </div>
        </div>
      ) : (
        update &&
        status === "available" && (
          <div className="mt-3 rounded-sm border border-accent/50 bg-accent-soft px-2.5 py-2">
            <div className="float-right ml-2">
              <TerpState state="update" size={48} />
            </div>
            <p className="text-[13px] font-medium text-text">
              New version available: <span className="mono text-accent">v{update.version}</span>
            </p>
            <p className="text-[12px] text-dim mt-0.5">
              Current version: v{update.currentVersion}.{" "}
              <button
                className="text-text2 hover:text-accent underline decoration-dotted underline-offset-2"
                onClick={() => openUrl(releaseTagUrl(update.version))}
              >
                View release notes
              </button>
            </p>
            {update.body && (
              <pre className="mt-1.5 text-[12px] text-muted whitespace-pre-wrap max-h-[120px] overflow-y-auto font-sans">
                {update.body}
              </pre>
            )}
            <div className="mt-2 flex items-center gap-3 flex-wrap">
              <button
                className="btn-primary inline-flex items-center gap-1.5"
                disabled={progress !== null}
                onClick={() => void installUpdate()}
              >
                <Download size={13} />
                {progress === null ? "Download and install" : `Downloading… ${progress}%`}
              </button>
              {progress !== null && (
                <div className="flex-1 min-w-[120px] h-1.5 rounded-full bg-panel overflow-hidden">
                  <div
                    className="h-full bg-accent transition-[width] duration-200"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              )}
            </div>
            {error && <p className="text-[12px] text-warn mt-1.5 break-words">{error}</p>}
          </div>
        )
      )}

      <p className="text-[12px] text-dim mt-2">
        Terp checks its update feed on GitHub releases; the update is verified with the app's
        signing key before it installs.
      </p>
    </div>
  );
}
