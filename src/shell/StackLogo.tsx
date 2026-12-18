//! Logo for a detected stack (Angular, Tauri, React, .NET, Deno, …); a neutral code icon when there is none.
import { Code2 } from "@/shell/icons";
import { stackIconUrl, stackLogos } from "@/lib/stackIcons";
import { useTerp } from "@/store";

export function StackLogo({
  stack,
  size = 14,
  className = "",
}: {
  stack: string | null | undefined;
  size?: number;
  className?: string;
}) {
  const theme = useTerp((s) => s.theme);
  const url = stackIconUrl(stack, theme);
  if (!url) return <Code2 size={size} className={`shrink-0 text-faint ${className}`} />;
  return (
    <img
      src={url}
      width={size}
      height={size}
      alt=""
      aria-hidden
      className={`shrink-0 object-contain ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

/** All of a project's stack logos side by side; falls back to one neutral icon when none has a logo. */
export function StackLogos({ stacks, size = 16 }: { stacks: string[]; size?: number }) {
  const theme = useTerp((s) => s.theme);
  if (stacks.length === 0) return null;
  const logos = stackLogos(stacks, theme);
  if (logos.length === 0) return <StackLogo stack={stacks[0]} size={size} />;
  return (
    <span className="inline-flex items-center gap-1" title={`Stack: ${stacks.join(" · ")}`}>
      {logos.map(({ stack, url }) => (
        <img
          key={url}
          src={url}
          alt=""
          aria-hidden
          title={stack}
          width={size}
          height={size}
          className="shrink-0 object-contain"
          style={{ width: size, height: size }}
        />
      ))}
    </span>
  );
}
