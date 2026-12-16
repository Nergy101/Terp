//! A project as a small card: agent button, name, bookmark, sync state and git-host logo on top;
//! the stack logos and branch below.
import { Bookmark, GitBranch, Split } from "@/shell/icons";
import type { ProjectInfo } from "@/lib/tauri";
import { hostPageUrl, parseGitRemote } from "@/lib/gitHost";
import { open } from "@tauri-apps/plugin-shell";
import { projectHint } from "@/lib/projectHint";
import { AgentLogo } from "@/shell/AgentLogo";
import { GitHostLogo } from "@/shell/GitHostLogo";
import { projectStacks } from "@/lib/stackIcons";
import { StackLogos } from "@/shell/StackLogo";

/** Opens a page of the repo in the browser. A span with role=button: the card around it is a button. */
function openInBrowser(url: string) {
  open(url).catch(() => window.open(url, "_blank", "noopener"));
}

/** The git platform as a logo only (the repo name is in the hover card); click opens the repo on the host,
 *  ⇧-click the "new pull request" page of the current branch. Nothing when there is no remote. */
function HostLogo({ remoteUrl, branch }: { remoteUrl: string | null; branch: string | null }) {
  const remote = parseGitRemote(remoteUrl);
  if (!remote) return null;
  return (
    <span
      role="button"
      tabIndex={0}
      title={`${remote.hostLabel} · ${remote.repo}\nClick: open the repository\n⇧-click: open a pull request for ${branch ?? "this branch"}`}
      className="inline-flex shrink-0 rounded-sm p-0.5 -m-0.5 hover:bg-panel hover:ring-1 hover:ring-accent/40 transition-colors cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        openInBrowser(hostPageUrl(remote, e.shiftKey ? "new-pull-request" : "repo", branch));
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.stopPropagation();
        openInBrowser(hostPageUrl(remote, e.shiftKey ? "new-pull-request" : "repo", branch));
      }}
    >
      <GitHostLogo kind={remote.kind} size={16} />
    </span>
  );
}

function SyncBadges({ p }: { p: ProjectInfo }) {
  return (
    <>
      {p.dirty && <span className="w-2 h-2 rounded-full bg-warn shrink-0" title="Uncommitted changes" />}
      {p.ahead > 0 && <span className="mono text-[12px] text-ok shrink-0">↑{p.ahead}</span>}
      {p.behind > 0 && <span className="mono text-[12px] text-warn shrink-0">↓{p.behind}</span>}
    </>
  );
}

/** Bookmark toggle inside a card (a span, because the card itself is a button). Quiet until it matters:
 *  hidden until you hover the card, unless the item is already bookmarked. */
export function BookmarkToggle({
  bookmarked,
  onToggle,
  what = "project",
}: {
  bookmarked: boolean;
  onToggle: () => void;
  what?: "project" | "folder";
}) {
  return (
    <span
      role="button"
      tabIndex={-1}
      className={`shrink-0 p-1 -m-1 rounded-sm transition-all cursor-pointer ${
        bookmarked ? "text-warn" : "text-faint hover:text-warn opacity-0 group-hover/name:opacity-100"
      }`}
      title={
        bookmarked
          ? "Remove bookmark — drops it from the Bookmarked card"
          : `Bookmark ${what} — pins it to the Bookmarked card`
      }
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <Bookmark size={14} filled={bookmarked} />
    </span>
  );
}

export function ProjectRow({
  p,
  agent,
  bookmarked,
  onToggleBookmark,
  onOpen,
  onOpenSessions,
  onStartAgent,
}: {
  p: ProjectInfo;
  agent: string | null;
  bookmarked: boolean;
  onToggleBookmark: () => void;
  /** Click on the card: opens the project (on its Settings tab). */
  onOpen: () => void;
  /** Click on the project name: opens the project on its Sessions tab. */
  onOpenSessions: () => void;
  /** Start a new agent session (the project's configured agent) and jump into its tab. */
  onStartAgent?: () => void;
}) {
  return (
    <div className="flex items-stretch group min-w-0">
      <button
        className="group/name flex flex-col justify-center gap-1.5 flex-1 min-w-0 min-h-[64px] text-left px-3 py-2 rounded-md bg-panel2/30 border border-border/70 hover:bg-panel2 hover:border-border-strong hover:shadow-sm transition-colors"
        title={projectHint(p, agent, Boolean(onStartAgent))}
        onClick={onOpen}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          {onStartAgent ? (
            <span
              role="button"
              tabIndex={-1}
              className="shrink-0 inline-flex items-center justify-center p-1 rounded-md bg-accent-soft border border-accent/40 text-accent hover:bg-accent hover:text-bg hover:border-accent active:translate-y-px transition-colors cursor-pointer"
              title={`New ${agent ?? "agent"} session in ${p.name} — click to start it now`}
              onClick={(e) => {
                e.stopPropagation();
                onStartAgent();
              }}
            >
              <AgentLogo agent={agent} size={14} className="shrink-0" />
            </span>
          ) : (
            <AgentLogo agent={agent} size={16} className="shrink-0" />
          )}
          {/* The name is its own click target (opens the project) — underline it on hover so it's
              clear the name and the agent button are separate. */}
          <span
            role="button"
            tabIndex={-1}
            className="text-[14.5px] text-text2 truncate group-hover/name:underline underline-offset-2 decoration-accent/70 cursor-pointer"
            title={`Open ${p.name}'s sessions`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenSessions();
            }}
          >
            {p.name}
          </span>
          {p.is_worktree && (
            <span title="Git worktree — a linked checkout of another repository" className="shrink-0 inline-flex text-accent">
              <Split size={13} />
            </span>
          )}
          <BookmarkToggle bookmarked={bookmarked} onToggle={onToggleBookmark} />
          <span className="ml-auto flex items-center gap-2 shrink-0">
            <SyncBadges p={p} />
            <HostLogo remoteUrl={p.remote} branch={p.branch} />
          </span>
        </span>
        <span className="flex items-center gap-2 min-w-0">
          <StackLogos stacks={projectStacks(p)} size={16} />
          <span className="mono text-[12px] text-faint truncate flex items-center gap-1 ml-auto shrink-0 max-w-[45%]">
            <GitBranch size={12} className="shrink-0" />
            <span className="truncate">{p.branch ?? "—"}</span>
          </span>
        </span>
      </button>
    </div>
  );
}
