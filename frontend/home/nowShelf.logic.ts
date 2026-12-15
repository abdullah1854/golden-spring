import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { sortWorkingThreadsBySend } from "@t3tools/client-runtime/state/thread-inbox";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { threadStatusTone, type GroupStatusTone } from "./groupStatusSummary";

export type NowShelfKind = Exclude<GroupStatusTone, "ongoing">;

/** Waiting on the owner, then failed, then working, then finished and unread. */
export const NOW_SHELF_KINDS: ReadonlyArray<NowShelfKind> = [
  "attention",
  "failed",
  "working",
  "done-unseen",
];

export const NOW_SHELF_ROW_LIMIT = 8;

export interface NowShelfEntry {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly kind: NowShelfKind;
  /** Tells apart the attention states, which share one glyph. */
  readonly status: ThreadListStatus;
  /** The active work's start, independent of newer messages or a queued follow-up. */
  readonly startedAt: string | null;
  readonly waitingSince: string | null;
  readonly projectRefKey: string;
  readonly scratchGroupId: string | null;
  /** Show named Scratch groups separately so they do not all read as Scratch. */
  readonly place: string | null;
}

type ShelfThread = EnvironmentThreadShell;

/** Only date a request from its own record. UpdatedAt can move on unrelated activity. */
export function nowWaitingSince(thread: ShelfThread, status: ThreadListStatus): string | null {
  const request = thread.source.pendingRuntimeRequest;
  if (status === "input") {
    if (thread.pendingUserInputAt && Number.isFinite(Date.parse(thread.pendingUserInputAt))) {
      return thread.pendingUserInputAt;
    }
    return request?.kind === "user_input" ? DateTime.formatIso(request.createdAt) : null;
  }
  return status === "approval" &&
    request &&
    request.kind !== "user_input" &&
    request.kind !== "auth_refresh"
    ? DateTime.formatIso(request.createdAt)
    : null;
}

/**
 * The Now shelf's rows from the sidebar's own Pinned, Active and Working lists, which already
 * leave out snoozed, settled, archived and child threads. Each thread is bucketed exactly as its
 * row and its group heading bucket it; each bucket lists most recently sent first.
 */
export function buildNowShelf(
  threads: ReadonlyArray<ShelfThread>,
  placeOf: (thread: ShelfThread) => string | null,
  scratchKeys?: ReadonlySet<string>,
): NowShelfEntry[] {
  const byKind = new Map<NowShelfKind, ShelfThread[]>(NOW_SHELF_KINDS.map((kind) => [kind, []]));
  for (const thread of threads) {
    if (
      thread.settledOverride === "settled" ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null
    )
      continue;
    const tone = threadStatusTone(thread);
    if (tone === null || tone === "ongoing") continue;
    byKind.get(tone)!.push(thread);
  }
  return NOW_SHELF_KINDS.flatMap((kind) =>
    sortWorkingThreadsBySend(byKind.get(kind)!).map((thread) => {
      const status = resolveThreadListRowStatus(thread);
      const projectRefKey = `${thread.environmentId}:${thread.projectId}`;
      const scratchGroup = scratchKeys?.has(projectRefKey) ? thread.group : undefined;
      return {
        key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: thread.title,
        kind,
        status,
        projectRefKey,
        scratchGroupId: scratchGroup?.id ?? null,
        waitingSince: nowWaitingSince(thread, status),
        startedAt: kind === "working" ? resolveThreadWorkingStartedAt(thread) : null,
        place: scratchGroup?.name ?? placeOf(thread),
      };
    }),
  );
}

/** Whether two shelves draw the same rows, so a sidebar render that changed nothing here skips it. */
export function sameNowShelf(
  left: ReadonlyArray<NowShelfEntry>,
  right: ReadonlyArray<NowShelfEntry>,
): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index]!;
      return (
        entry.key === other.key &&
        entry.title === other.title &&
        entry.kind === other.kind &&
        entry.status === other.status &&
        entry.startedAt === other.startedAt &&
        entry.waitingSince === other.waitingSince &&
        entry.projectRefKey === other.projectRefKey &&
        entry.scratchGroupId === other.scratchGroupId &&
        entry.place === other.place
      );
    })
  );
}
