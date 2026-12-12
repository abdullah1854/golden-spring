import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sortWorkingThreadsBySend } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

type Row = {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly group?: { readonly id: string } | null | undefined;
};

/** A group the sidebar lists in another order than its saved one. */
export interface ReorderedGroup {
  readonly section: "pinned" | "active";
  /** The keys of its listed threads, in saved order. */
  readonly saved: readonly string[];
  /** The key of the thread listed first, under the heading. */
  readonly listedFirst: string;
}

/** By group id. */
export type ReorderedGroups = ReadonlyMap<string, ReorderedGroup>;

const NO_REORDERED_GROUPS: ReorderedGroups = new Map();

const keyOf = (thread: Row) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/**
 * Orders each group: pinned threads first when `isPinned` is given, then within each block the
 * working threads, then the rest, in `recentFirst` order when given and saved order otherwise.
 * Returns `threads` itself when no group changes, so a list built from it stays cached.
 */
export function workingFirstWithinGroups<T extends Row>(
  threads: readonly T[],
  isWorking: (thread: T) => boolean,
  onReorder?: (groupId: string, saved: readonly T[], listed: readonly T[]) => void,
  recentFirst?: (members: readonly T[]) => readonly T[],
  isPinned?: (thread: T) => boolean,
): readonly T[] {
  const slots = new Map<string, number[]>();
  for (const [index, thread] of threads.entries()) {
    if (!thread.group) continue;
    const indices = slots.get(thread.group.id);
    if (indices) indices.push(index);
    else slots.set(thread.group.id, [index]);
  }
  let result: T[] | null = null;
  for (const [groupId, indices] of slots) {
    if (indices.length < 2) continue;
    const saved = indices.map((index) => threads[index]!);
    const working = new Set(saved.filter(isWorking));
    const ordered = recentFirst ? recentFirst(saved) : saved;
    const rank = (thread: T) => (isPinned?.(thread) ? 0 : 2) + (working.has(thread) ? 0 : 1);
    // Stable, so threads of equal rank keep the order `ordered` gave them.
    const listed = ordered.toSorted((left, right) => rank(left) - rank(right));
    // Nothing moves when the group already lists this way.
    if (listed.every((thread, slot) => thread === saved[slot])) continue;
    result ??= [...threads];
    for (const [slot, index] of indices.entries()) result[index] = listed[slot]!;
    onReorder?.(groupId, saved, listed);
  }
  return result ?? threads;
}

/**
 * Pinned and Active with each group's working threads first. `reorderedGroups` keeps the saved
 * order of every group that moved, so drops and pins write keys from that order.
 */
type GroupPartition<T> = {
  readonly pinnedThreads: readonly T[];
  readonly activeThreads: readonly T[];
  readonly isWorking: (thread: T) => boolean;
};

type SendSortable = Parameters<typeof sortWorkingThreadsBySend>[0][number];

export function listGroupsWorkingFirst<T extends Row>(
  partition: GroupPartition<T>,
  /** False when Active lists project folders, which show no groups. */
  activeListsGroups: boolean,
  recentFirst?: (members: readonly T[]) => readonly T[],
  isPinned?: (thread: T) => boolean,
) {
  const reordered = new Map<string, ReorderedGroup>();
  const list = (threads: readonly T[], section: ReorderedGroup["section"]) =>
    workingFirstWithinGroups(
      threads,
      partition.isWorking,
      (groupId, saved, listed) =>
        reordered.set(groupId, {
          section,
          saved: saved.map(keyOf),
          listedFirst: keyOf(listed[0]!),
        }),
      recentFirst,
      isPinned,
    );
  const pinnedThreads = list(partition.pinnedThreads, "pinned");
  const activeThreads = activeListsGroups
    ? list(partition.activeThreads, "active")
    : partition.activeThreads;
  return {
    pinnedThreads,
    activeThreads,
    reorderedGroups: reordered.size === 0 ? NO_REORDERED_GROUPS : (reordered as ReorderedGroups),
  };
}

/**
 * Each group's pinned threads first, then the rest; within each block, working threads lead and
 * the others follow by the owner's latest message (the app's own "by send" order). Groups listed
 * this way are reordered groups, so threads do not drag within or into them.
 */
export function listGroupsRecentFirst<
  T extends Row & SendSortable & { readonly pinnedAt?: string | null | undefined },
>(partition: GroupPartition<T>, activeListsGroups: boolean) {
  return listGroupsWorkingFirst(
    partition,
    activeListsGroups,
    (members) => sortWorkingThreadsBySend(members),
    (thread) => thread.pinnedAt != null,
  );
}

/** One group's threads in saved order, for writes that keep the group's order. */
export function inSavedOrder<T extends Row>(
  members: readonly T[],
  groups: ReorderedGroups,
): readonly T[] {
  const first = members[0];
  const saved = first?.group ? groups.get(first.group.id)?.saved : undefined;
  if (!saved) return members;
  const rank = (thread: T) => {
    const index = saved.indexOf(keyOf(thread));
    return index === -1 ? saved.length : index;
  };
  return members.toSorted((left, right) => rank(left) - rank(right));
}

type DropTarget = {
  readonly section: string;
  readonly group: string | null;
  readonly bounds?: { readonly before: string | null; readonly after: string | null };
};

/**
 * Checks a drop planned on the listed rows against saved group order. Keys for a drop inside a
 * group come from the rows beside it, which are out of saved order in a reordered group, so its
 * threads drag only to Settled and no thread drops into it. Beside it, the drop is bounded by the
 * thread that holds the group's place. Null refuses the drop.
 */
export function keepSavedGroupOrder<Target extends DropTarget>(
  target: Target | null,
  /** The dragged thread's key; null when a group heading is dragged. */
  threadKey: string | null,
  groups: ReorderedGroups,
): Target | null {
  if (target === null || groups.size === 0) return target;
  if (threadKey !== null && target.section !== "settled") {
    if (target.group !== null && groups.has(target.group)) return null;
    for (const group of groups.values()) if (group.saved.includes(threadKey)) return null;
  }
  const { bounds } = target;
  if (!bounds) return target;
  const place = (key: string | null) => {
    for (const group of groups.values()) if (group.listedFirst === key) return group.saved[0]!;
    return key;
  };
  const before = place(bounds.before);
  const after = place(bounds.after);
  return before === bounds.before && after === bounds.after
    ? target
    : { ...target, bounds: { before, after } };
}
