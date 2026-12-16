//! Pending state for buttons that run slow work: the windmill replaces the icon, animated dots follow the label,
//! and the button keeps its width (the dots' space is always reserved).
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Spinner } from "@/shell/BentoCard";
import { LoadingDots } from "@/shell/TerpLoader";

/** One action at a time: `run(key, work)` ignores calls while another is pending. */
export function usePending() {
  const [pending, setPending] = useState<string | null>(null);
  const active = useRef(false);
  const run = useCallback(async <T,>(key: string, work: () => Promise<T>): Promise<T | undefined> => {
    if (active.current) return undefined;
    active.current = true;
    setPending(key);
    try {
      return await work();
    } finally {
      active.current = false;
      setPending(null);
    }
  }, []);
  return { pending, run };
}

/** The button's icon, swapped for the windmill while pending. */
export function PendingIcon({
  pending,
  size,
  children,
}: {
  pending: boolean;
  size: number;
  children: ReactNode;
}) {
  return pending ? <Spinner size={size} /> : <>{children}</>;
}

/** Trailing dots that only show while pending but always take their space. */
export function PendingDots({ pending }: { pending: boolean }) {
  return (
    <span className={pending ? undefined : "invisible"} aria-hidden="true">
      <LoadingDots />
    </span>
  );
}
