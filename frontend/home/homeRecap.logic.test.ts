import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { sortWorkingThreadsBySend } from "@t3tools/client-runtime/state/thread-inbox";
import * as DateTime from "effect/DateTime";
import { makeThreadFixture } from "../../test-fixtures";
import { buildHomeLists } from "./homeLists";
import { filterHomeLists } from "./homeProjects";
import {
  buildHomeRecap,
  capRows,
  filterHomeRecap,
  localDayBounds,
  recentProjectThreads,
  resolveRecapStatus,
  threadSentAtMs,
} from "./homeRecap.logic";

const base = makeThreadFixture();
const at = (iso: string) => DateTime.makeUnsafe(iso);
// 14:00 on 10 December in a UTC+8 zone, whose day runs 16:00 to 16:00 UTC.
const now = "2026-12-10T06:00:00.000Z";
const localTestDay = {
  startMs: Date.parse("2026-12-09T16:00:00.000Z"),
  endMs: Date.parse("2026-12-10T16:00:00.000Z"),
};
const project = {
  id: base.projectId,
  environmentId: base.environmentId,
  title: "Tools",
  createdAt: now,
  updatedAt: now,
};
function shell(id: string, sentAt: string | null, patch: Partial<typeof base.source> = {}) {
  return presentThreadShell(base.environmentId, {
    ...base.source,
    id: ThreadId.make(id),
    createdAt: at("2026-11-01T00:00:00Z"),
    latestUserAuthoredMessageAt: sentAt === null ? null : at(sentAt),
    ...patch,
  });
}
const ongoingTag = { tags: ["ongoing"] };
const running = {
  status: "running",
  latestRunId: RunId.make("run"),
  activeRunId: RunId.make("run"),
} as const;
const unseenDone = {
  status: "completed",
  latestRunId: RunId.make("run"),
  latestRunCompletedAt: at("2026-12-10T05:00:00Z"),
  lastVisitedAt: at("2026-12-10T04:00:00Z"),
} as const;

function recap(threads: ReturnType<typeof shell>[], day = localTestDay, projects = [project]) {
  const lists = buildHomeLists({ projects, threads, localVisits: {}, now });
  return {
    lists,
    recap: buildHomeRecap({ projects: lists.projects, threads, localVisits: {}, now, day }),
  };
}

describe("threadSentAtMs", () => {
  it("reads the key the sidebar's by-send order sorts on", () => {
    const threads = [
      shell("written", "2026-12-10T03:00:00Z"),
      shell("created-later", "2026-12-08T00:00:00Z", { createdAt: at("2026-12-10T04:00:00Z") }),
      shell("never-written", null, { createdAt: at("2026-12-09T00:00:00Z") }),
      // Older servers send no authored time; the run request stands in.
      shell("legacy", null, {
        latestUserAuthoredMessageAt: undefined,
        latestRunId: RunId.make("legacy"),
        status: "completed",
        latestRunRequestedAt: at("2026-12-10T05:00:00Z"),
      }),
    ];
    expect(threads.map(threadSentAtMs).map((ms) => new Date(ms).toISOString())).toEqual([
      "2026-12-10T03:00:00.000Z",
      "2026-12-10T04:00:00.000Z",
      "2026-12-09T00:00:00.000Z",
      "2026-12-10T05:00:00.000Z",
    ]);
    expect(sortWorkingThreadsBySend(threads).map((thread) => thread.id)).toEqual(
      threads.toSorted((a, b) => threadSentAtMs(b) - threadSentAtMs(a)).map((thread) => thread.id),
    );
  });
});

it("resumes the three most recent conversations only in the chosen environment and project", () => {
  const rows = ["1", "4", "2", "3"].map((id) => shell(id, `2026-12-10T0${id}:00:00Z`, unseenDone));
  const common = shell("hidden", now, unseenDone);
  const visible = recentProjectThreads(
    [
      ...rows,
      { ...common, environmentId: EnvironmentId.make("other-machine") },
      { ...common, projectId: ProjectId.make("other-project") },
      { ...common, archivedAt: now },
      { ...common, deletedAt: now },
      { ...common, lineage: { ...common.lineage, sideChat: true } },
      { ...common, latestRun: null, latestUserMessageAt: null, visibleItemCount: 0 },
    ],
    scopeProjectRef(base.environmentId, base.projectId),
  );
  expect(visible.map((row) => row.thread.id)).toEqual(["4", "3", "2"]);
});

