import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  resolveThreadWorkingStartedAt,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import * as DateTime from "effect/DateTime";
import {
  hasPlanReadyPrompt,
  resolveThreadLastVisitedAt,
  sortScopedProjectsForSidebar,
} from "../Sidebar.logic";

type HomeProject = Pick<
  EnvironmentProject,
  "id" | "environmentId" | "title" | "pinnedAt" | "archivedAt" | "createdAt" | "updatedAt"
>;
const priorities = {
  approval: 0,
  input: 0,
  plan: 1,
  request: 2,
  failed: 3,
  limited: 3,
  finished: 4,
};
export type HomeReason = keyof typeof priorities;

interface HomeRow {
  thread: EnvironmentThreadShell;
  project: HomeProject;
  key: string;
}
export interface AttentionRow extends HomeRow {
  reason: HomeReason;
  at: string;
}

/** The threads Home lists: not archived or deleted, and not a subagent or delegated child. */
export function listedHomeThreads(threads: readonly EnvironmentThreadShell[]) {
  return filterVisibleThreadListThreads(
    threads.filter((thread) => thread.deletedAt === null && thread.delegatedFrom == null),
  );
}

export function buildHomeLists(input: {
  projects: readonly HomeProject[];
  threads: readonly EnvironmentThreadShell[];
  localVisits: Readonly<Record<string, string>>;
  now: string;
}) {
  const visible = listedHomeThreads(input.threads);
  const projects = sortScopedProjectsForSidebar(
    input.projects.filter((project) => project.archivedAt == null),
    visible,
    "updated_at",
  ).map((project) => ({
    project,
    key: scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
    open: 0,
    needsYou: 0,
    finished: 0,
  }));
  const byProject = new Map(projects.map((entry) => [entry.key, entry]));
  const needsYou: AttentionRow[] = [];
  const moving: (HomeRow & { startedAt: string | null })[] = [];
  let finished = 0;
  for (const thread of visible) {
    const group = byProject.get(
      scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
    );
    if (
      !group ||
      thread.settledOverride === "settled" ||
      effectiveSnoozed(thread, { now: input.now })
    )
      continue;
    group.open++;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, input.localVisits[key]);
    const visit = { latestRun: thread.latestRun, lastVisitedAt };
    const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
    const unread = hasUnseenCompletion(visit);
    const row = { key, thread, project: group.project };
    if (unread && thread.latestRun?.status === "completed") {
      finished++;
      group.finished++;
    }
    let reason: HomeReason | null = null;
    let at = thread.updatedAt;
    if (status === "approval" || status === "input") {
      reason = status;
      const request = thread.source.pendingRuntimeRequest;
      at =
        (status === "input" ? thread.pendingUserInputAt : null) ??
        (request && DateTime.formatIso(request.createdAt)) ??
        at;
    } else if (hasPlanReadyPrompt(thread)) {
      reason = "plan";
      at = thread.latestRun?.completedAt ?? at;
    } else if (status === "request") {
      reason = status;
    } else if (status === "limited" || status === "failed") {
      reason = status;
      at = thread.latestRun?.completedAt ?? thread.latestRun?.startedAt ?? at;
    } else if (unread) {
      reason = "finished";
      at = thread.latestRun?.completedAt ?? at;
    }
    if (reason !== null) {
      group.needsYou++;
      needsYou.push({ ...row, reason, at });
    }
    if (
      isThreadWorking(thread) &&
      (thread.remoteWorking || threadRuntimeIsActive(thread.runtime))
    ) {
      moving.push({ ...row, startedAt: resolveThreadWorkingStartedAt(thread) });
    }
  }
  needsYou.sort(
    (a, b) =>
      priorities[a.reason] - priorities[b.reason] ||
      b.at.localeCompare(a.at) ||
      a.key.localeCompare(b.key),
  );
  moving.sort(
    (a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? "") || a.key.localeCompare(b.key),
  );
  return { projects, needsYou, moving, finished };
}
