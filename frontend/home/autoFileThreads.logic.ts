import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadGroup } from "@t3tools/contracts";

/** New threads are filed on their own for this long after they start. */
export const AUTO_FILE_WINDOW_MS = 48 * 60 * 60 * 1_000;
/** A project lives in a group once the group holds at least this many of its threads. */
export const AUTO_FILE_MIN_MEMBERS = 2;

export type FileableThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "projectId" | "group" | "createdAt" | "settledOverride" | "deletedAt"
> & {
  readonly latestUserMessageAt?: string | null | undefined;
  readonly latestUserAuthoredMessageAt?: string | null | undefined;
  readonly latestRun?: EnvironmentThreadShell["latestRun"] | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "createdBy"> | undefined;
};

/** Fixed, so every machine files into the same group, which keeps the owner's rename. */
export const AUTOMATED_GROUP_ID = "home-automated";
export const DEFAULT_AUTOMATED_GROUP: ThreadGroup = { id: AUTOMATED_GROUP_ID, name: "Automated" };

export interface AutoFilePlan<T> {
  readonly thread: T;
  readonly group: ThreadGroup;
}

export const autoFileThreadKey = (thread: Pick<FileableThread, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/**
 * Started by an agent or the app, or a scheduled task; it has run and the owner never typed in it.
 * Once the owner writes in a thread it is their conversation, whoever started it. A server that
 * does not say who typed (undefined) leaves a thread with any user message to the owner.
 */
export function isAutomatedThread(thread: FileableThread): boolean {
  const authored = thread.latestUserAuthoredMessageAt;
  if (authored != null || thread.latestRun == null) return false;
  if (authored === undefined && thread.latestUserMessageAt != null) return false;
  if (thread.source?.createdBy === "agent" || thread.source?.createdBy === "system") return true;
  return thread.latestUserMessageAt != null && authored === null;
}

/**
 * When the thread counts as new: its start, or for an automated thread its latest run, so a
 * recurring task that reuses an old thread still counts.
 */
export function threadAutoFileStampMs(thread: FileableThread): number {
  const createdMs = Date.parse(thread.createdAt);
  const base = Number.isFinite(createdMs) ? createdMs : 0;
  if (!isAutomatedThread(thread)) return base;
  const run = thread.latestRun;
  const runIso = run?.completedAt ?? run?.startedAt ?? run?.requestedAt;
  const runMs = runIso ? Date.parse(runIso) : 0;
  return Math.max(base, Number.isFinite(runMs) ? runMs : 0);
}

/** The Automated group as the owner's threads hold it, so a renamed group keeps its name. */
export function resolveAutomatedGroup(threads: readonly FileableThread[]): ThreadGroup {
  for (const thread of threads) {
    if (thread.deletedAt === null && thread.group?.id === AUTOMATED_GROUP_ID) return thread.group;
  }
  return DEFAULT_AUTOMATED_GROUP;
}

/**
 * Each project's group, by logical project key: the group that holds the most of the project's
 * grouped threads, when it holds at least `AUTO_FILE_MIN_MEMBERS` and strictly more than any other.
 * `projectKeyOf` returns null for a thread outside a real project.
 */
export function projectHomeGroups<T extends FileableThread>(
  threads: readonly T[],
  projectKeyOf: (thread: T) => string | null,
): Map<string, ThreadGroup> {
  const tallies = new Map<string, Map<string, { group: ThreadGroup; count: number }>>();
  for (const thread of threads) {
    if (!thread.group || thread.deletedAt !== null) continue;
    const projectKey = projectKeyOf(thread);
    if (projectKey === null) continue;
    let byGroup = tallies.get(projectKey);
    if (!byGroup) tallies.set(projectKey, (byGroup = new Map()));
    const tally = byGroup.get(thread.group.id);
    if (tally) tally.count += 1;
    else byGroup.set(thread.group.id, { group: thread.group, count: 1 });
  }
  const homes = new Map<string, ThreadGroup>();
  for (const [projectKey, byGroup] of tallies) {
    let best: { group: ThreadGroup; count: number } | null = null;
    let runnerUp = 0;
    for (const tally of byGroup.values()) {
      if (best === null || tally.count > best.count) {
        runnerUp = best?.count ?? 0;
        best = tally;
      } else if (tally.count > runnerUp) {
        runnerUp = tally.count;
      }
    }
    if (best !== null && best.count >= AUTO_FILE_MIN_MEMBERS && best.count > runnerUp) {
      homes.set(projectKey, best.group);
    }
  }
  return homes;
}

/**
 * The ungrouped threads to file and where: the project's group, else Automated for an automated
 * thread. `threads` are the listed top-level threads. A thread in `handled` was filed or seen in a
 * group before, so the owner may have taken it out on purpose and it stays out.
 */
export function planAutoFiling<T extends FileableThread>(input: {
  readonly threads: readonly T[];
  readonly projectKeyOf: (thread: T) => string | null;
  readonly handled: ReadonlySet<string>;
  readonly canFile: (thread: T) => boolean;
  /** Only threads created after this; null for any age. */
  readonly createdAfterMs: number | null;
  readonly includeSettled: boolean;
  /** The palette's run by hand: any age and no Undo, so never into Automated. */
  readonly projectGroupsOnly?: boolean;
}): { readonly plans: AutoFilePlan<T>[]; readonly considered: number } {
  const homes = projectHomeGroups(input.threads, input.projectKeyOf);
  const automatedGroup = resolveAutomatedGroup(input.threads);
  const plans: AutoFilePlan<T>[] = [];
  let considered = 0;
  for (const thread of input.threads) {
    if (thread.group || thread.deletedAt !== null) continue;
    if (!input.includeSettled && thread.settledOverride === "settled") continue;
    if (input.createdAfterMs !== null && !(threadAutoFileStampMs(thread) > input.createdAfterMs))
      continue;
    considered += 1;
    const projectKey = input.projectKeyOf(thread);
    const group =
      (projectKey === null ? undefined : homes.get(projectKey)) ??
      (!input.projectGroupsOnly && isAutomatedThread(thread) ? automatedGroup : undefined);
    if (
      group === undefined ||
      input.handled.has(autoFileThreadKey(thread)) ||
      !input.canFile(thread)
    )
      continue;
    plans.push({ thread, group });
  }
  return { plans, considered };
}

/** Grouped threads from the window that `handled` does not hold yet. */
export function newlyGroupedKeys(
  threads: readonly FileableThread[],
  handled: ReadonlySet<string>,
  createdAfterMs: number,
): string[] {
  return threads
    .filter((thread) => thread.group && threadAutoFileStampMs(thread) > createdAfterMs)
    .map(autoFileThreadKey)
    .filter((key) => !handled.has(key));
}

/**
 * Remembered threads seen loose in the window. Moved to the newest end of the remembered list,
 * they outlast its cap, so one the owner took out of a group stays out while it can be filed.
 */
export function rememberedLooseKeys(
  threads: readonly FileableThread[],
  remembered: ReadonlySet<string>,
  createdAfterMs: number,
): string[] {
  const keys: string[] = [];
  for (const thread of threads) {
    if (thread.group || thread.deletedAt !== null) continue;
    if (!(threadAutoFileStampMs(thread) > createdAfterMs)) continue;
    const key = autoFileThreadKey(thread);
    if (remembered.has(key)) keys.push(key);
  }
  return keys;
}