describe("buildHomeRecap", () => {
  const threads = [
    shell("midnight", "2026-12-09T16:00:00Z"),
    shell("yesterday", "2026-12-09T15:59:59.999Z"),
    shell("working", "2026-12-10T05:30:00Z", running),
    shell("unseen", "2026-12-10T04:30:00Z", unseenDone),
    shell("ongoing-today", "2026-12-10T03:00:00Z", ongoingTag),
    shell("settled", "2026-12-10T02:00:00Z", {
      settledOverride: "settled",
      settledAt: at("2026-12-10T02:30:00Z"),
    }),
    shell("ongoing-old", "2026-12-08T03:00:00Z", { ...ongoingTag, ...running }),
    shell("ongoing-settled", "2026-12-10T01:00:00Z", {
      ...ongoingTag,
      settledOverride: "settled",
      settledAt: at("2026-12-10T01:30:00Z"),
    }),
    shell("archived", "2026-12-10T05:00:00Z", { ...ongoingTag, archivedAt: at(now) }),
    shell("deleted", "2026-12-10T05:00:00Z", { ...ongoingTag, deletedAt: at(now) }),
    shell("subagent", "2026-12-10T05:00:00Z", {
      lineage: { ...base.lineage, parentThreadId: base.id, relationshipToParent: "subagent" },
    }),
    shell("delegated", "2026-12-10T05:00:00Z", {
      delegatedFrom: { environmentId: base.environmentId, threadId: base.id, title: "Parent" },
    }),
    {
      ...shell("other-project", "2026-12-10T05:00:00Z", ongoingTag),
      environmentId: EnvironmentId.make("other"),
    },
  ];

  it("lists today's threads by local day, newest first, settled ones included", () => {
    const { today } = recap(threads).recap;
    expect(today.map((row) => [row.thread.id, row.status])).toEqual([
      ["working", "working"],
      ["unseen", "done-unseen"],
      ["ongoing-today", "ongoing"],
      ["settled", "settled"],
      ["ongoing-settled", "settled"],
      ["midnight", null],
    ]);
    expect(today[0]!.sentAt).toBe("2026-12-10T05:30:00.000Z");
  });

  it("lists every thread marked ongoing that is not settled, by latest send", () => {
    const { ongoing } = recap(threads).recap;
    expect(ongoing.map((row) => [row.thread.id, row.status])).toEqual([
      ["ongoing-today", null],
      ["ongoing-old", "working"],
    ]);
  });

  it("rolls over at local midnight", () => {
    const tomorrow = { startMs: localTestDay.endMs, endMs: localTestDay.endMs + 86_400_000 };
    const after = recap(threads, tomorrow).recap;
    expect(after.today).toEqual([]);
    expect(after.ongoing).toHaveLength(2);
  });

  it("follows the selected project pill", () => {
    const other = { ...project, environmentId: EnvironmentId.make("other") };
    const { lists, recap: both } = recap(threads, localTestDay, [project, other]);
    const otherKey = lists.projects.find(
      (entry) => entry.project.environmentId === other.environmentId,
    )!.key;
    const scoped = filterHomeRecap(both, filterHomeLists(lists, otherKey).selected);
    expect(scoped.today.map((row) => row.thread.id)).toEqual(["other-project"]);
    expect(scoped.ongoing.map((row) => row.thread.id)).toEqual(["other-project"]);
    expect(both.today).toHaveLength(7);
    expect(filterHomeRecap(both, filterHomeLists(lists, undefined).selected)).toBe(both);
  });
});

describe("resolveRecapStatus", () => {
  const row = (
    status: Parameters<typeof resolveRecapStatus>[0]["status"],
    flags: Partial<{ isUnread: boolean; isWoke: boolean; isSettled: boolean; isOngoing: boolean }>,
  ) => ({ status, isUnread: false, isWoke: false, isSettled: false, isOngoing: false, ...flags });

  it("matches the sidebar highlight and adds Settled only to Today", () => {
    expect(resolveRecapStatus(row("working", { isOngoing: true }), "ongoing")).toBe("working");
    expect(resolveRecapStatus(row("ready", { isOngoing: true, isUnread: true }), "ongoing")).toBe(
      "done-unseen",
    );
    expect(resolveRecapStatus(row("ready", { isOngoing: true }), "ongoing")).toBeNull();
    expect(resolveRecapStatus(row("ready", { isOngoing: true }), "today")).toBe("ongoing");
    expect(resolveRecapStatus(row("ready", { isSettled: true, isUnread: true }), "today")).toBe(
      "settled",
    );
    expect(resolveRecapStatus(row("ready", { isWoke: true, isUnread: true }), "today")).toBeNull();
    expect(resolveRecapStatus(row("approval", { isOngoing: true }), "today")).toBeNull();
  });
});

describe("localDayBounds and capRows", () => {
  it("spans this host's calendar day and caps Today at eight rows until expanded", () => {
    const instant = Date.parse(now);
    const day = localDayBounds(instant);
    const start = new Date(day.startMs);
    expect(day.startMs).toBeLessThanOrEqual(instant);
    expect(day.endMs).toBeGreaterThan(instant);
    expect([start.getHours(), start.getMinutes(), start.getSeconds()]).toEqual([0, 0, 0]);
    expect(localDayBounds(day.endMs).startMs).toBe(day.endMs);
    expect(localDayBounds(day.endMs - 1)).toEqual(day);

    const rows = Array.from({ length: 11 }, (_, index) => index);
    expect(capRows(rows, false)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(capRows(rows, true)).toBe(rows);
    expect(capRows(rows.slice(0, 8), false)).toHaveLength(8);
  });
});
