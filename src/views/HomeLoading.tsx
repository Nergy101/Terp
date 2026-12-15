//! Home while the first scan runs: one big spinner and a rotating quip, instead of a spinner per card.
import { useEffect, useState } from "react";
import { Spinner } from "@/shell/BentoCard";
import { LOADING_QUIPS, nextQuipIndex } from "@/lib/quips";

const QUIP_MS = 10_000;

export function HomeLoading() {
  const [quip, setQuip] = useState(() => nextQuipIndex(-1, LOADING_QUIPS.length));

  useEffect(() => {
    const timer = setInterval(() => setQuip((current) => nextQuipIndex(current, LOADING_QUIPS.length)), QUIP_MS);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="h-full flex flex-col items-center justify-center gap-4 p-6 text-center" role="status" aria-live="polite">
      <Spinner size={40} />
      <div className="text-[15px] text-text2 font-medium">Loading your terp…</div>
      {/* Keyed so each new quip fades in. */}
      <p key={quip} className="quip-in text-[13.5px] text-dim max-w-[420px] min-h-[20px]">
        {LOADING_QUIPS[quip]}
      </p>
    </div>
  );
}
