import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  delegatedChildIsWorking,
  resolveThreadWorkingStartedAt,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { buildHomeLists } from "./homeLists";

export interface HomeLane {
  key: string;
  thread: EnvironmentThreadShell;
  start: number | null;
  end: number | null;
  place: number | null;
}

function parentKey(thread: EnvironmentThreadShell) {
  if (thread.lineage.sideChat || thread.deletedAt !== null) return null;
  if (thread.lineage.relationshipToParent === "subagent" && thread.lineage.parentThreadId !== null)
    return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.lineage.parentThreadId));
  return thread.delegatedFrom ? scopedThreadKey(thread.delegatedFrom) : null;
}

// Compare events from different hosts on the same local clock.
function timestamp(thread: EnvironmentThreadShell, iso: string | null | undefined) {
  return iso ? Date.parse(iso) - toServerClock(thread.environmentId, 0) : null;
}

function childLane(thread: EnvironmentThreadShell, parent: HomeLane): HomeLane | null {
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  if (key === parent.key) return null;
  if (thread.remoteWorking || delegatedChildIsWorking(thread.source))
    return {
      key,
      thread,
      start: timestamp(thread, resolveThreadWorkingStartedAt(thread)),
      end: null,
      place: null,
    };

  const start = timestamp(thread, thread.latestRun?.startedAt);
  const end = timestamp(thread, thread.latestRun?.completedAt);
  // Older shells synthesize completedAt from updatedAt. That is not a finish time.
  if (!thread.source.latestRunCompletedAt || start === null || end === null || end < start)
    return null;
  // Shells identify the parent thread but not the parent run of a later follow-up.
  // Only attribute a finish when the child itself was created during this run.
  const created = timestamp(thread, thread.createdAt);
  if (parent.start === null || created === null || created < parent.start || start < parent.start)
    return null;
  return { key, thread, start, end, place: null };
}

export function buildHomeTimeline(
  moving: ReturnType<typeof buildHomeLists>["moving"],
  threads: readonly EnvironmentThreadShell[],
) {
  const groups = moving.map(({ key, thread, startedAt, project }) => ({
    parent: {
      key,
      thread,
      start: timestamp(thread, startedAt),
      end: null,
      place: null,
    } satisfies HomeLane,
    project: project.title,
    children: [] as HomeLane[],
  }));
  const byParent = new Map(groups.map((group) => [group.parent.key, group]));
  for (const thread of threads) {
    const key = parentKey(thread);
    const group = key === null ? undefined : byParent.get(key);
    if (!group) continue;
    const lane = childLane(thread, group.parent);
    if (lane) group.children.push(lane);
  }
  for (const { children } of groups) {
    children.sort((a, b) => {
      if ((a.end === null) !== (b.end === null)) return a.end === null ? -1 : 1;
      return (a.end ?? a.start ?? 0) - (b.end ?? b.start ?? 0) || a.key.localeCompare(b.key);
    });
    let place = 0;
    for (const child of children) if (child.end !== null) child.place = ++place;
  }
  return groups;
}

export function laneBar(lane: HomeLane, earliest: number, now: number) {
  if (lane.start === null) return null;
  const duration = Math.max(1, now - earliest);
  const percent = (ms: number) => Math.min(100, Math.max(0, ((ms - earliest) / duration) * 100));
  const left = percent(lane.start);
  return {
    left: `${left}%`,
    width: `${Math.max(0, (lane.end === null ? 100 : percent(lane.end)) - left)}%`,
  };
}
