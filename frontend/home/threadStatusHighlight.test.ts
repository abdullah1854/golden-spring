import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { describe, expect, it } from "vite-plus/test";
import {
  RECENT_DONE_WINDOW_MS,
  recentSeenDoneDeadlineMs,
  resolveHomeRowHighlight,
} from "./threadStatusHighlight";

const row = (
  status: ThreadListStatus,
  flags: Partial<{
    isUnread: boolean;
    isWoke: boolean;
    isSettled: boolean;
    isOngoing: boolean;
  }> = {},
) => ({
  status,
  isUnread: false,
  isWoke: false,
  isSettled: false,
  isOngoing: false,
  ...flags,
});

describe("resolveHomeRowHighlight", () => {
  it("highlights a run that is working, setting up, or waiting on background work", () => {
    expect(resolveHomeRowHighlight(row("working"))).toBe("working");
    expect(resolveHomeRowHighlight(row("preparing"))).toBe("working");
    expect(resolveHomeRowHighlight(row("waiting"))).toBe("working");
  });

  it("highlights a finished run that has not been opened since", () => {
    expect(resolveHomeRowHighlight(row("ready", { isUnread: true }))).toBe("done-unseen");
    expect(resolveHomeRowHighlight(row("ready"))).toBeNull();
  });

  it("puts working ahead of unread and unread ahead of ongoing", () => {
    expect(resolveHomeRowHighlight(row("working", { isOngoing: true, isUnread: true }))).toBe(
      "working",
    );
    expect(resolveHomeRowHighlight(row("ready", { isOngoing: true, isUnread: true }))).toBe(
      "done-unseen",
    );
    expect(resolveHomeRowHighlight(row("ready", { isOngoing: true }))).toBe("ongoing");
  });

  it("leaves attention, failure and idle Woke rows to their own treatment", () => {
    for (const status of ["approval", "input", "request", "limited", "failed"] as const) {
      expect(resolveHomeRowHighlight(row(status, { isOngoing: true, isUnread: true }))).toBeNull();
      expect(resolveHomeRowHighlight(row(status, { isWoke: true }))).toBeNull();
    }
    expect(resolveHomeRowHighlight(row("ready", { isWoke: true, isOngoing: true }))).toBeNull();
    expect(resolveHomeRowHighlight(row("ready", { isWoke: true, isUnread: true }))).toBeNull();
  });

  it("highlights a Woke thread that is running again, so it is not left dimmed", () => {
    for (const status of ["preparing", "working", "waiting"] as const) {
      expect(resolveHomeRowHighlight(row(status, { isWoke: true }))).toBe("working");
    }
  });

  it("never highlights a settled row", () => {
    expect(resolveHomeRowHighlight(row("working", { isSettled: true }))).toBeNull();
    expect(resolveHomeRowHighlight(row("ready", { isSettled: true, isUnread: true }))).toBeNull();
    expect(resolveHomeRowHighlight(row("ready", { isSettled: true, isOngoing: true }))).toBeNull();
  });
});

describe("recentSeenDoneDeadlineMs", () => {
  const completedAt = "2026-12-10T10:00:00.000Z";
  const seen = {
    ...row("ready"),
    lastVisitedAt: "2026-12-10T11:00:00.000Z",
    latestRun: { status: "completed", completedAt },
  };

  it("keeps a completed, already opened run recent for a day after it finished", () => {
    expect(recentSeenDoneDeadlineMs(seen)).toBe(Date.parse(completedAt) + RECENT_DONE_WINDOW_MS);
  });

  it("has nothing to show for a run that was stopped, failed or never finished", () => {
    for (const status of ["interrupted", "cancelled", "failed", "running"]) {
      expect(recentSeenDoneDeadlineMs({ ...seen, latestRun: { status, completedAt } })).toBeNull();
    }
    expect(recentSeenDoneDeadlineMs({ ...seen, latestRun: null })).toBeNull();
    expect(
      recentSeenDoneDeadlineMs({ ...seen, latestRun: { status: "completed", completedAt: null } }),
    ).toBeNull();
  });

  it("needs a visit after the run finished", () => {
    expect(recentSeenDoneDeadlineMs({ ...seen, lastVisitedAt: null })).toBeNull();
    expect(recentSeenDoneDeadlineMs({ ...seen, lastVisitedAt: undefined })).toBeNull();
    expect(
      recentSeenDoneDeadlineMs({ ...seen, lastVisitedAt: "2026-12-10T09:00:00.000Z" }),
    ).toBeNull();
  });

  it("leaves busy, unread, Woke, Ongoing and settled rows to their own treatment", () => {
    expect(recentSeenDoneDeadlineMs({ ...seen, status: "working" })).toBeNull();
    expect(recentSeenDoneDeadlineMs({ ...seen, isUnread: true })).toBeNull();
    expect(recentSeenDoneDeadlineMs({ ...seen, isWoke: true })).toBeNull();
    expect(recentSeenDoneDeadlineMs({ ...seen, isOngoing: true })).toBeNull();
    expect(recentSeenDoneDeadlineMs({ ...seen, isSettled: true })).toBeNull();
  });
});
