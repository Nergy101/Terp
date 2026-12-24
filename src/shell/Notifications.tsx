//! In-app notification centre: top-right popups for new notifications and a bell with the history.
import { EmptyState } from "@/shell/EmptyState";
import { ProjectLogo } from "@/shell/ProjectLogo";
import { TerpState } from "@/shell/TerpState";
import { useEffect, useMemo, useState } from "react";
import {
  AlarmClock,
  Bell,
  ChevronDown,
  ChevronRight,
  Sparkles,
  BellOff,
  Volume2,
  VolumeX,
  X,
} from "@/shell/icons";
import { QuestionSummary, QuickReply } from "@/shell/QuickReply";
import { markAttentionHandled, snoozeAttention } from "@/lib/attentionActions";
import { useTerp, type AppNotification } from "@/store";
import { goIntoSession } from "@/lib/goIntoSession";

const POPUP_MS = 10_000;
const MAX_POPUPS = 3;

function openNotification(n: AppNotification) {
  useTerp.getState().dismissNotificationPopup(n.id);
  goIntoSession({ id: n.sessionId, cwd: n.cwd });
}

function timeAgo(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}

function Popup({ n }: { n: AppNotification }) {
  const dismiss = useTerp((s) => s.dismissNotificationPopup);
  const snooze = () => {
    snoozeAttention(n.sessionId);
    dismiss(n.id);
  };
  return (
    <div
      role="alert"
      className="popup-countdown pointer-events-auto relative overflow-hidden w-[340px] rounded-md border border-warn/60 bg-panel shadow-lg shadow-black/40 px-3 py-2.5 flex items-start gap-2.5"
    >
      <TerpState state="finished" size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[14px] font-medium text-text">
          <ProjectLogo cwd={n.cwd} size={18} />
          <span className="truncate">{n.title}</span>
        </div>
        <div className="text-[13px] text-muted truncate">{n.body}</div>
        <div className="mt-1.5 flex items-center gap-3">
          <button
            className="text-[13px] text-accent hover:underline"
            onClick={() => openNotification(n)}
            title="Open this session's terminal"
          >
            Go into session
          </button>
          <button
            className="text-[13px] text-faint hover:text-text"
            onClick={() => void markAttentionHandled(n.sessionId)}
            title="Clear this attention request"
          >
            Mark handled
          </button>
        </div>
        <QuestionSummary lines={n.summary} />
        <QuickReply sessionId={n.sessionId} notificationId={n.id} />
      </div>
      <span className="flex flex-col items-center gap-1.5">
        <button className="text-faint hover:text-text" onClick={() => dismiss(n.id)} title="Dismiss">
          <X size={13} />
        </button>
        <button
          className="text-faint hover:text-text"
          onClick={snooze}
          title="Snooze this session's alerts for 30 minutes"
        >
          <AlarmClock size={13} />
        </button>
      </span>
      {/* Running-out bottom border: closes the popup when it has emptied; hovering pauses it. */}
      <div
        className="popup-countdown-bar absolute bottom-0 left-0 h-[3px] w-full bg-warn"
        style={{ animationDuration: `${POPUP_MS}ms` }}
        onAnimationEnd={() => dismiss(n.id)}
      />
    </div>
  );
}

/** Snackbar-style popups, top-right, below the top strip. */
export function NotificationPopups() {
  const panelOpen = useTerp((s) => s.notificationsPanelOpen);
  const notifications = useTerp((s) => s.notifications);
  const popups = notifications.filter((n) => n.popup).slice(0, MAX_POPUPS);
  if (panelOpen || popups.length === 0) return null;
  return (
    <div className="fixed top-14 right-3 z-[70] flex flex-col gap-2 items-end pointer-events-none">
      {popups.map((n) => (
        <Popup key={n.id} n={n} />
      ))}
    </div>
  );
}

