//! Lines shown under the loading spinner while Terp scans your folders.

export const LOADING_QUIPS = [
  // Frisian mound (terp) life
  "Hauling another cartload of clay up the terp…",
  "Asking the terp-dwellers which way the tide is turning…",
  "Checking which branches drifted off into the wad…",
  "Lighting the lantern in the window on top of the mound…",
  "Teaching the agents to keep to the dry side of the dike…",
  "Counting the sheep that graze on your terp…",
  // terp: the dry mound above the tide
  "Climbing the terp to keep your repos dry at high tide…",
  "Piling up another layer of terp, one commit at a time…",
  "Checking the water level around your worktrees…",
  "Keeping your feet dry while the swarm splashes about…",
  // Dutch
  "Draining the polder of stale branches…",
  "Checking the dikes. Nobody puts a finger in them… yet…",
  "Spinning up the windmill (the wind is in your favour)…",
  "Fietsing through your folders, rain jacket on…",
  "Dunking a stroopwafel in the build coffee…",
  "Making things gezellig: dirty repos on the left, clean on the right…",
  "Arranging the tulips by branch name…",
  "Asking Rijkswaterstaat if main will flood…",
  "Doe maar gewoon: no force-push, that's crazy enough…",
  "Sorting your cheese wheels by merge date…",
  "Painting your commit history Delft blue…",
  "Counting your git repositories (het zijn er veel)…",
  "Fetching the latest from the Waddenzee…",
  "Looking for that one worktree you forgot about, hopelijk niet verdronken…",
];

/** A random quip other than `current`, so two in a row are never the same. */
export function nextQuipIndex(current: number, count: number, random: () => number = Math.random): number {
  if (count <= 1) return 0;
  const next = Math.floor(random() * (count - 1));
  return next >= current ? next + 1 : next;
}
