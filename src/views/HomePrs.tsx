//! Home → Pull requests: open PRs across every project (via `gh pr list`),
//! with per-PR *Open* / *Let <agent> fix* / *Merge* buttons and header buttons to have an
//! agent fix the detected dependency-bot PRs (*dependabot* / *renovate*) in
//! the folder root — one session per folder, like the worktree cleanup.
import { openProject } from "@/lib/openProject";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-shell";
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  GitPullRequest,
  Loader2,
  Merge,
  AlertTriangle,
  XCircle,
} from "@/shell/icons";
import { api, type PrInfo, type ProjectInfo } from "@/lib/tauri";
import { useTerp } from "@/store";
import { BentoCard, Spinner } from "@/shell/BentoCard";
import { EmptyState } from "@/shell/EmptyState";
import { AgentLogo } from "@/shell/AgentLogo";
import { AgentContextMenu } from "@/shell/AgentContextMenu";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { agentForRoot } from "@/lib/agents";
import { agentDisplayName } from "@/lib/agentCatalog";
import { openWithAgents, useAgentDetection } from "@/lib/agentDetection";

const btn =
  "inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors disabled:opacity-50";

/** One line per PR for the agent prompt context. */
function prContext(pr: PrInfo): string {
  return `- ${pr.repo_name} (${pr.repo}) PR #${pr.number} "${pr.title}" by ${pr.author} [${
    pr.bot ?? "human"
  }] — branch ${pr.head_ref} → ${pr.base_ref}; mergeable: ${pr.mergeable}; checks: ${pr.checks}; url ${pr.url}`;
}

function botBadge(bot: string | null) {
  if (!bot) return null;
  return (
    <span
      className={`chip !py-0 !px-1.5 text-[10.5px] ${
        bot === "dependabot"
          ? "text-accent border-accent/40 bg-accent-soft"
          : "text-warn border-warn/40 bg-warn/10"
      }`}
      title={`Dependency-bot PR (${bot})`}
    >
      <Bot size={10} />
      {bot}
    </span>
  );
}

function MergeState({ pr }: { pr: PrInfo }) {
  if (pr.mergeable === "CONFLICTING")
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] text-danger shrink-0"
        title="Merge conflicts — needs a fix"
      >
        <AlertTriangle size={12} /> conflict
      </span>
    );
  if (pr.mergeable === "MERGEABLE")
    return (
      <span className="inline-flex items-center gap-1 text-[12px] text-ok shrink-0" title="Mergeable">
        <CheckCircle2 size={12} /> mergeable
      </span>
    );
  return (
    <span
      className="inline-flex items-center gap-1 text-[12px] text-faint shrink-0"
      title="GitHub is still computing mergeability"
    >
      <Loader2 size={12} /> checking
    </span>
  );
}

function Checks({ pr }: { pr: PrInfo }) {
  if (pr.checks === "failing")
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] text-danger shrink-0"
        title="CI checks failing"
      >
        <XCircle size={12} /> checks failing
      </span>
    );
  if (pr.checks === "pending")
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] text-warn shrink-0"
        title="CI checks running"
      >
        <Loader2 size={12} /> checks running
      </span>
    );
  if (pr.checks === "passing")
    return (
      <span className="inline-flex items-center gap-1 text-[12px] text-ok shrink-0" title="CI checks passing">
        <CheckCircle2 size={12} /> checks passing
      </span>
    );
  return null;
}