function NotificationItem({ n }: { n: AppNotification }) {
  const discard = useTerp((s) => s.discardNotification);
  return (
    <li className="relative border-b border-border hover:bg-panel2 transition-colors">
      <button
        className="w-full text-left pl-4 pr-10 py-3"
        onClick={() => {
          useTerp.getState().setNotificationsPanelOpen(false);
          openNotification(n);
        }}
        title="Open this session's terminal"
      >
        <div className="flex items-center gap-1.5 text-[14px] font-medium text-text">
          <ProjectLogo cwd={n.cwd} size={18} />
          <span className="truncate">{n.title}</span>
        </div>
        <div className="text-[13px] text-muted truncate">{n.body}</div>
        <div className="text-[12px] text-faint mt-0.5">{timeAgo(n.at)}</div>
      </button>
      <div className="pl-4 pr-10 pb-3 -mt-1">
        <QuestionSummary lines={n.summary} />
        <div className="mt-1 flex items-center gap-3">
          <button
            className="text-[12px] text-faint hover:text-text"
            onClick={() => snoozeAttention(n.sessionId)}
            title="Snooze this session's alerts for 30 minutes"
          >
            Snooze
          </button>
          <button
            className="text-[12px] text-faint hover:text-text"
            onClick={() => void markAttentionHandled(n.sessionId)}
            title="Clear this attention request"
          >
            Mark handled
          </button>
        </div>
        <QuickReply sessionId={n.sessionId} notificationId={n.id} />
      </div>
      <button
        className="absolute top-2.5 right-2.5 p-1 rounded-sm text-faint hover:text-text hover:bg-panel"
        onClick={() => discard(n.id)}
        title="Discard this notification"
      >
        <X size={14} />
      </button>
    </li>
  );
}

