//! A quiet "nothing here" message with the calm Terp scene beside it.
import type { ReactNode } from "react";
import { ThemedMark } from "@/shell/ThemedMark";

export function EmptyState({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex items-center gap-2 text-dim ${className}`}>
      <ThemedMark scene="calm" size={32} title="" />
      <p className="text-[13.5px]">{children}</p>
    </div>
  );
}
