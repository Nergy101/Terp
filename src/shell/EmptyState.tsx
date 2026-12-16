//! A quiet "nothing here" message with the calm Terp scene beside it.
import type { ReactNode } from "react";
import type { StateId } from "@/brand";
import { TerpState } from "@/shell/TerpState";
import { ThemedMark } from "@/shell/ThemedMark";

export function EmptyState({
  children,
  className = "",
  size = 32,
  scene = "calm",
  state,
}: {
  children: ReactNode;
  className?: string;
  size?: number;
  scene?: "calm" | "night" | "boat" | "windmill" | "hightide" | "village";
  /** An illustrated, animated app state (clean · empty · quiet …) instead of the themed scene. */
  state?: StateId;
}) {
  return (
    <div className={`flex items-center gap-2 text-dim ${className}`}>
      {state ? <TerpState state={state} size={size} /> : <ThemedMark scene={scene} size={size} title="" />}
      <p className="text-[13.5px]">{children}</p>
    </div>
  );
}
