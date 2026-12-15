//! When may Terp interrupt you? Decides popup / system notification / sound for a new alert.

export const SNOOZE_MS = 30 * 60 * 1000;

export interface AlertPolicy {
  doNotDisturb: boolean;
  /** Session id → unix ms until which that session's alerts stay silent. */
  snoozedUntil: Record<number, number>;
}

export function isSnoozed(policy: AlertPolicy, sessionId: number, now: number): boolean {
  return (policy.snoozedUntil[sessionId] ?? 0) > now;
}

/** Popups, system notifications and sounds all follow this; the entry still lands in the notification list. */
export function mayInterrupt(policy: AlertPolicy, sessionId: number, now: number): boolean {
  return !policy.doNotDisturb && !isSnoozed(policy, sessionId, now);
}
