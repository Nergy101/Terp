//! "Stop all" for the Home Sessions card. Two clicks: the first arms it, the second stops everything.
import { useEffect, useState } from "react";
import { Square } from "@/shell/icons";

const DISARM_MS = 4_000;

export function StopAllButton({ count, onStopAll }: { count: number; onStopAll: () => void }) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), DISARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  if (count === 0) return null;
  return (
    <button
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border text-[12.5px] transition-colors ${
        armed
          ? "border-danger bg-danger/15 text-danger"
          : "border-border text-muted hover:text-danger hover:border-danger/40 hover:bg-panel2"
      }`}
      title={
        armed ? "Click again to stop every running session" : "Stop every running session (asks to confirm)"
      }
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onStopAll();
      }}
    >
      <Square size={11} />
      {armed ? `Confirm: stop ${count}` : "Stop all sessions"}
    </button>
  );
}
