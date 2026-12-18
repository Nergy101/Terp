import { useEffect, useLayoutEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "@/shell/icons";
import { api, type TerpConfig } from "@/lib/tauri";
import { useTerp } from "@/store";

export const TUTORIAL_STEPS = [
  {
    target: "overview",
    title: "Overview",
    body: "A quick health check: projects, running sessions, active agents, and repositories that need attention.",
  },
  {
    target: "sessions",
    title: "Sessions",
    body: "Live agent and shell sessions appear here. Select a session to jump into it, or use a folder's agent button to start one.",
  },
  {
    target: "folders",
    title: "Folders",
    body: "These are your workspace roots. Expand a folder to browse its git projects, or use Add directory to add another root.",
  },
  {
    target: "quick-actions",
    title: "Quick actions",
    body: "Your pinned commands and common tasks live here, so you can run them without leaving Home.",
  },
  {
    target: "recent-activity",
    title: "Recent activity",
    body: "Past agent sessions show up here, including imported ones. Reopen or fork recent Terp sessions; imported entries are read-only.",
  },
  {
    target: "attention",
    title: "Needs attention",
    body: "Repositories with dirty changes or ahead/behind commits are grouped here, with agent actions for reviewing and cleaning them up.",
  },
] as const;

type TutorialRect = { top: number; left: number; width: number; height: number };

function readTargetRect(target: string): TutorialRect | null {
  const element = document.querySelector<HTMLElement>(`[data-tutorial="${target}"]`);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

function sameRect(a: TutorialRect | null, b: TutorialRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

/** Guided tour shown after the user chooses workspace folders. */
export function WorkspaceTutorial() {
  const qc = useQueryClient();
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const setMode = useTerp((state) => state.setMode);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<TutorialRect | null>(null);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visible = !finished && cfg?.onboarding_completed === true && cfg?.tutorial_completed === false;

  useEffect(() => {
    if (!visible) {
      setRect(null);
      return;
    }
    setMode("home");
    setStepIndex(0);
  }, [visible, setMode]);

  useLayoutEffect(() => {
    if (!visible) return;
    const step = TUTORIAL_STEPS[stepIndex];
    const update = (scroll: boolean) => {
      const element = document.querySelector<HTMLElement>(`[data-tutorial="${step.target}"]`);
      if (!element) {
        setRect(null);
        return;
      }
      if (scroll) element.scrollIntoView({ block: "center" });
      const next = readTargetRect(step.target);
      setRect((current) => (sameRect(current, next) ? current : next));
    };
    update(true);
    // Home may still be settling its initial queries or changing to home mode.
    const retry = window.setTimeout(() => update(true), 150);
    const onResize = () => update(false);
    const onScroll = () => update(false);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.clearTimeout(retry);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [visible, stepIndex]);

  if (!visible) return null;
  const step = TUTORIAL_STEPS[stepIndex];
  const last = stepIndex === TUTORIAL_STEPS.length - 1;

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.completeTutorial();
      qc.setQueryData<TerpConfig>(["config"], (old) =>
        old ? { ...old, onboarding_completed: true, tutorial_completed: true } : old,
      );
      setFinished(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    if (last) {
      void finish();
      return;
    }
    setRect(null);
    setStepIndex((index) => index + 1);
  };

  const back = () => {
    setRect(null);
    setStepIndex((index) => Math.max(0, index - 1));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="workspace-tutorial-title"
      className={`fixed inset-0 z-[70] ${rect ? "" : "bg-[color:var(--overlay)]"}`}
    >
      {rect && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[10px] border-2 border-accent"
          style={{
            top: rect.top - 6,
            left: rect.left - 6,
            width: rect.width + 12,
            height: rect.height + 12,
            boxShadow: "0 0 0 9999px var(--overlay)",
          }}
        />
      )}
      <div
        className="absolute inset-x-4 bottom-4 z-10 mx-auto w-[440px] max-w-full rounded-[10px] border border-border-strong bg-panel p-4 shadow-overlay"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] uppercase tracking-[0.08em] text-faint font-semibold">
            Home tour · {stepIndex + 1} of {TUTORIAL_STEPS.length}
          </span>
          <button
            type="button"
            className="text-faint hover:text-text p-1 shrink-0"
            title="Skip tutorial"
            aria-label="Close tutorial"
            disabled={busy}
            onClick={() => void finish()}
          >
            <X size={14} />
          </button>
        </div>
        <h2
          id="workspace-tutorial-title"
          className="mt-2 text-[18px] font-semibold text-text"
          aria-live="polite"
        >
          {step.title}
        </h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-dim">{step.body}</p>
        {error && (
          <p role="alert" className="mt-3 text-[12.5px] text-danger break-words">
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void finish()}>
            Skip tutorial
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" className="btn-ghost" disabled={stepIndex === 0 || busy} onClick={back}>
              Back
            </button>
            <button type="button" className="btn-primary" disabled={busy} onClick={next}>
              {last ? "Finish" : "Next"}
            </button>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-1" aria-hidden="true">
          {TUTORIAL_STEPS.map((_, index) => (
            <span
              key={index}
              className={`h-1.5 rounded-full ${index === stepIndex ? "w-4 bg-accent" : "w-1.5 bg-border"}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
