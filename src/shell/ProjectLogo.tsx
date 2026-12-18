//! A session's logo in the session lists: the owning project's `.ico` (auto-picked
//! or chosen in Project settings) when there is one, else the agent's brand mark.
import { AgentLogo } from "@/shell/AgentLogo";
import { useProjectLogo } from "@/lib/projectLogos";

export interface ProjectLogoProps {
  /** The session's working directory — used to find the owning project. */
  cwd?: string | null;
  /** Agent CLI, used for the fallback brand mark (and the "none" choice). */
  agent?: string | null;
  size?: number;
  className?: string;
  /** Tooltip (e.g. the agent CLI name) on the logo wrapper. */
  title?: string;
  /** When the project has no `.ico` (or the override is "none"): fall back to the
   *  agent icon (default) or render nothing (`false`) — project cards pass `false`. */
  fallbackAgent?: boolean;
}

export function ProjectLogo({
  cwd,
  agent,
  size = 16,
  className,
  title,
  fallbackAgent = true,
}: ProjectLogoProps) {
  const dataUrl = useProjectLogo(cwd);
  if (!dataUrl && !fallbackAgent) return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${className ?? ""}`}
      style={{ width: size, height: size }}
      title={title}
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          alt=""
          draggable={false}
          className="rounded-[2px]"
          style={{ width: size, height: size, objectFit: "contain" }}
        />
      ) : (
        <AgentLogo agent={agent} size={size} />
      )}
    </span>
  );
}
