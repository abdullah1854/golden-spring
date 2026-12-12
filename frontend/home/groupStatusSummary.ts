import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { msg, part, plural } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { isThreadOngoing } from "./ongoingThreads";
import { resolveHomeStatusTone, type HomeStatusTone } from "./threadStatusHighlight";

export type GroupStatusTone = HomeStatusTone;

/** Each member counts once, in the first bucket it fits, in `GROUP_STATUS_TONES` order. */
export type GroupStatusSummary = Readonly<Record<GroupStatusTone, number>> & {
  readonly leadTone: GroupStatusTone | null;
};

export const GROUP_STATUS_TONES: ReadonlyArray<GroupStatusTone> = [
  "attention",
  "failed",
  "working",
  "done-unseen",
  "ongoing",
];

export type GroupMember = Parameters<typeof resolveThreadListRowStatus>[0] &
  Parameters<typeof isThreadOngoing>[0] &
  Pick<EnvironmentThreadShell, "latestRun">;

/** The bucket a thread counts in, or null for a quiet one. The Now shelf lists by it too. */
export function threadStatusTone(member: GroupMember): GroupStatusTone | null {
  const status = resolveThreadListRowStatus(member);
  return resolveHomeStatusTone({
    status,
    isUnread: status === "ready" && hasUnseenCompletion(member),
    isOngoing: isThreadOngoing(member),
  });
}

/**
 * The single folder dot showed only the most urgent state and skipped threads waiting on
 * background work. This counts every state at once, with waiting counted as working, the way the
 * row reads it.
 */
export function summarizeGroupStatus(members: ReadonlyArray<GroupMember>): GroupStatusSummary {
  const counts: Record<GroupStatusTone, number> = {
    attention: 0,
    failed: 0,
    working: 0,
    "done-unseen": 0,
    ongoing: 0,
  };
  for (const member of members) {
    const tone = threadStatusTone(member);
    if (tone !== null) counts[tone] += 1;
  }
  return { ...counts, leadTone: GROUP_STATUS_TONES.find((tone) => counts[tone] > 0) ?? null };
}

/** The chips a narrow heading has room for: the most urgent non-empty buckets. */
export function visibleGroupStatusChips(
  summary: GroupStatusSummary,
  limit = 3,
): ReadonlyArray<{ readonly tone: GroupStatusTone; readonly count: number }> {
  return GROUP_STATUS_TONES.filter((tone) => summary[tone] > 0)
    .slice(0, limit)
    .map((tone) => ({ tone, count: summary[tone] }));
}

/** Every non-empty bucket in words, for the tooltip and screen readers. */
export function describeGroupStatus(summary: GroupStatusSummary, resolve: MessageResolver): string {
  const phrase = (tone: GroupStatusTone, count: number) => {
    switch (tone) {
      case "attention":
        return resolve(
          msg`${plural(
            { count },
            {
              one: part`${{ count }} needs you`,
              other: part`${{ count }} need you`,
            },
          )}`,
        );
      case "failed":
        return resolve(msg({ context: "count of failed threads" })`${{ count }} failed`);
      case "working":
        return resolve(msg({ context: "count of working threads" })`${{ count }} working`);
      case "done-unseen":
        return resolve(msg({ context: "count of finished, unread threads" })`${{ count }} done`);
      case "ongoing":
        return resolve(msg({ context: "count of ongoing threads" })`${{ count }} ongoing`);
    }
  };
  return GROUP_STATUS_TONES.filter((tone) => summary[tone] > 0)
    .map((tone) => phrase(tone, summary[tone]))
    .join(", ");
}
