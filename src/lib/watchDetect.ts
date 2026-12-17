//! Detects when a session is running a watcher / monitor instead of doing active work.
//! Pure string matching over the tail of the terminal screen: watch commands
//! (cargo watch, vitest --watch, tail -f, kubectl --watch, …) and the status lines
//! they print ("watching for changes", …).

/** Only the last screen lines count — an old `tail -f` mention must not stick.
 *  Wide enough that a long polling command (which wraps over several lines) stays visible. */
const TAIL_LINES = 6;

/** Command lines that mean "this terminal is now a watcher". */
const WATCH_COMMAND =
  /\b(cargo watch|nodemon|vitest watch|jest --watch\w*|pytest-watch|\bptw\b|tail -[fF]\b|docker logs -f|stern\b|kubectl\s+\S+(\s+\S+)*\s+(--watch|-w)\b|watch\s+-[ncd]\b|watch\s+\S+|gh\s+\S+\s+watch)\b|\s--watch\b|\b(for\s+\w+\s+in|while|until)\b[^\n]*\bdo\b[^\n]*\bsleep\s*\d*/i;

/** Status lines watchers and CI monitors print while they wait. */
const WATCH_STATUS =
  /watching for (file )?changes|waiting for (file )?changes|waiting for events|waiting for (the )?(ci|checks?|workflow|deploy|build|jobs?|status)|checks? (are|is)( still)? (pending|in progress|queued)|workflow.*(pending|in progress|queued)|watch mode|press q to quit|\bmonitoring\b|\bpoll(ing)?\b|^[ \t]*(in_progress|queued|waiting|requested|pending)\b/im;

/** True when the screen tail shows a watcher/monitor running rather than active work. */
export function screenLooksLikeWatcher(lines: string[]): boolean {
  const tail = lines.slice(-TAIL_LINES).join("\n");
  return WATCH_COMMAND.test(tail) || WATCH_STATUS.test(tail);
}
