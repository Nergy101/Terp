//! Styled popover hints. Upgrades every native `title` tooltip in the app: on hover/focus the
//! title is moved to `data-hint` (so the OS tooltip doesn't also appear) and shown in a themed popover.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeTooltip, type Box } from "@/lib/hintPlacement";

const SHOW_DELAY_MS = 350;
type Hint = { text: string; anchor: Box };

function hintTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest<HTMLElement>("[title], [data-hint]");
  if (!el) return null;
  const title = el.getAttribute("title");
  if (title) {
    el.setAttribute("data-hint", title);
    el.removeAttribute("title");
  }
  return el.getAttribute("data-hint") ? el : null;
}

function describeHint(el: HTMLElement): Hint {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  return { text: el.getAttribute("data-hint") ?? "", anchor: { left, right, top, bottom } };
}

/** One line is plain text; several lines render the first as a title and the rest as details. */
function HintText({ text }: { text: string }) {
  const [title, ...details] = text.split("\n");
  if (details.length === 0) return <>{title}</>;
  return (
    <>
      <div className="font-semibold text-text mb-0.5">{title}</div>
      {details.map((line, i) => (
        <div key={i} className="text-muted break-words">
          {line}
        </div>
      ))}
    </>
  );
}

export function HintLayer() {
  const [hint, setHint] = useState<Hint | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const popover = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();

  // Place it once its real size is known (hidden until then), so tall tooltips never leave the window.
  useLayoutEffect(() => {
    if (!hint || !popover.current) return setPosition(null);
    const { width, height } = popover.current.getBoundingClientRect();
    setPosition(
      placeTooltip(hint.anchor, { width, height }, { width: window.innerWidth, height: window.innerHeight }),
    );
  }, [hint]);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current);
      setHint(null);
    };
    const show = (e: Event) => {
      const el = hintTarget(e.target);
      hide();
      if (el) timer.current = window.setTimeout(() => setHint(describeHint(el)), SHOW_DELAY_MS);
    };
    document.addEventListener("mouseover", show);
    document.addEventListener("focusin", show);
    document.addEventListener("mouseout", hide);
    document.addEventListener("mousedown", hide);
    document.addEventListener("keydown", hide);
    document.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("mouseover", show);
      document.removeEventListener("focusin", show);
      document.removeEventListener("mouseout", hide);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("keydown", hide);
      document.removeEventListener("scroll", hide, true);
    };
  }, []);

  if (!hint) return null;
  return (
    <div
      ref={popover}
      role="tooltip"
      className="hint-popover"
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
    >
      <HintText text={hint.text} />
    </div>
  );
}
