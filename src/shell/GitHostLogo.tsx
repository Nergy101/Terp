//! Logo of a git host (GitHub, Azure DevOps, GitLab, Codeberg, Gitea, …); a generic globe for unknown hosts.
import { Globe } from "@/shell/icons";
import type { GitHostKind } from "@/lib/gitHost";
import { HOST_ICONS } from "@/shell/gitHostIcons";

export function GitHostLogo({
  kind,
  size = 14,
  className = "",
}: {
  kind: GitHostKind;
  size?: number;
  className?: string;
}) {
  if (kind === "generic") return <Globe size={size} className={`shrink-0 text-faint ${className}`} />;
  const icon = HOST_ICONS[kind];
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`shrink-0 ${icon.color ? "" : "text-text2"} ${className}`}
      fill={icon.color ?? "currentColor"}
      aria-hidden
    >
      <path d={icon.path} />
    </svg>
  );
}
