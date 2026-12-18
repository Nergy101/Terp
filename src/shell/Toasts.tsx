//! Bottom-right toast notifications (spawn failures, config saves, rescans…).
import { useTerp } from "@/store";
import type { ReactNode } from "react";
import { CheckCircle2, Info, X } from "@/shell/icons";
import { TerpLoader } from "@/shell/TerpLoader";
import { TerpState } from "@/shell/TerpState";
import type { ToastKind } from "@/store";

function ToastIcon({ kind }: { kind: ToastKind }): ReactNode {
  if (kind === "error") return <TerpState state="storm" size={32} />;
  if (kind === "working") return <TerpLoader size={32} />;
  const Icon = kind === "ok" ? CheckCircle2 : Info;
  return <Icon size={13} className={`${kind === "ok" ? "text-ok" : "text-accent"} shrink-0 mt-0.5`} />;
}

export function Toasts() {
  const { toasts, dismissToast } = useTerp();
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-3 right-3 z-[60] flex flex-col gap-1.5 items-end pointer-events-none">
      {toasts.map((t) => {
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2 max-w-[420px] rounded-sm border border-border-strong bg-panel px-2.5 py-1.5 text-[13.5px] text-text shadow-lg shadow-black/40"
            role="status"
          >
            <ToastIcon kind={t.kind} />
            <span className="leading-snug break-words">{t.text}</span>
            {t.actions && t.actions.length > 0 && (
              <span className="flex items-center gap-1 shrink-0">
                {t.actions.map((action) => (
                  <button
                    key={action.label}
                    className="btn-ghost !py-0.5 !px-2 text-[12.5px] text-accent"
                    onClick={() => {
                      dismissToast(t.id);
                      action.onClick();
                    }}
                  >
                    {action.label}
                  </button>
                ))}
              </span>
            )}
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
