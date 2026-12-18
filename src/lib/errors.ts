//! Centralized error reporting: every caught error funnels through here so the
//! UI surfaces it consistently (error toast) and logs it (console).
import { useTerp, type ToastAction } from "@/store";

/** Report an error to the user (toast) and the console. Safe to call anywhere. */
export function reportError(err: unknown, context?: string, actions: ToastAction[] = []) {
  const msg = err instanceof Error ? err.message : String(err);
  const text = context ? `${context}: ${msg}` : msg;
  console.error(`[terp]${context ? ` ${context}` : ""}`, err);
  useTerp.getState().pushToast(text, "error", actions);
}
