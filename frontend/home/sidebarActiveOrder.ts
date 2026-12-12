import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";

import { threadStatusTone, type GroupMember, type GroupStatusTone } from "./groupStatusSummary";

export type ActiveTopLevelRow = GroupMember &
  Pick<EnvironmentThreadShell, "createdAt" | "unsettledAt"> & {
    readonly group?: { readonly id: string } | null | undefined;
    readonly latestUserAuthoredMessageAt?: string | null | undefined;
  };

// Shells are replaced, never mutated, and their status reads no clock, so each is read once.
const shellCache = new WeakMap<
  object,
  { readonly owner: number; readonly latest: number; readonly tone: GroupStatusTone | null }
>();

/**
 * The thread's activity and status. Activity is the newest of `owner` (what the owner did) and
 * `latest` (also the latest run). A working thread counts only `owner`, so a turn that ends and
 * continues does not move its group past another working one.
 */
function readShell(thread: ActiveTopLevelRow) {
  let cached = shellCache.get(thread);
  if (cached === undefined) {
    const owner = Math.max(
      toSortableTimestamp(thread.createdAt) ?? 0,
      toSortableTimestamp(thread.unsettledAt ?? undefined) ?? 0,
      toSortableTimestamp(thread.latestUserAuthoredMessageAt ?? undefined) ?? 0,
    );
    const run = thread.latestRun;
    const runAt = run?.completedAt ?? run?.startedAt ?? run?.requestedAt ?? undefined;
    const latest = Math.max(owner, toSortableTimestamp(runAt) ?? 0);
    cached = { owner, latest, tone: threadStatusTone(thread) };
    shellCache.set(thread, cached);
  }
  return cached;
}

/** 0 needs the owner or failed, 1 working, 2 finished unread, 3 the rest. */
function memberTier(tone: GroupStatusTone | null, working: boolean): number {
  if (tone === "attention" || tone === "failed") return 0;
  if (tone === "working" || working) return 1;
  return tone === "done-unseen" ? 2 : 3;
}

type Unit<T> = { readonly isGroup: boolean; readonly members: T[]; readonly index: number };

/**
 * Active's top level by urgency, then newest member activity; each group moves whole, in its own
 * order. Returns `activeThreads` itself when nothing moves, so a list built from it stays cached.
 */
export function orderActiveTopLevel<T extends ActiveTopLevelRow>(
  activeThreads: readonly T[],
  options: {
    /** The list's held working state, so a group does not drop out between two runs. */
    readonly isWorking: (thread: T) => boolean;
    readonly groupsBeforeLoose?: boolean;
  },
): readonly T[] {
  if (activeThreads.length < 2) return activeThreads;
  const units: Unit<T>[] = [];
  const byGroup = new Map<string, Unit<T>>();
  for (const thread of activeThreads) {
    const existing = thread.group ? byGroup.get(thread.group.id) : undefined;
    if (existing) {
      existing.members.push(thread);
      continue;
    }
    const unit = { isGroup: Boolean(thread.group), members: [thread], index: units.length };
    if (thread.group) byGroup.set(thread.group.id, unit);
    units.push(unit);
  }
  if (units.length < 2) return activeThreads;
  const ranked = units.map((unit) => {
    let tier = 3;
    let activityMs = 0;
    for (const member of unit.members) {
      const shell = readShell(member);
      // Read once: the sidebar's lookup builds a key per call.
      const working = options.isWorking(member);
      activityMs = Math.max(activityMs, working ? shell.owner : shell.latest);
      if (tier > 0) tier = Math.min(tier, memberTier(shell.tone, working));
    }
    return { unit, tier, activityMs };
  });
  ranked.sort((left, right) => {
    if (options.groupsBeforeLoose && left.unit.isGroup !== right.unit.isGroup) {
      return left.unit.isGroup ? -1 : 1;
    }
    if (left.tier !== right.tier) return left.tier - right.tier;
    if (left.activityMs !== right.activityMs) return right.activityMs - left.activityMs;
    return left.unit.index - right.unit.index;
  });
  const ordered: T[] = [];
  for (const { unit } of ranked) for (const member of unit.members) ordered.push(member);
  return ordered.every((thread, index) => thread === activeThreads[index])
    ? activeThreads
    : ordered;
}

/**
 * The Active list the sidebar shows, and whether Active orders itself: only with the Working
 * shelf on, outside project folders, since without the shelf's held working state a group drops
 * and returns at every turn. A drop into Active keeps its place on screen until it saves.
 */
export function listActiveTopLevel<T extends ActiveTopLevelRow>(
  activeThreads: readonly T[],
  input: {
    readonly folders: boolean;
    readonly workingShelfEnabled: boolean;
    readonly holdsDropIntoActive: boolean;
    readonly isWorking: (thread: T) => boolean;
  },
): { readonly activeThreads: readonly T[]; readonly activeAutoOrdered: boolean } {
  const activeAutoOrdered = !input.folders && input.workingShelfEnabled;
  return {
    activeAutoOrdered,
    activeThreads:
      activeAutoOrdered && !input.holdsDropIntoActive
        ? orderActiveTopLevel(activeThreads, {
            isWorking: input.isWorking,
            groupsBeforeLoose: true,
          })
        : activeThreads,
  };
}

/**
 * The Active thread holding the smallest saved key, leaving out the dragged rows. A drop into
 * Active goes above it, so the thread also lists first where Active follows saved keys.
 */
export function topActiveThreadKey(
  activeKeys: readonly string[],
  keysById: ReadonlyMap<string, string | null | undefined>,
  dragged: readonly string[],
): string | null {
  let top: string | null = null;
  let topKey: string | null = null;
  for (const id of activeKeys) {
    if (dragged.includes(id)) continue;
    const key = keysById.get(id);
    if (key == null || (topKey !== null && key >= topKey)) continue;
    top = id;
    topKey = key;
  }
  return top;
}

type DropTarget = {
  readonly section: string;
  readonly group: string | null;
  readonly bounds?: { readonly before: string | null; readonly after: string | null };
};

/**
 * While Active orders itself, its rows show urgency, not saved order, so a drop into Active takes
 * the top of Active, above `topActive`, not keys from the rows beside it. A drop within Active
 * must change the thread's group; a pure reorder is refused. Pins and settles are unchanged.
 */
export function guardActiveOrderDrop<Target extends DropTarget>(
  target: Target | null,
  /** The dragged group heading or thread, and the section it lists in. */
  dragged: { readonly group?: { readonly id: string } | null | undefined } | undefined,
  draggedSection: string | undefined,
  activeAutoOrdered: boolean,
  topActive: string | null = null,
): Target | null {
  if (target === null || !activeAutoOrdered || target.section !== "active") return target;
  if (draggedSection === "active" && target.group === (dragged?.group?.id ?? null)) return null;
  return { ...target, bounds: { before: null, after: topActive } };
}
