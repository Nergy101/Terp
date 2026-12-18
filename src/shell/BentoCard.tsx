//! Bento card wrapper for Home.
import type { ReactNode } from "react";
import { TerpLoader } from "@/shell/TerpLoader";

/** The windmill with turning sails. It is at least 16 px (pixel art), so small spinners get a negative margin that keeps their layout footprint at `size`. */
export function Spinner({ size = 12, className = "" }: { size?: number; className?: string }) {
  const pad = Math.max(0, 16 - size) / 2;
  return (
    <span className={`inline-flex shrink-0 ${className}`} style={{ margin: -pad }}>
      <TerpLoader size={Math.max(16, size)} />
    </span>
  );
}

export function BentoCard({
  title,
  titleAside,
  action,
  children,
  className = "",
  loading = false,
  tutorialId,
}: {
  title: string;
  /** Optional control rendered right next to the title text (left side). */
  titleAside?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Show a spinner in the card header while its data is being fetched. */
  loading?: boolean;
  /** Stable target used by the first-run Home tutorial spotlight. */
  tutorialId?: string;
}) {
  return (
    <div
      data-tutorial={tutorialId}
      className={`card p-4 sm:p-5 min-h-[150px] min-w-0 flex flex-col ${className}`}
    >
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-border gap-2">
        <div className="flex items-center gap-2 text-[13px] uppercase tracking-[0.07em] text-faint font-semibold min-w-0">
          {title}
          {loading && <Spinner size={12} />}
          {titleAside && <span className="normal-case tracking-normal font-normal">{titleAside}</span>}
        </div>
        {action}
      </div>
      {/* Fills the card so content can pin itself to the bottom (e.g. pagination with mt-auto). */}
      <div className="flex-1 min-h-0 flex flex-col">{children}</div>
    </div>
  );
}
