//! Lines shown under the loading spinner while Terp scans your folders.

export const LOADING_QUIPS = [
  "Untangling the mooring lines…",
  "Asking the harbor master for a berth…",
  "Counting your git repositories (it's a lot)…",
  "Polishing the commit history…",
  "Teaching the agents to dock politely…",
  "Checking which branches drifted out to sea…",
  "Waking up the lighthouse keeper…",
  "Sorting the crates: dirty on the left, clean on the right…",
  "Convincing the tide to come in a little faster…",
  "Looking for that one worktree you forgot about…",
  "Fetching the latest from the open sea…",
  "Feeding the seagulls. They'll push to main otherwise…",
];

/** A random quip other than `current`, so two in a row are never the same. */
export function nextQuipIndex(current: number, count: number, random: () => number = Math.random): number {
  if (count <= 1) return 0;
  const next = Math.floor(random() * (count - 1));
  return next >= current ? next + 1 : next;
}
