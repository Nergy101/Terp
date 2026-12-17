//! Right context panel — project, sessions inspector, git actions, worktrees.
import { PendingDots, PendingIcon, usePending } from "@/shell/Pending";
import { fileManagerName } from "@/lib/platform";
import { timeAgo } from "@/lib/time";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTerp } from "@/store";
import { api, type AgentSession } from "@/lib/tauri";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { isAgentCli, sessionsForProject, sessionsForRoot } from "@/lib/agents";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Plus,
  RefreshCw,
  TerminalSquare,
  Trash2,
} from "@/shell/icons";

function SessionCards({
  sessions,
  onCopy,
  onJump,
}: {
  sessions: AgentSession[];
  onCopy: (s: AgentSession) => void;
  onJump: (id: number) => void;
}) {
  return (
    <ul className="space-y-1.5">
      {sessions.map((s) => (
        <li key={s.id} className="rounded-sm border border-border/70 bg-panel2/40 px-1.5 py-1">
          <div className="flex items-center gap-1.5">
            <ProjectLogo cwd={s.cwd} agent={s.cli} size={12} className="shrink-0" />
            <span className="mono text-[13px] text-text2">{s.cli}</span>
            {isAgentCli(s.cli) && (
              <span className="chip !py-0 !px-1 text-[10.5px] text-accent">agent</span>
            )}
            <span className="ml-auto mono text-[11px] text-faint">
              {s.pid != null ? `pid ${s.pid}` : "—"}
            </span>
          </div>
          {s.goal && (
            <div className="text-[12px] text-faint truncate mt-0.5" title={s.goal}>
              {s.goal}
            </div>
          )}
          <div className="flex items-center gap-1 mt-1 text-[11px] text-dim">
            <span>started {timeAgo(s.started_at)}</span>
            <button
              className="ml-auto p-0.5 rounded-sm text-faint hover:text-accent"
              title={`Copy: cd ${s.cwd} && ${s.cli}`}
              onClick={() => onCopy(s)}
            >
              <Copy size={10} />
            </button>
            <button
              className="p-0.5 rounded-sm text-faint hover:text-accent"
              title={`Go to this session (${s.cwd})`}
              onClick={() => onJump(s.id)}
            >
              <TerminalSquare size={10} />
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ContextPanel() {
  const { selectedProject, selectedRoot, projects, setMode, setFocusTab, setFocusSessionId, pushToast } = useTerp();
  const qc = useQueryClient();
  const [newBranch, setNewBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const { pending, run } = usePending();
  const [commitMsg, setCommitMsg] = useState("");
  const [branchSel, setBranchSel] = useState("");

  const cwd = selectedProject?.path ?? null;

  const { data: worktrees } = useQuery({
    queryKey: ["worktrees", cwd],
    queryFn: () => api.listWorktrees(cwd!),
    enabled: !!cwd,
    refetchInterval: 5000,
  });
  const { data: branches } = useQuery({
    queryKey: ["branches", cwd],
    queryFn: () => api.gitBranches(cwd!),
    enabled: !!cwd,
    refetchInterval: 8000,
  });
  const { data: sessions } = useQuery({
    queryKey: ["sessions"],
    queryFn: api.listSessions,
    refetchInterval: 1500,
  });

  useEffect(() => {
    setBranchSel(selectedProject?.branch ?? "");
    setCommitMsg("");
  }, [selectedProject?.path, selectedProject?.branch]);

  /** Spawn a shell in `dir` and jump into it (Sessions tab of this project). */
  const newSessionIn = async (dir: string) => {
    try {
      const id = await api.spawnAgent("zsh", dir, ["-l"]);
      qc.invalidateQueries({ queryKey: ["sessions"] });
      setFocusSessionId(id);
      setFocusTab("sessions");
    } catch (e) {
      pushToast(`Could not open session in ${dir}: ${String(e)}`, "error");
    }
  };

  if (!selectedProject && selectedRoot) {
    const rootSessions: AgentSession[] = sessionsForRoot(
      (sessions ?? []).filter((s) => s.status === "running"),
      selectedRoot,
      projects.map((x) => x.path),
    );
    const label = selectedRoot.split("/").pop() || selectedRoot;
    return (
      <div className="h-full overflow-y-auto p-3 text-[14px]">
        <div className="card p-3 mb-2">
          <div className="font-semibold text-text mb-1 flex items-center gap-1.5">
            <Folder size={13} className="text-accent" /> {label}
            <span className="chip !py-0 !px-1.5 text-[10.5px] text-faint">folder</span>
          </div>
          <div className="mono text-[13px] text-faint truncate" title={selectedRoot}>
            {selectedRoot}
          </div>
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            <button
              className="btn-ghost !py-0.5 !px-2 text-[12.5px] inline-flex items-center gap-1"
              onClick={() => api.openInEditor(selectedRoot).catch((e) => pushToast(`Editor: ${e}`, "error"))}
            >
              <FolderOpen size={11} /> Editor
            </button>
            <button
              className="btn-ghost !py-0.5 !px-2 text-[12.5px] inline-flex items-center gap-1"
              onClick={() => newSessionIn(selectedRoot)}
            >
              <TerminalSquare size={11} /> Shell
            </button>
            <button
              className="btn-ghost !py-0.5 !px-2 text-[12.5px] inline-flex items-center gap-1"
              title={`Reveal in ${fileManagerName()}`}
              onClick={() => api.revealInFileManager(selectedRoot).catch(() => {})}
            >
              <ExternalLink size={11} /> {fileManagerName()}
            </button>
          </div>
        </div>

        {/* Sessions living in the folder root (e.g. agent cleanup runs) */}
        <div className="card p-3 mb-2">
          <div className="flex items-center gap-1.5 mb-1.5">
            <span className="text-[12px] uppercase tracking-wide text-faint">Sessions</span>
            <span className="text-[12px] text-dim ml-auto">{rootSessions.length}</span>
          </div>
          {rootSessions.length === 0 ? (
            <div className="text-[12.5px] text-dim">No running sessions in this folder root.</div>
          ) : (
            <SessionCards
              sessions={rootSessions}
              onCopy={(s) => {
                const text = `cd ${JSON.stringify(s.cwd)} && ${s.cli}`;
                navigator.clipboard?.writeText(text).then(
                  () => pushToast("Copied command", "ok"),
                  () => pushToast("Copy failed", "error"),
                );
              }}
              onJump={(id) => {
                setFocusSessionId(id);
                setFocusTab("sessions");
              }}
            />
          )}
        </div>
        <p className="text-[12px] text-dim px-1">
          This folder is a workspace root, not a git repository itself. Pick a project in the
          sidebar for branch, diff and worktree actions.
        </p>
      </div>
    );
  }

  if (!selectedProject) {
    return (
      <div className="h-full flex items-center justify-center text-dim text-[13px] p-4 text-center">
        Select a project to see its context.
      </div>
    );
  }
  const p = selectedProject;
  const projectSessions: AgentSession[] = sessionsForProject(
    (sessions ?? []).filter((s) => s.status === "running"),
    p.path,
    projects.map((x) => x.path),
  );

  const git = (op: "fetch" | "pull" | "push", label: string) =>
    run(op, async () => {
      try {
        const out = await api.gitOp(p.path, op);
        qc.invalidateQueries({ queryKey: ["scan"] });
        qc.invalidateQueries({ queryKey: ["diff", p.path] });
        qc.invalidateQueries({ queryKey: ["branches", p.path] });
        pushToast(out ? out.split("\n").slice(-1)[0] : `${label} ok`, "ok");
      } catch (e) {
        pushToast(`${label} failed: ${String(e)}`, "error");
      }
    });

  const commit = () => {
    const msg = commitMsg.trim();
    if (!msg) return;
    return run("commit", async () => {
      try {
        await api.gitCommitAll(p.path, msg);
        setCommitMsg("");
        qc.invalidateQueries({ queryKey: ["scan"] });
        qc.invalidateQueries({ queryKey: ["diff", p.path] });
        pushToast(`Committed: ${msg.split("\n")[0]}`, "ok");
      } catch (e) {
        pushToast(`Commit failed: ${String(e)}`, "error");
      }
    });
  };

  const openPr = () =>
    run("pr", async () => {
      try {
        const url = await api.gitCreatePr(p.path);
        pushToast(url ? `PR: ${url.split("\n").pop()}` : "PR created", "ok");
      } catch (e) {
        pushToast(`Create PR failed: ${String(e)}`, "error");
      }
    });

  const switchBranch = async () => {
    const target = branchSel.trim();
    if (!target || target === p.branch) return;
    try {
      await api.gitCheckout(p.path, target, false);
      qc.invalidateQueries({ queryKey: ["scan"] });
      qc.invalidateQueries({ queryKey: ["diff", p.path] });
      qc.invalidateQueries({ queryKey: ["branches", p.path] });
      pushToast(`Switched to ${target}`, "ok");
    } catch (e) {
      pushToast(`Checkout failed: ${String(e)}`, "error");
    }
  };

  const createWorktree = async () => {
    const branch = newBranch.trim();
    if (!branch || busy) return;
    setBusy(true);
    try {
      const out = await api.createWorktree(p.path, branch);
      qc.invalidateQueries({ queryKey: ["worktrees", cwd] });
      qc.invalidateQueries({ queryKey: ["scan"] });
      setNewBranch("");
      pushToast(`Created worktree ${out}`, "ok");
    } catch (e) {
      pushToast(`Could not create worktree: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const removeWorktree = async (branch: string, path: string) => {
    try {
      await api.removeWorktree(p.path, branch);
      qc.invalidateQueries({ queryKey: ["worktrees", cwd] });
      pushToast(`Removed worktree ${path}`, "ok");
    } catch (e) {
      pushToast(`Could not remove worktree: ${String(e)}`, "error");
    }
  };

  const copySessionInfo = (s: AgentSession) => {
    const text = `cd ${JSON.stringify(s.cwd)} && ${s.cli}`;
    navigator.clipboard?.writeText(text).then(
      () => pushToast("Copied command", "ok"),
      () => pushToast("Copy failed", "error"),
    );
  };

  const extraWorktrees = (worktrees ?? []).filter(
    (w) => w.path !== p.path && !w.path.endsWith("/" + p.name),
  );

  return (
    <div className="h-full overflow-y-auto p-3 text-[14px]">
      {/* Project header + quick actions */}
      <div className="card p-3 mb-2">
        <div className="font-semibold text-text mb-1">{p.name}</div>
        <div className="mono text-[13px] text-faint truncate" title={p.path}>
          {p.path}
        </div>
        <div className="flex items-center gap-2 mt-2 flex-wrap">
          <button
            className="btn-ghost !py-0.5 !px-2 text-[12.5px] inline-flex items-center gap-1"
            onClick={() => api.openInEditor(p.path).catch((e) => pushToast(`Editor: ${e}`, "error"))}
          >
            <FolderOpen size={11} /> Editor
          </button>
          <button
            className="btn-ghost !py-0.5 !px-2 text-[12.5px] inline-flex items-center gap-1"
            onClick={() => newSessionIn(p.path)}
          >
            <TerminalSquare size={11} /> Shell
          </button>
          <button
            className="btn-ghost !py-0.5 !px-2 text-[12.5px] inline-flex items-center gap-1"
            title={`Reveal in ${fileManagerName()}`}
            onClick={() => api.revealInFileManager(p.path).catch(() => {})}
          >
            <ExternalLink size={11} /> {fileManagerName()}
          </button>
        </div>
      </div>

      {/* Sessions inspector — live sessions of this project with metadata */}
      <div className="card p-3 mb-2">
        <div className="flex items-center gap-1.5 mb-1.5">
          <span className="text-[12px] uppercase tracking-wide text-faint">Sessions</span>
          <span className="text-[12px] text-dim ml-auto">{projectSessions.length}</span>
        </div>
        {projectSessions.length === 0 ? (
          <div className="text-[12.5px] text-dim">No running sessions.</div>
        ) : (
          <SessionCards
            sessions={projectSessions}
            onCopy={copySessionInfo}
            onJump={(id) => {
              setFocusSessionId(id);
              setFocusTab("sessions");
            }}
          />
        )}
      </div>

      {/* Branch + git actions */}
      <div className="card p-3 mb-2">
        <div className="text-[12px] uppercase tracking-wide text-faint mb-1.5">Branch</div>
        <div className="flex items-center gap-1.5">
          <select
            className="flex-1 min-w-0 bg-panel2 border border-border rounded-sm text-[12.5px] text-muted px-1.5 py-0.5 outline-none hover:border-border-strong mono"
            value={branchSel}
            onChange={(e) => setBranchSel(e.target.value)}
            title="Switch branch"
          >
            {(branches ?? []).length === 0 && <option value={p.branch ?? ""}>{p.branch ?? "—"}</option>}
            {(branches ?? []).map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
                {b.current ? " (current)" : ""}
              </option>
            ))}
          </select>
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12px] disabled:opacity-40"
            disabled={!branchSel || branchSel === p.branch}
            onClick={switchBranch}
            title="Checkout selected branch"
          >
            Go
          </button>
        </div>
        <div className="flex gap-2 mt-1.5 text-[13px]">
          <span className={p.dirty ? "text-warn" : "text-faint"}>
            {p.dirty ? "dirty" : "clean"}
          </span>
          {p.ahead > 0 && <span className="text-ok">↑{p.ahead}</span>}
          {p.behind > 0 && <span className="text-danger">↓{p.behind}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 mt-2">
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12px] inline-flex items-center gap-1"
            onClick={() => git("fetch", "Fetch")}
            title="git fetch --prune"
          >
            <PendingIcon pending={pending === "fetch"} size={10}>
              <RefreshCw size={10} />
            </PendingIcon>{" "}
            Fetch
            <PendingDots pending={pending === "fetch"} />
          </button>
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12px] inline-flex items-center gap-1"
            onClick={() => git("pull", "Pull")}
            title="git pull --ff-only"
          >
            <PendingIcon pending={pending === "pull"} size={10}>
              <ArrowDownToLine size={10} />
            </PendingIcon>{" "}
            Pull
            <PendingDots pending={pending === "pull"} />
          </button>
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12px] inline-flex items-center gap-1"
            onClick={() => git("push", "Push")}
            title="git push"
          >
            <PendingIcon pending={pending === "push"} size={10}>
              <ArrowUpFromLine size={10} />
            </PendingIcon>{" "}
            Push
            <PendingDots pending={pending === "push"} />
          </button>
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12px] inline-flex items-center gap-1 ml-auto"
            onClick={openPr}
            title="Create a pull request with gh pr create --fill"
          >
            <PendingIcon pending={pending === "pr"} size={10}>
              <GitPullRequest size={10} />
            </PendingIcon>{" "}
            PR
            <PendingDots pending={pending === "pr"} />
          </button>
        </div>
        {/* Commit */}
        <div className="flex items-center gap-1 mt-2">
          <input
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            placeholder={p.dirty ? "commit message…" : "commit message (nothing to commit)"}
            className="flex-1 min-w-0 bg-input border border-border rounded-sm px-1.5 py-0.5 text-[12.5px] text-text outline-none focus:border-accent/50"
          />
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12px] inline-flex items-center gap-1 disabled:opacity-40"
            disabled={!commitMsg.trim() || !p.dirty}
            onClick={commit}
            title="git add -A && git commit -m"
          >
            <PendingIcon pending={pending === "commit"} size={11}>
              <GitCommitHorizontal size={11} />
            </PendingIcon>{" "}
            Commit
            <PendingDots pending={pending === "commit"} />
          </button>
        </div>
      </div>

      {/* Worktrees */}
      <div className="card p-3 mb-2">
        <div className="flex items-center gap-1.5 mb-1.5">
          <GitBranch size={11} className="text-faint" />
          <span className="text-[12px] uppercase tracking-wide text-faint">Worktrees</span>
          <span className="text-[12px] text-dim ml-auto">{extraWorktrees.length}</span>
        </div>
        {extraWorktrees.length === 0 ? (
          <div className="text-[12.5px] text-dim">No extra worktrees.</div>
        ) : (
          <ul className="space-y-1">
            {extraWorktrees.map((w) => (
              <li key={w.path} className="flex items-center gap-1.5 text-[12.5px]">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${w.dirty ? "bg-warn" : "bg-dim"}`}
                />
                <span className="mono text-muted truncate" title={w.path}>
                  {w.branch || w.path}
                </span>
                <button
                  className="ml-auto text-faint hover:text-accent p-0.5"
                  title="Start a shell session in this worktree"
                  onClick={() => newSessionIn(w.path)}
                >
                  <TerminalSquare size={11} />
                </button>
                <button
                  className="text-faint hover:text-danger p-0.5"
                  title="Remove worktree"
                  onClick={() => removeWorktree(w.branch, w.path)}
                >
                  <Trash2 size={11} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-1 mt-2">
          <input
            value={newBranch}
            onChange={(e) => setNewBranch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") createWorktree();
            }}
            placeholder="new branch name…"
            className="flex-1 min-w-0 bg-input border border-border rounded-sm px-1.5 py-0.5 text-[12.5px] mono text-text outline-none focus:border-accent/50"
          />
          <button
            className="btn-ghost !py-0.5 !px-1.5 text-[12.5px] inline-flex items-center gap-1 disabled:opacity-50"
            disabled={!newBranch.trim() || busy}
            onClick={createWorktree}
            title="Create a worktree for this branch"
          >
            <Plus size={11} />
          </button>
        </div>
      </div>

      {p.last_commit && (
        <div className="card p-3 mb-2">
          <div className="text-[12px] uppercase tracking-wide text-faint mb-1.5">Last commit</div>
          <div className="mono text-[13px] text-muted">{p.last_commit}</div>
        </div>
      )}
      {p.remote && (
        <a
          href={
            p.remote.startsWith("git@")
              ? p.remote.replace("git@", "https://").replace(":", "/").replace(".git", "")
              : p.remote.replace(".git", "")
          }
          className="flex items-center gap-1 text-[13px] text-accent hover:underline"
        >
          <ExternalLink size={11} /> remote
        </a>
      )}
    </div>
  );
}
