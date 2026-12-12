import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

/** A sidebar row state that should stand out instead of receding with the idle rows. */
export type HomeRowHighlight = "working" | "done-unseen" | "ongoing";

/** A thread's live state, most urgent first. Rows, group chips and the Now shelf all read this. */
export type HomeStatusTone = "attention" | "failed" | "working" | "done-unseen" | "ongoing";

/** Waiting on background work counts as working, the way the row reads it. */
export function resolveHomeStatusTone(input: {
  readonly status: ThreadListStatus;
  readonly isUnread: boolean;
  readonly isOngoing: boolean;
}): HomeStatusTone | null {
  switch (input.status) {
    case "approval":
    case "input":
    case "request":
    case "limited":
      return "attention";
    case "failed":
      return "failed";
    case "preparing":
    case "working":
    case "waiting":
      return "working";
    case "ready":
      if (input.isUnread) return "done-unseen";
      break;
    default:
      break;
  }
  return input.isOngoing ? "ongoing" : null;
}

/**
 * Attention and failure rows keep their own treatment; settled rows never highlight. A run that
 * is working (or waiting on background work) wins over everything else, so a Woke thread that
 * started running again is not left dimmed. An idle Woke row keeps its own Woke treatment. After
 * that an unread finish wins over the owner's Ongoing mark.
 */
export function resolveHomeRowHighlight(input: {
  readonly status: ThreadListStatus;
  readonly isUnread: boolean;
  readonly isWoke: boolean;
  readonly isSettled: boolean;
  readonly isOngoing: boolean;
}): HomeRowHighlight | null {
  if (input.isSettled) return null;
  const tone = resolveHomeStatusTone(input);
  if (tone === "attention" || tone === "failed") return null;
  if (tone === "working") return tone;
  return input.isWoke ? null : tone;
}

export const HOME_ROW_SURFACE_CLASS: Record<HomeRowHighlight, string> = {
  working: "bg-info/8 text-sidebar-foreground hover:bg-info/12",
  // Both green by the owner's choice: an unread finish is the stronger tint with a check, the
  // Ongoing mark the lighter one with a bookmark.
  "done-unseen": "bg-success/14 text-sidebar-foreground hover:bg-success/18",
  ongoing: "bg-success/6 text-sidebar-foreground hover:bg-success/10",
};

export const HOME_ROW_EDGE_CLASS: Record<HomeRowHighlight, string> = {
  working: "bg-info",
  "done-unseen": "bg-success",
  ongoing: "bg-success/60",
};

export const RECENT_DONE_WINDOW_MS = 24 * 60 * 60 * 1_000;

/**
 * When a finished run the owner has already opened stops counting as recent: its completion plus
 * `RECENT_DONE_WINDOW_MS`. Null when the row has nothing quieter to show: it is busy, unread,
 * Woke, Ongoing or settled, its run did not complete on its own, or nobody opened it since.
 */
export function recentSeenDoneDeadlineMs(input: {
  readonly status: ThreadListStatus;
  readonly isUnread: boolean;
  readonly isWoke: boolean;
  readonly isSettled: boolean;
  readonly isOngoing: boolean;
  readonly lastVisitedAt: string | null | undefined;
  readonly latestRun: { readonly status: string; readonly completedAt: string | null } | null;
}): number | null {
  if (input.isSettled || input.isUnread || input.isWoke || input.isOngoing) return null;
  if (input.status !== "ready" || input.latestRun?.status !== "completed") return null;
  const completedMs = Date.parse(input.latestRun.completedAt ?? "");
  const visitedMs = Date.parse(input.lastVisitedAt ?? "");
  if (!Number.isFinite(completedMs) || !(visitedMs >= completedMs)) return null;
  return completedMs + RECENT_DONE_WINDOW_MS;
}
