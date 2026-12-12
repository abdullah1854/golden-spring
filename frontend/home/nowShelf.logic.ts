import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sortWorkingThreadsBySend } from "@t3tools/client-runtime/state/thread-inbox";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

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
  /** The thread's group, or its project when it has none. */
  readonly place: string | null;
}

type ShelfThread = EnvironmentThreadShell;

/**
 * The Now shelf's rows from the sidebar's own Pinned, Active and Working lists, which already
 * leave out snoozed, settled, archived and child threads. Each thread is bucketed exactly as its
 * row and its group heading bucket it; each bucket lists most recently sent first.
 */
export function buildNowShelf(
  threads: ReadonlyArray<ShelfThread>,
  placeOf: (thread: ShelfThread) => string | null,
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
    sortWorkingThreadsBySend(byKind.get(kind)!).map((thread) => ({
      key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      environmentId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
      kind,
      status: resolveThreadListRowStatus(thread),
      place: placeOf(thread),
    })),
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
        entry.place === other.place
      );
    })
  );
}
