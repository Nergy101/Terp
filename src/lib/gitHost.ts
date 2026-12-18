//! Recognise the git host behind a remote URL (GitHub, Azure DevOps, GitLab, Codeberg, Gitea, …).

export type GitHostKind =
  "github" | "azure-devops" | "gitlab" | "codeberg" | "gitea" | "forgejo" | "bitbucket" | "generic";

export interface GitRemote {
  kind: GitHostKind;
  /** Display name of the host ("GitHub", "Azure DevOps", or the bare hostname for unknown hosts). */
  hostLabel: string;
  /** Short repo identity for display: "owner/repo" (Azure DevOps: "project/repo"). */
  repo: string;
  /** The repository's page in a browser (https, no credentials). */
  webUrl: string;
}

const HOST_LABELS: Record<Exclude<GitHostKind, "generic">, string> = {
  github: "GitHub",
  "azure-devops": "Azure DevOps",
  gitlab: "GitLab",
  codeberg: "Codeberg",
  gitea: "Gitea",
  forgejo: "Forgejo",
  bitbucket: "Bitbucket",
};

/** Split `https://user@host/a/b.git`, `ssh://git@host:22/a/b` and scp-style `git@host:a/b.git` into host + path. */
function splitRemote(url: string): { host: string; path: string } | null {
  const scp = url.match(/^[^@/\s]+@([^:/\s]+):(.+)$/);
  if (scp) return { host: scp[1].toLowerCase(), path: scp[2] };
  const standard = url.match(/^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i);
  if (standard) return { host: standard[1].toLowerCase(), path: standard[2] };
  return null;
}

function kindOfHost(host: string): GitHostKind {
  if (host === "github.com" || host.endsWith(".github.com")) return "github";
  if (host === "dev.azure.com" || host === "ssh.dev.azure.com" || host.endsWith(".visualstudio.com")) {
    return "azure-devops";
  }
  if (host.includes("gitlab")) return "gitlab";
  if (host === "codeberg.org") return "codeberg";
  if (host === "bitbucket.org") return "bitbucket";
  if (host.includes("forgejo")) return "forgejo";
  if (host.includes("gitea")) return "gitea";
  return "generic";
}

/** "org/project/_git/repo" or "v3/org/project/repo" → "project/repo". */
function azureRepo(path: string): string {
  const parts = path
    .replace(/^v3\//, "")
    .split("/")
    .filter((p) => p && p !== "_git");
  return parts.slice(-2).join("/");
}

function plainRepo(path: string): string {
  return path.split("/").filter(Boolean).slice(-2).join("/");
}

/** Browser address of the repo: Azure's ssh form `v3/org/project/repo` maps to `dev.azure.com/org/project/_git/repo`. */
function webAddress(kind: GitHostKind, host: string, path: string): string {
  if (kind === "azure-devops") {
    if (path.startsWith("v3/")) {
      const [org, project, repo] = path.slice(3).split("/");
      return `https://dev.azure.com/${org}/${project}/_git/${repo}`;
    }
    return `https://${host.replace(/^ssh\./, "")}/${path}`;
  }
  return `https://${host}/${path}`;
}

/** Null when the URL isn't recognisable as a remote. Credentials in the URL are never part of the result. */
export function parseGitRemote(url: string | null | undefined): GitRemote | null {
  const parts = url ? splitRemote(url.trim()) : null;
  if (!parts) return null;
  const kind = kindOfHost(parts.host);
  const path = parts.path.replace(/\.git\/?$/, "").replace(/\/$/, "");
  return {
    kind,
    hostLabel: kind === "generic" ? parts.host : HOST_LABELS[kind],
    repo: kind === "azure-devops" ? azureRepo(path) : plainRepo(path),
    webUrl: webAddress(kind, parts.host, path),
  };
}

export type HostPage = "repo" | "new-pull-request";

const encode = encodeURIComponent;

/** Where to send the browser: the repo itself, or the "open a pull request for this branch" page. */
export function hostPageUrl(remote: GitRemote, page: HostPage, branch: string | null): string {
  if (page === "repo" || !branch) return remote.webUrl;
  switch (remote.kind) {
    case "github":
      return `${remote.webUrl}/pull/new/${encode(branch)}`;
    case "gitlab":
      return `${remote.webUrl}/-/merge_requests/new?merge_request[source_branch]=${encode(branch)}`;
    case "azure-devops":
      return `${remote.webUrl}/pullrequestcreate?sourceRef=${encode(branch)}`;
    case "bitbucket":
      return `${remote.webUrl}/pull-requests/new?source=${encode(branch)}`;
    case "codeberg":
    case "gitea":
    case "forgejo":
      return `${remote.webUrl}/compare/${encode(branch)}`;
    default:
      return remote.webUrl;
  }
}
