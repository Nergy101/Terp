//! Settings → Dependencies: every external CLI Terp uses, whether it is
//! installed on this machine, and a link to its install page on the docs site.
import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { api, type DependencyStatus } from "@/lib/tauri";
import { CheckCircle2, ExternalLink, XCircle } from "@/shell/icons";

/** Docs page listing every dependency with install links (same catalog as `terp doctor`). */
const DOCS_DEPS_URL = "https://nergy101.github.io/Terp/docs/dependencies";

function openUrl(url: string) {
  // Plugin-shell's open() hands the URL to the OS browser.
  open(url).catch(() => window.open(url, "_blank", "noopener"));
}

/** Badge text for one dependency row: installed, or missing (optional ones say so). */
export function depBadge(d: Pick<DependencyStatus, "installed" | "required">): string {
  if (d.installed) return "installed";
  return d.required ? "not installed" : "not installed (optional)";
}

export function DepsPanel({ active }: { active: boolean }) {
  const [deps, setDeps] = useState<DependencyStatus[] | null>(null);

  const refresh = useCallback(() => {
    api
      .dependencyStatus()
      .then(setDeps)
      .catch(() => setDeps([]));
  }, []);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  return (
    <div className="px-4 py-3 border-b border-border shrink-0">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[14px] uppercase tracking-[0.07em] text-faint font-semibold">Dependencies</div>
        <button
          className="inline-flex items-center gap-1 text-[12.5px] text-dim hover:text-text"
          onClick={() => openUrl(DOCS_DEPS_URL)}
          title="Open the install guides on the Terp docs site"
        >
          Install guides <ExternalLink size={11} />
        </button>
      </div>
      {deps === null ? (
        <div className="text-[14px] text-dim">Checking…</div>
      ) : (
        <ul className="space-y-1.5">
          {deps.map((d) => (
            <li key={d.label} className="flex items-center gap-2.5 flex-wrap">
              {d.installed ? (
                <span
                  className="inline-flex items-center gap-1 text-ok text-[13px] font-medium shrink-0"
                  title={d.found.join("\n")}
                >
                  <CheckCircle2 size={13} /> {depBadge(d)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-danger text-[13px] font-medium shrink-0">
                  <XCircle size={13} /> {depBadge(d)}
                </span>
              )}
              <span className="text-[14px] text-text font-medium">{d.label}</span>
              <span className="text-[12.5px] text-dim truncate" title={d.purpose}>
                {d.purpose}
              </span>
              <button
                className="ml-auto inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline shrink-0"
                onClick={() => openUrl(d.docs_url)}
                title={`Install guide for ${d.label} on the docs site`}
              >
                Install <ExternalLink size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[12.5px] text-dim mt-2">
        Terp launches the tools already on your PATH — it bundles none of them.{" "}
        <span className="mono">terp doctor</span> checks the same list from a terminal.
      </p>
    </div>
  );
}
