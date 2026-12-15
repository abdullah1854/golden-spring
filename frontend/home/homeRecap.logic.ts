import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { sortWorkingThreadsBySend } from "@t3tools/client-runtime/state/thread-inbox";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { listedHomeThreads } from "./homeLists";
import type { HomeProjectEntry } from "./homeProjects";
import { isThreadOngoing } from "./ongoingThreads";
import { resolveHomeRowHighlight } from "./threadStatusHighlight";

export type RecapStatus = "working" | "done-unseen" | "ongoing" | "settled";
export type RecapSection = "ongoing" | "today";

export interface RecapRow {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly project: HomeProjectEntry["project"];
  /** When the owner last used the thread; see `threadSentAtMs`. */
  readonly sentAt: string;
  readonly status: RecapStatus | null;
}

/** The owner's local calendar day, as [startMs, endMs). */
export interface RecapDay {
  readonly startMs: number;
  readonly endMs: number;
}

export const TODAY_ROW_LIMIT = 8;

type SendInput = Parameters<typeof sortWorkingThreadsBySend>[0][number];

/**
 * The key `sortWorkingThreadsBySend` orders by, which client-runtime keeps private: the later of
 * the thread's creation and the owner's latest message (the latest run's request on servers that
 * predate that field).
 */
export function threadSentAtMs(thread: SendInput): number {
  return Math.max(
    toSortableTimestamp(thread.createdAt) ?? 0,
    toSortableTimestamp(
      (thread.latestUserAuthoredMessageAt === undefined
        ? thread.latestRun?.requestedAt
        : thread.latestUserAuthoredMessageAt) ?? undefined,
    ) ?? 0,
  );
}

/** Match the user's own recent sends, even when another thread is still streaming. */
export function recentProjectThreads(
  threads: readonly EnvironmentThreadShell[],
  project: ScopedProjectRef,
) {
  const conversations = listedHomeThreads(threads).filter(
    (thread) =>
      thread.environmentId === project.environmentId &&
      thread.projectId === project.projectId &&
      !thread.lineage.sideChat &&
      thread.archivedAt === null &&
      (thread.latestUserMessageAt !== null ||
        thread.latestRun !== null ||
        thread.visibleItemCount > 0),
  );
  return sortWorkingThreadsBySend(conversations)
    .slice(0, 3)
    .map((thread) => ({
      thread,
      at: new Date(threadSentAtMs(thread)).toISOString(),
    }));
}

/** The day holding `nowMs` in this host's time zone. Date math keeps DST days 23 or 25 hours. */
export function localDayBounds(nowMs: number): RecapDay {
  const start = new Date(nowMs);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

/**
 * Built on the sidebar's row highlight, so a row never reads differently there. The Ongoing
 * section leaves out its own mark; Today adds Settled, which the highlight never shows.
 */
export function resolveRecapStatus(
  input: Parameters<typeof resolveHomeRowHighlight>[0],
  section: RecapSection,
): RecapStatus | null {
  const highlight = resolveHomeRowHighlight(input);
  if (section === "ongoing") return highlight === "ongoing" ? null : highlight;
  return highlight ?? (input.isSettled ? "settled" : null);
}

/**
 * Ongoing: every thread marked ongoing. Today: every thread whose by-send time falls in `day`,
 * settled ones included. Both newest send first, in one pass over the threads Home lists.
 */
export function buildHomeRecap(input: {
  readonly projects: readonly HomeProjectEntry[];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly localVisits: Readonly<Record<string, string>>;
  /** The snooze clock `buildHomeLists` takes, for the sidebar's Woke state. */
  readonly now: string;
  readonly day: RecapDay;
}) {
  const projects = new Map(input.projects.map((entry) => [entry.key, entry.project]));
  const projectOf = (thread: EnvironmentThreadShell) =>
    projects.get(scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)));
  const ongoing: EnvironmentThreadShell[] = [];
  const today: EnvironmentThreadShell[] = [];
  for (const thread of listedHomeThreads(input.threads)) {
    // Archived projects are not in the list, as on the rest of Home.
    if (!projectOf(thread)) continue;
    if (isThreadOngoing(thread)) ongoing.push(thread);
    const sentAtMs = threadSentAtMs(thread);
    if (sentAtMs >= input.day.startMs && sentAtMs < input.day.endMs) today.push(thread);
  }
  const toRow = (thread: EnvironmentThreadShell, section: RecapSection): RecapRow => {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, input.localVisits[key]);
    const isSettled = thread.settledOverride === "settled";
    const wokeAtMs = Date.parse(threadWokeAt(thread, { now: input.now }) ?? "");
    const status = resolveRecapStatus(
      {
        status: resolveThreadListRowStatus({ ...thread, lastVisitedAt }),
        isUnread: hasUnseenCompletion({ ...thread, lastVisitedAt }),
        // As the sidebar row reads it: woken after the last visit, and not settled since.
        isWoke:
          Number.isFinite(wokeAtMs) && !isSettled && !(Date.parse(lastVisitedAt ?? "") >= wokeAtMs),
        isSettled,
        isOngoing: isThreadOngoing(thread),
      },
      section,
    );
    return {
      key,
      thread,
      project: projectOf(thread)!,
      sentAt: new Date(threadSentAtMs(thread)).toISOString(),
      status,
    };
  };
  return {
    ongoing: sortWorkingThreadsBySend(ongoing).map((thread) => toRow(thread, "ongoing")),
    today: sortWorkingThreadsBySend(today).map((thread) => toRow(thread, "today")),
  };
}

export type HomeRecap = ReturnType<typeof buildHomeRecap>;

/** Follows the project pill the way `filterHomeLists` does; no selection keeps everything. */
export function filterHomeRecap(recap: HomeRecap, selected: HomeProjectEntry | undefined) {
  if (!selected) return recap;
  const inProject = (row: RecapRow) =>
    row.thread.environmentId === selected.project.environmentId &&
    row.thread.projectId === selected.project.id;
  return { ongoing: recap.ongoing.filter(inProject), today: recap.today.filter(inProject) };
}

/** The rows a capped list shows: every row once expanded, otherwise the first `limit`. */
export function capRows<T>(rows: readonly T[], expanded: boolean, limit = TODAY_ROW_LIMIT) {
  return expanded || rows.length <= limit ? rows : rows.slice(0, limit);
}