export function HomePrs({ projects }: { projects: ProjectInfo[] }) {
  const { selectProject, selectRoot, setFocusTab, setFocusSessionId, setMode, pushToast } = useTerp();
  const qc = useQueryClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [merging, setMerging] = useState<string | null>(null);

  const {
    data: prs,
    isLoading,
    isFetching,
  } = useQuery({
    queryKey: ["allPrs"],
    queryFn: api.listAllPrs,
    refetchInterval: 30000,
  });
  const { data: cfg } = useQuery({ queryKey: ["config"], queryFn: api.getConfig });
  const { data: detectedAgents } = useAgentDetection();
  const agentChoices = openWithAgents(cfg, detectedAgents);

  const list = useMemo(() => prs ?? [], [prs]);

  /** Group PRs by project (repo path) for display. */
  const groups = useMemo(() => {
    const map = new Map<string, { repo: string; name: string; root: string; items: PrInfo[] }>();
    for (const pr of list) {
      let g = map.get(pr.repo);
      if (!g) {
        const project = projects.find((p) => p.path === pr.repo);
        g = {
          repo: pr.repo,
          name: pr.repo_name,
          root: project?.root ?? pr.repo.replace(/\/[^/]+$/, ""),
          items: [],
        };
        map.set(pr.repo, g);
      }
      g.items.push(pr);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [list, projects]);

  /** Spawn an agent session for a `prs` task in `cwd` and jump into it. */
  const spawnPrAgent = async (
    cwd: string,
    context: string,
    opts: { root?: boolean; project?: ProjectInfo; busyKey: string; label: string; agent?: string },
  ) => {
    if (busyKey) return;
    setBusyKey(opts.busyKey);
    try {
      const res = await api.agentTask(cwd, "prs", undefined, context, opts.agent);
      qc.invalidateQueries({ queryKey: ["allPrs"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      qc.invalidateQueries({ queryKey: ["allHistory"] });
      if (opts.project) selectProject(opts.project);
      else selectRoot(cwd);
      setFocusSessionId(res.session_id);
      setFocusTab("sessions");
      setMode("focus");
      pushToast(`${res.agent} is working on ${opts.label}…`, "working");
    } catch (e) {
      pushToast(`Could not start agent: ${String(e)}`, "error");
    } finally {
      setBusyKey(null);
    }
  };

  /** Header "Let agents fix PRs": ONE session per folder root (e.g. ~/code) with the
   *  context for every open PR in that folder. */
  const fixAllPrs = async (agent?: string) => {
    const botPrs = list;
    if (busyKey || botPrs.length === 0) return;
    setBusyKey("all");
    try {
      // Group by configured folder root (projects under ~/code etc.).
      const byRoot = new Map<string, PrInfo[]>();
      for (const pr of botPrs) {
        const project = projects.find((p) => p.path === pr.repo);
        const root = project?.root ?? pr.repo.replace(/\/[^/]+$/, "");
        const arr = byRoot.get(root) ?? [];
        arr.push(pr);
        byRoot.set(root, arr);
      }
      let started = 0;
      let lastRoot: string | null = null;
      let lastId: number | null = null;
      for (const [root, list] of byRoot) {
        try {
          const res = await api.agentTask(root, "prs", undefined, list.map(prContext).join("\n"), agent);
          started++;
          lastRoot = root;
          lastId = res.session_id;
        } catch (e) {
          pushToast(`Could not start agent in ${root}: ${String(e)}`, "error");
        }
      }
      if (started > 0) {
        qc.invalidateQueries({ queryKey: ["sessions"] });
        qc.invalidateQueries({ queryKey: ["allHistory"] });
        if (lastRoot) selectRoot(lastRoot);
        if (lastId != null) setFocusSessionId(lastId);
        setFocusTab("sessions");
        setMode("focus");
        pushToast(
          `Started ${started} agent session${started === 1 ? "" : "s"} to fix ${botPrs.length} PR${botPrs.length === 1 ? "" : "s"} — one per folder root`,
          "ok",
        );
      }
    } finally {
      setBusyKey(null);
    }
  };

  /** "Fix all" for one project: one agent session in that repo that looks at
   *  every open PR of the project at once. */
  const fixProject = async (g: { repo: string; name: string; items: PrInfo[] }, agent?: string) => {
    if (busyKey || g.items.length === 0) return;
    const project = projects.find((p) => p.path === g.repo);
    await spawnPrAgent(g.repo, g.items.map(prContext).join("\n"), {
      project: project ?? undefined,
      busyKey: `proj:${g.repo}`,
      label: `all ${g.items.length} PR${g.items.length === 1 ? "" : "s"} in ${g.name}`,
      agent,
    });
  };

  /** Per-PR "Fix": one agent session in that project's repo for this PR. */
  const fixOne = async (pr: PrInfo, agent?: string) => {
    const project = projects.find((p) => p.path === pr.repo);
    await spawnPrAgent(pr.repo, prContext(pr), {
      project: project ?? undefined,
      busyKey: `pr:${pr.repo}#${pr.number}`,
      label: `PR #${pr.number}`,
      agent,
    });
  };

  const merge = async (pr: PrInfo) => {
    const key = `${pr.repo}#${pr.number}`;
    if (merging) return;
    setMerging(key);
    try {
      await api.mergePr(pr.repo, pr.number);
      qc.invalidateQueries({ queryKey: ["allPrs"] });
      pushToast(`Merged #${pr.number} ${pr.title.slice(0, 48)}`, "ok");
    } catch (e) {
      pushToast(`Merge failed: ${String(e)}`, "error");
    } finally {
      setMerging(null);
    }
  };

  /** The agent CLI that would handle a PR: its folder's configured agent. */
  const rootOfRepo = new Map(groups.map((g) => [g.repo, g.root]));
  const agentOfPr = (pr: PrInfo) => agentForRoot(cfg, rootOfRepo.get(pr.repo) ?? "");
  /** Distinct agents behind a set of PRs, in order of appearance (one logo each). */
  const agentsOf = (prs: PrInfo[]) => [...new Set(prs.map(agentOfPr))];

  return (
    <BentoCard
      title="Pull requests"
      className="md:col-span-2 min-w-0"
      loading={isLoading || isFetching}
      action={
        <span className="flex items-center gap-2 flex-wrap">
          <span
            className="chip !py-0 !px-2 text-[11px] whitespace-nowrap"
            title={`${list.length} open pull request${list.length === 1 ? "" : "s"}`}
          >
            {list.length}
          </span>
          {list.length > 0 && (
            <AgentContextMenu
              agents={agentChoices}
              onSelect={(agent) => void fixAllPrs(agent)}
              label="Choose an agent to fix all pull requests"
              heading="Fix all with..."
              disabled={!!busyKey}
            >
              <button
                className="inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-accent/40 bg-accent-soft text-[12.5px] text-accent hover:border-accent transition-colors disabled:opacity-50"
                title="Starts one agent session per folder root to fix the open PRs there (resolve conflicts, rebase onto the base branch, merge when green). Right-click to choose another agent."
                disabled={!!busyKey}
                onClick={() => void fixAllPrs()}
              >
                {agentsOf(list).map((a) => (
                  <AgentLogo key={a} agent={a} size={13} />
                ))}
                {busyKey === "all" ? "Asking…" : "Let agents fix PRs"}
              </button>
            </AgentContextMenu>
          )}
        </span>
      }
    >
      {isLoading && !prs ? (
        <ul className="space-y-1.5 py-1">
          {Array.from({ length: 5 }).map((_, i) => (
            <li key={i} className="flex items-center gap-2 px-0.5">
              <Spinner size={11} />
              <div className={`h-2.5 rounded bg-panel2 animate-pulse ${i % 2 === 0 ? "w-2/3" : "w-2/5"}`} />
            </li>
          ))}
        </ul>
      ) : list.length === 0 ? (
        <EmptyState className="py-1">
          No open pull requests across your projects. PRs are fetched with the GitHub CLI (
          <span className="mono">gh pr list</span>).
        </EmptyState>
      ) : (
        <div className="space-y-2">
          {groups.map((g) => (
            <div key={g.repo} className="rounded-sm border border-border/70 bg-panel2/40">
              <div className="flex items-center gap-2 px-2.5 py-1.5">
                <GitPullRequest size={14} className="text-accent shrink-0" />
                <ProjectLogo cwd={g.repo} size={24} className="shrink-0" fallbackAgent={false} />
                <button
                  className="text-[16px] font-semibold text-text hover:text-accent truncate"
                  title={g.repo}
                  onClick={() => {
                    const project = projects.find((p) => p.path === g.repo);
                    if (project) openProject(project, "sessions");
                  }}
                >
                  {g.name}
                </button>
                <AgentLogo agent={cfg ? agentForRoot(cfg, g.root) : null} size={14} className="shrink-0" />
                <span className="text-[12px] text-faint">{g.root.replace(/^\/Users\/[^/]+/, "~")}</span>
                <span className="ml-auto flex items-center gap-2 shrink-0">
                  <span className="text-[12px] text-dim">
                    {g.items.length} PR{g.items.length === 1 ? "" : "s"}
                  </span>
                  <AgentContextMenu
                    agents={agentChoices}
                    currentAgent={agentForRoot(cfg, g.root)}
                    onSelect={(agent) => void fixProject(g, agent)}
                    label={`Choose an agent to fix all pull requests in ${g.name}`}
                    heading="Fix all with..."
                    disabled={!!busyKey}
                  >
                    <button
                      className="inline-flex items-center gap-1 px-2 h-7 rounded-sm border border-accent/40 bg-accent-soft text-[12.5px] text-accent hover:border-accent transition-colors disabled:opacity-50"
                      title={`Start one agent session in ${g.name} that looks at all ${g.items.length} PR${g.items.length === 1 ? "" : "s"} of this project at once (resolve conflicts, rebase, merge when green). Right-click to choose another agent.`}
                      disabled={!!busyKey}
                      onClick={() => void fixProject(g)}
                    >
                      <AgentLogo agent={agentForRoot(cfg, g.root)} size={12} />
                      {busyKey === `proj:${g.repo}`
                        ? "Asking…"
                        : `Let ${agentDisplayName(agentForRoot(cfg, g.root))} fix all (${g.items.length})`}
                    </button>
                  </AgentContextMenu>
                </span>
              </div>
              <ul className="px-2 pb-1.5 space-y-0.5">
                {g.items.map((pr) => {
                  const key = `${pr.repo}#${pr.number}`;
                  const mergeDisabled = pr.mergeable !== "MERGEABLE" || merging !== null || pr.draft;
                  return (
                    <li key={key} className="flex items-center gap-2 py-1 min-w-0 flex-wrap">
                      <span className="mono text-[13px] text-accent shrink-0">#{pr.number}</span>
                      <span
                        className="text-[14px] text-text2 truncate min-w-0 flex-1 basis-[180px]"
                        title={pr.title}
                      >
                        {pr.draft && (
                          <span className="chip !py-0 !px-1.5 text-[10.5px] text-faint mr-1">draft</span>
                        )}
                        {pr.title}
                      </span>
                      {botBadge(pr.bot)}
                      <span className="text-[12px] text-faint shrink-0">{pr.author}</span>
                      <MergeState pr={pr} />
                      <Checks pr={pr} />
                      <span className="flex items-center gap-1 shrink-0 ml-auto">
                        <button
                          className={btn}
                          title="Open the PR on GitHub"
                          onClick={() => open(pr.url).catch(() => window.open(pr.url, "_blank"))}
                        >
                          <ExternalLink size={12} /> Open
                        </button>
                        <AgentContextMenu
                          agents={agentChoices}
                          currentAgent={agentOfPr(pr)}
                          onSelect={(agent) => void fixOne(pr, agent)}
                          label={`Choose an agent to fix PR #${pr.number}`}
                          heading="Fix with..."
                          disabled={!!busyKey}
                        >
                          <button
                            className={`${btn} !text-accent !border-accent/40 hover:!bg-accent-soft`}
                            title={`Start an agent session in ${pr.repo_name} to fix PR #${pr.number}. Right-click to choose another agent.`}
                            disabled={!!busyKey}
                            onClick={() => void fixOne(pr)}
                          >
                            <AgentLogo agent={agentOfPr(pr)} size={12} />
                            {busyKey === `pr:${key}`
                              ? "Starting…"
                              : `Let ${agentDisplayName(agentOfPr(pr))} fix`}
                          </button>
                        </AgentContextMenu>
                        <button
                          className={btn}
                          title={
                            pr.draft
                              ? "Draft PR — can't merge yet"
                              : pr.mergeable !== "MERGEABLE"
                                ? "Not mergeable (conflicts or still checking)"
                                : `Squash-merge PR #${pr.number} (gh pr merge --squash)`
                          }
                          disabled={mergeDisabled}
                          onClick={() => void merge(pr)}
                        >
                          <Merge size={12} />
                          {merging === key ? "Merging…" : "Merge"}
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      {list.length > 0 && (
        <p className="text-[12px] text-dim mt-3">
          <span className="text-muted">Let &lt;agent&gt; fix</span> starts the folder's agent in the project's
          repo to resolve the PR (conflicts, checks, then merge).{" "}
          <span className="text-muted">Let agents fix PRs</span> starts one agent session in each folder root
          with the context for every open PR in that folder — it merges the base branch into each PR branch,
          resolves conflicts (lockfiles etc.), pushes and squash-merges when green, without force-pushing.
        </p>
      )}
    </BentoCard>
  );
}
