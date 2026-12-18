//! Answer an agent without leaving the current screen: one-tap replies plus a free-text field.
import { useState, type FormEvent } from "react";
import { goIntoSession } from "@/lib/goIntoSession";
import { api } from "@/lib/tauri";
import { SendHorizontal } from "@/shell/icons";
import { useTerp } from "@/store";

/** Each button types its label and presses Enter, exactly as if you had typed the answer. */
const QUICK_REPLIES = ["Yes", "No", "Continue"].map((label) => ({
  label,
  keys: `${label}\r`,
  hint: `Type "${label}" and press Enter`,
}));

export function QuickReply({ sessionId, notificationId }: { sessionId: number; notificationId: number }) {
  const [text, setText] = useState("");
  const pushToast = useTerp((s) => s.pushToast);
  const discard = useTerp((s) => s.discardNotification);

  const send = (keys: string) => {
    api
      .sessionWrite(sessionId, keys)
      .then(() => discard(notificationId))
      .catch((error) =>
        pushToast(`Could not reach the session: ${String(error)}`, "error", [
          { label: "Retry", onClick: () => send(keys) },
          {
            label: "Open session",
            onClick: () => {
              const notification = useTerp
                .getState()
                .notifications.find((item) => item.id === notificationId);
              if (notification) goIntoSession({ id: sessionId, cwd: notification.cwd });
            },
          },
        ]),
      );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) send(`${text}\r`);
  };

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        {QUICK_REPLIES.map((reply) => (
          <button
            key={reply.label}
            className="btn-ghost !py-0.5 !px-2 text-[12.5px]"
            title={reply.hint}
            onClick={() => send(reply.keys)}
          >
            {reply.label}
          </button>
        ))}
      </div>
      <form className="flex items-center gap-1" onSubmit={submit}>
        <input
          className="flex-1 min-w-0 h-7 px-2 rounded-sm border border-border bg-panel2 text-[13px] text-text outline-none focus:border-accent/60"
          placeholder="Reply to the agent…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="p-1.5 rounded-sm text-accent hover:bg-accent-soft disabled:opacity-40"
          disabled={!text.trim()}
          title="Send (Enter)"
        >
          <SendHorizontal size={14} />
        </button>
      </form>
    </div>
  );
}

/** The agent's question, shown above the reply controls. */
export function QuestionSummary({ lines }: { lines: string[] | undefined }) {
  if (!lines || lines.length === 0) return null;
  return (
    <pre
      className="mt-2 max-h-[132px] overflow-y-auto whitespace-pre-wrap break-words rounded-sm border border-border/70 bg-panel2/70 px-2 py-1.5 mono text-[12px] leading-snug text-text2"
      title="What the agent is waiting on"
    >
      {lines.join("\n")}
    </pre>
  );
}
