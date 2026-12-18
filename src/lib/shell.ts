//! Small shell-string helpers used when copying commands for external terminals.

/** Quote one value for POSIX shells without allowing spaces or metacharacters to split it. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}
