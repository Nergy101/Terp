//! Settings → Wrapped: everything Terp keeps for your yearly stats reel lives on this machine.
//! Switch collecting off (data stays), export a year, or wipe it all.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { save } from "@tauri-apps/plugin-dialog";
import { api } from "@/lib/tauri";
import { exportFileName, sessionsStarted, totalEvents } from "@/lib/wrapped";
import { useTerp } from "@/store";

const toast = (message: string, kind: "ok" | "error") => useTerp.getState().pushToast(message, kind);

export function WrappedSection() {
  const qc = useQueryClient();
  const year = new Date().getFullYear();
  const [confirmingWipe, setConfirmingWipe] = useState(false);
  const { data: enabled = true } = useQuery({ queryKey: ["statsEnabled"], queryFn: api.statsEnabled });
  const { data: counts = [] } = useQuery({
    queryKey: ["statsSummary", year],
    queryFn: () => api.statsSummary(year),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["statsSummary"] });

  const toggle = async (on: boolean) => {
    try {
      await api.setStatsEnabled(on);
      qc.setQueryData(["statsEnabled"], on);
      toast(on ? "Wrapped is collecting" : "Wrapped stopped collecting — your data is kept", "ok");
    } catch (e) {
      toast(`Could not change Wrapped: ${e}`, "error");
    }
  };

  const exportYear = async () => {
    try {
      const path = await save({
        defaultPath: exportFileName(year),
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      const written = await api.exportStats(year, path);
      toast(`Exported ${written} events`, "ok");
    } catch (e) {
      toast(`Could not export: ${e}`, "error");
    }
  };

  const wipe = async () => {
    try {
      await api.wipeStats();
      setConfirmingWipe(false);
      refresh();
      toast("Wrapped data deleted", "ok");
    } catch (e) {
      toast(`Could not delete Wrapped data: ${e}`, "error");
    }
  };

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="text-[12.5px] uppercase tracking-[0.07em] text-faint font-semibold mb-2">Wrapped</div>
      <label className="flex items-start gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          className="mt-0.5"
          style={{ accentColor: "var(--accent)" }}
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span>
          <span className="text-[14px] text-text">Keep stats for my yearly Wrapped</span>
          <span className="block text-[12.5px] text-dim">
            Logs when agents ran, in which project, how long they waited on you, and what they changed in git
            — counts and durations only, never prompts or output. Stays on this machine in{" "}
            <span className="mono">~/.terp</span>. Turning this off stops collecting but keeps what is already
            there.
          </span>
        </span>
      </label>
      <div className="flex items-center gap-2 mt-3">
        <span className="text-[13px] text-dim mr-auto" data-testid="wrapped-summary">
          {year}: {totalEvents(counts)} events, {sessionsStarted(counts)} agent sessions
        </span>
        <button className="btn-ghost" onClick={exportYear}>
          Export {year}
        </button>
        {confirmingWipe ? (
          <>
            <span className="text-[13px] text-danger">Delete all years?</span>
            <button className="btn-primary" onClick={wipe}>
              Delete
            </button>
            <button className="btn-ghost" onClick={() => setConfirmingWipe(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn-ghost" onClick={() => setConfirmingWipe(true)}>
            Wipe data…
          </button>
        )}
      </div>
    </div>
  );
}
