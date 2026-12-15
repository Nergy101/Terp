//! A quiet "nothing here" message with the calm Terp scene beside it.
import type { ReactNode } from "react";
import { ThemedMark } from "@/shell/ThemedMark";

export function EmptyState({
  children,
  className = "",
  size = 32,
  scene = "calm",
}: {
  children: ReactNode;
  className?: string;
  size?: number;
  scene?: "calm" | "night" | "boat" | "windmill" | "hightide" | "village";
}) {
  return (
    <div className={`flex items-center gap-2 text-dim ${className}`}>
      <ThemedMark scene={scene} size={size} title="" />
      <p className="text-[13.5px]">{children}</p>
    </div>
  );
}
