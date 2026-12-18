//! Home while the first scan runs: the themed splash loader and a rotating quip, instead of a spinner per card.
//! The splash only appears after 400 ms so quick scans don't flash it.
import { useEffect, useState } from "react";
import { TerpLoader } from "@/shell/TerpLoader";
import { LOADING_QUIPS, nextQuipIndex } from "@/lib/quips";

const QUIP_MS = 10_000;
const SPLASH_DELAY_MS = 400;

export function HomeLoading() {
  const [quip, setQuip] = useState(() => nextQuipIndex(-1, LOADING_QUIPS.length));
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setInterval(
      () => setQuip((current) => nextQuipIndex(current, LOADING_QUIPS.length)),
      QUIP_MS,
    );
    const delay = setTimeout(() => setVisible(true), SPLASH_DELAY_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(delay);
    };
  }, []);

  if (!visible) return <div className="h-full" role="status" aria-live="polite" aria-label="Loading" />;
  return (
    <div className="h-full flex flex-col items-center justify-center gap-4 p-6 text-center">
      <TerpLoader variant="splash" label="Loading your terp" />
      {/* Keyed so each new quip fades in. */}
      <p key={quip} className="quip-in text-[13.5px] text-dim max-w-[420px] min-h-[20px]">
        {LOADING_QUIPS[quip]}
      </p>
    </div>
  );
}