/** Do-not-disturb and sound switches. */
function AlertToggles() {
  const { doNotDisturb, setDoNotDisturb, soundOn, setSoundOn, aiSummaries, setAiSummaries } = useTerp();
  const base = "p-1.5 rounded-sm transition-colors hover:bg-panel2";
  return (
    <>
      <button
        className={`${base} ${doNotDisturb ? "text-warn" : "text-faint hover:text-text"}`}
        onClick={() => setDoNotDisturb(!doNotDisturb)}
        aria-pressed={doNotDisturb}
        title={
          doNotDisturb
            ? "Do not disturb is on — alerts are only collected here"
            : "Do not disturb: silence popups, system notifications and sound"
        }
      >
        <BellOff size={15} />
      </button>
      <button
        className={`${base} ${soundOn ? "text-accent" : "text-faint hover:text-text"}`}
        onClick={() => setSoundOn(!soundOn)}
        aria-pressed={soundOn}
        title={soundOn ? "Sound on — click to mute" : "Play a watery blub when an agent needs attention"}
      >
        {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
      </button>
      <button
        className={`${base} ${aiSummaries ? "text-accent" : "text-faint hover:text-text"}`}
        onClick={() => setAiSummaries(!aiSummaries)}
        aria-pressed={aiSummaries}
        title={
          aiSummaries
            ? "Agent-written summaries and session titles are on — the project's agent sees the terminal text. Click to turn off"
            : "Let the project's agent write short summaries and session titles (sends terminal text to that agent)"
        }
      >
        <Sparkles size={15} />
      </button>
    </>
  );
}

/** Notifications grouped by project (cwd), with collapsible headers. */
function NotificationGroups({ notifications }: { notifications: AppNotification[] }) {
  const groups = useMemo(() => {
    const byCwd = new Map<string, AppNotification[]>();
    for (const n of notifications) {
      const arr = byCwd.get(n.cwd) ?? [];
      arr.push(n);
      byCwd.set(n.cwd, arr);
    }
    return [...byCwd.entries()].map(([cwd, items]) => ({
      cwd,
      label: cwd.split("/").pop() || cwd,
      items,
    }));
  }, [notifications]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  if (groups.length <= 1) {
    return (
      <ul className="flex-1 overflow-y-auto">
        {notifications.map((n) => (
          <NotificationItem key={n.id} n={n} />
        ))}
      </ul>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {groups.map((g) => {
        const isCollapsed = collapsed.has(g.cwd);
        return (
          <div key={g.cwd}>
            <button
              className="w-full flex items-center gap-1.5 px-4 py-2 border-b border-border/60 bg-panel2/40 hover:bg-panel2 text-left sticky top-0"
              onClick={() =>
                setCollapsed((prev) => {
                  const next = new Set(prev);
                  if (next.has(g.cwd)) next.delete(g.cwd);
                  else next.add(g.cwd);
                  return next;
                })
              }
            >
              {isCollapsed ? (
                <ChevronRight size={12} className="text-faint" />
              ) : (
                <ChevronDown size={12} className="text-faint" />
              )}
              <ProjectLogo cwd={g.cwd} size={16} />
              <span className="mono text-[12.5px] text-text2 truncate">{g.label}</span>
              <span className="text-[11px] text-faint">({g.items.length})</span>
            </button>
            {!isCollapsed && (
              <ul>
                {g.items.map((n) => (
                  <NotificationItem key={n.id} n={n} />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Right-hand drawer listing every notification; they only leave by being discarded. */
export function NotificationPanel() {
  const open = useTerp((s) => s.notificationsPanelOpen);
  const setOpen = useTerp((s) => s.setNotificationsPanelOpen);
  const notifications = useTerp((s) => s.notifications);
  const discardAll = useTerp((s) => s.discardAllNotifications);
  const markRead = useTerp((s) => s.markNotificationsRead);

  // Everything visible counts as read.
  useEffect(() => {
    if (open) markRead();
  }, [open, notifications.length, markRead]);

  if (!open) return null;
  return (
    <aside
      className="fixed top-12 right-0 bottom-0 w-[380px] max-w-full z-[65] dialog-surface flex flex-col border-l border-border-strong bg-panel shadow-lg shadow-black/40"
      aria-label="Notifications"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border-strong">
        <span className="text-[15px] font-semibold text-text">
          Notifications <span className="text-faint font-normal">({notifications.length})</span>
        </span>
        <div className="flex items-center gap-1.5">
          <AlertToggles />
          {notifications.length > 0 && (
            <button
              className="btn-ghost !py-1"
              onClick={discardAll}
              title="Remove every notification from the list"
            >
              Discard all
            </button>
          )}
          <button
            className="p-1.5 rounded-sm text-faint hover:text-text hover:bg-panel2"
            onClick={() => setOpen(false)}
            title="Close panel (Esc)"
          >
            <X size={15} />
          </button>
        </div>
      </div>
      {notifications.length === 0 ? (
        <EmptyState className="px-4 py-4">
          Nothing here. Agents that need you show up in this list.
        </EmptyState>
      ) : (
        <NotificationGroups notifications={notifications} />
      )}
    </aside>
  );
}

/** Bell for the top strip: unread badge, toggles the notification panel. */
export function NotificationBell() {
  const open = useTerp((s) => s.notificationsPanelOpen);
  const setOpen = useTerp((s) => s.setNotificationsPanelOpen);
  const unread = useTerp((s) => s.notifications.filter((n) => !n.read).length);
  const doNotDisturb = useTerp((s) => s.doNotDisturb);

  return (
    <button
      className={`icon-btn ${
        open
          ? "border-accent/50 bg-accent-soft text-accent"
          : "border-border bg-panel text-faint hover:text-text hover:border-border-strong"
      }`}
      onClick={() => setOpen(!open)}
      title="Notifications — agents that need your attention"
      aria-label="Notifications"
    >
      {doNotDisturb ? <BellOff size={15} className="text-warn" /> : <Bell size={15} />}
      {unread > 0 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-warn text-bg text-[11px] font-semibold leading-4 text-center">
          {unread}
        </span>
      )}
    </button>
  );
}
