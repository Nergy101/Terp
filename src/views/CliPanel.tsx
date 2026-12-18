//! Settings → CLI: put the `terp` tool that ships inside the app on the user's PATH.
import { useCallback, useEffect, useState } from "react";
import { api, type CliStatus } from "@/lib/tauri";
import { useTerp } from "@/store";

/** One honest sentence about where the command stands. */
export function cliSummary(status: CliStatus): string {
  if (!status.bundled) return "This build has no bundled command-line tool; release builds include it.";
  if (!status.installed) return `Not installed. It would go in ${status.install_dir}.`;
  if (!status.up_to_date)
    return `Installed in ${status.install_dir}, but a newer version is available. Update the CLI to get it.`;
  if (!status.on_path)
    return `Installed in ${status.install_dir}, which is not on your PATH yet. Add it, then open a new terminal.`;
  return `Installed in ${status.install_dir}. Try \`terp\` in a new terminal.`;
}

export function cliButtonLabel(status: CliStatus): string {
  if (!status.installed) return "Install command-line tool";
  return status.up_to_date ? "Reinstall" : "Update CLI";
}

export function CliPanel({ active }: { active: boolean }) {
  const [status, setStatus] = useState<CliStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    api
      .cliStatus()
      .then((s) => {
        setStatus(s);
        setUnavailable(false);
      })
      .catch(() => setUnavailable(true));
  }, []);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  const install = async () => {
    setBusy(true);
    try {
      setStatus(await api.installCli());
      useTerp.getState().pushToast("Installed the terp command. Open a new terminal to use it.", "ok");
    } catch (e) {
      useTerp.getState().pushToast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="text-[14px] uppercase tracking-[0.07em] text-faint font-semibold mb-2">CLI</div>
      {status ? (
        <div className="flex items-center gap-3 text-[14px] text-muted flex-wrap">
          <button
            className="px-2.5 py-1 rounded-sm border border-border hover:border-border-strong text-[14px] whitespace-nowrap disabled:opacity-50"
            disabled={busy || !status.bundled}
            onClick={install}
          >
            {cliButtonLabel(status)}
          </button>
          <span data-testid="cli-summary" className="text-dim">
            {cliSummary(status)}
          </span>
        </div>
      ) : (
        <div data-testid="cli-summary" className="text-[14px] text-dim">
          {unavailable
            ? "The command-line tool's status is unavailable (this needs the desktop app)."
            : "Checking…"}
        </div>
      )}
    </div>
  );
}
