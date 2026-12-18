//! Per-agent environment variables (`[agent_env.<agent>]` in the config):
//! parse/format the `KEY=value` lines edited in Settings.

/** Parse `KEY=value` lines (blank lines and `#` comments skipped). */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!key) continue;
    out[key] = line.slice(eq + 1).trim();
  }
  return out;
}

/** Render an env map as sorted `KEY=value` lines for editing. */
export function formatEnvText(env: Record<string, string> | undefined | null): string {
  if (!env) return "";
  return Object.keys(env)
    .sort()
    .map((k) => `${k}=${env[k]}`)
    .join("\n");
}
