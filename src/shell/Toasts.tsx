//! Bottom-right toast notifications (spawn failures, config saves, rescans…).
import { useTerp } from "@/store";
import { AlertTriangle, CheckCircle2, Info, X } from "@/shell/icons";

export function Toasts() {
  const { toasts, dismissToast } = useTerp();
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-3 right-3 z-[60] flex flex-col gap-1.5 items-end pointer-events-none">
      {toasts.map((t) => {
        const Icon = t.kind === "error" ? AlertTriangle : t.kind === "ok" ? CheckCircle2 : Info;
        const color =
          t.kind === "error" ? "text-danger" : t.kind === "ok" ? "text-ok" : "text-accent";
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2 max-w-[420px] rounded-sm border border-border-strong bg-panel px-2.5 py-1.5 text-[13.5px] text-text shadow-lg shadow-black/40"
            role="status"
          >
            <Icon size={13} className={`${color} shrink-0 mt-0.5`} />
            <span className="leading-snug break-words">{t.text}</span>
            <button
              className="ml-1 text-faint hover:text-text shrink-0"
              onClick={() => dismissToast(t.id)}
              title="Dismiss"
            >
              <X size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
