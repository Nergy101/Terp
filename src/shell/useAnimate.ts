//! Whether decorative motion may run: the "Ambient motion" setting is on and the OS isn't asking for reduced motion.
import { useSyncExternalStore } from "react";
import { useTerp } from "@/store";

const QUERY = "(prefers-reduced-motion: reduce)";

// matchMedia is missing in some test environments; treat that as "no preference".
const media = () => (typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null);

function subscribe(onChange: () => void) {
  const query = media();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => media()?.matches ?? false,
    () => false,
  );
}

export function useAnimate(): boolean {
  const ambient = useTerp((s) => s.ambientMotion);
  const reduced = usePrefersReducedMotion();
  return ambient && !reduced;
}
