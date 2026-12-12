import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { makeThreadFixture } from "../../test-fixtures";
import { decodeQuickPrompts, readQuickPrompts, saveQuickPrompts } from "./homePreferences";
import { projectPills, filterHomeLists } from "./homeProjects";
import { buildHomeTimeline, laneBar } from "./homeTimeline.logic";
import { frontendRecoverySteps, homeVersionMismatch } from "./homeVersion";
import { buildHomeLists } from "./homeLists";

const base = makeThreadFixture();
const now = "2026-01-02T12:00:00.000Z";
const before = DateTime.makeUnsafe("2026-01-02T10:00:00Z");
const after = DateTime.makeUnsafe("2026-01-02T11:00:00Z");
const project = {
  id: base.projectId,
  environmentId: base.environmentId,
  title: "Tools",
  createdAt: now,
  updatedAt: now,
};
function shell(id: string, patch: Partial<typeof base.source> = {}) {
  return presentThreadShell(base.environmentId, {
    ...base.source,
    id: ThreadId.make(id),
    ...patch,
  });
}
const completed = {
  latestRunId: RunId.make("run"),
  status: "completed",
  latestRunCompletedAt: after,
  lastVisitedAt: before,
} as const;

describe("buildHomeLists", () => {
  it("orders requests, plans, guests, limits and unseen completions and respects the server visit", () => {
    const { needsYou, moving, projects, finished } = buildHomeLists({
      projects: [project],
      now,
      localVisits: {
        [base.environmentId + ":done"]: now,
      },
      threads: [
        shell("done", completed),
        shell("seen", { ...completed, lastVisitedAt: after }),
        shell("paused", {
          ...completed,
          status: "failed",
          lastErrorClass: "usage_limit",
          lastError: "Limit reached",
          lastVisitedAt: after,
        }),
        shell("guest", { pendingGuestMessageCount: 1 }),
        shell("plan", {
          ...completed,
          interactionMode: "plan",
          hasActionableProposedPlan: true,
          pendingGuestMessageCount: 1,
        }),
        shell("ask", {
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("ask"),
            kind: "user_input",
            createdAt: after,
          },
        }),
        shell("moving", {
          status: "running",
          latestRunId: RunId.make("active"),
          activeRunId: RunId.make("active"),
          activityRunStartedAt: before,
          runningSubagentCount: 2,
        }),
        shell("failed", { ...completed, status: "failed" }),
        shell("reviewed-failure", { ...completed, status: "failed", lastVisitedAt: after }),
      ],
    });
    expect(needsYou.map((row) => row.reason)).toEqual([
      "input",
      "plan",
      "request",
      "failed",
      "limited",
      "finished",
    ]);
    expect(moving.map((row) => [row.thread.id, row.thread.runningSubagentCount])).toEqual([
      ["moving", 2],
    ]);
    expect(projects[0]).toMatchObject({ open: 9, needsYou: 6 });
    expect(finished).toBe(2);
  });

  it("uses a local visit on older servers and ignores archived projects", () => {
    const legacy = shell("legacy", completed);
    const { lastVisitedAt: oldVisit, ...olderShell } = legacy;
    const unseen = buildHomeLists({
      projects: [project],
      now,
      threads: [olderShell],
      localVisits: { [base.environmentId + ":legacy"]: oldVisit! },
    });
    expect(unseen.needsYou.map((row) => row.reason)).toEqual(["finished"]);
    expect(
      buildHomeLists({
        projects: [{ ...project, archivedAt: now }],
        now,
        threads: [legacy],
        localVisits: {},
      }),
    ).toEqual({ projects: [], needsYou: [], moving: [], finished: 0 });
  });

  it("hides parked and child threads, includes woken threads and scopes identical project IDs by environment", () => {
    const run = {
      status: "running",
      latestRunId: RunId.make("run"),
      activeRunId: RunId.make("run"),
    } as const;
    const later = DateTime.makeUnsafe("2026-01-03T00:00:00Z");
    const other = EnvironmentId.make("other");
    const { needsYou, moving, projects } = buildHomeLists({
      now,
      localVisits: {},
      projects: [project, { ...project, environmentId: other }],
      threads: [
        shell("archive", { ...run, archivedAt: after }),
        shell("deleted", { ...run, deletedAt: after }),
        shell("settled", { ...completed, settledOverride: "settled" }),
        shell("snoozed", { ...completed, snoozedUntil: later }),
        shell("child", {
          ...run,
          lineage: { ...base.lineage, parentThreadId: base.id, relationshipToParent: "subagent" },
        }),
        shell("remote child", {
          ...run,
          delegatedFrom: { environmentId: other, threadId: base.id, title: "Parent" },
        }),
        shell("woken", { ...completed, snoozedUntil: before }),
        { ...shell("remote", run), environmentId: other },
      ],
    });
    expect(needsYou.map((row) => row.thread.id)).toEqual(["woken"]);
    expect(moving.map((row) => row.thread.id)).toEqual(["remote"]);
    expect(projects.map(({ open }) => open)).toEqual([1, 1]);
  });
});

describe("Home project selection", () => {
  it("pins within activity order and preserves scoped selection and counts across overflow", () => {
    const projects = Array.from({ length: 7 }, (_, i) => ({
      ...project,
      environmentId: EnvironmentId.make(String(i)),
      pinnedAt: i === 4 ? now : null,
      updatedAt: new Date(Date.parse(now) - i * 60_000).toISOString(),
    }));
    const lists = buildHomeLists({
      projects,
      localVisits: {},
      now,
      threads: projects.slice(5).map((p) => ({
        ...shell("done", completed),
        environmentId: p.environmentId,
      })),
    });
    const key = lists.projects.at(-1)!.key;
    const { visible, overflow } = projectPills(lists.projects, key);
    expect(visible[0]!.project.pinnedAt).toBe(now);
    expect(visible).toHaveLength(4);
    expect(visible.at(-1)!.key).toBe(key);
    expect(overflow).toHaveLength(3);
    expect(new Set([...visible, ...overflow].map((p) => p.key)).size).toBe(7);
    const selected = filterHomeLists(lists, key);
    expect(selected.needsYou.map((row) => row.thread.environmentId)).toEqual([
      selected.selected!.project.environmentId,
    ]);
    expect(selected.finished).toBe(1);
    expect(filterHomeLists(lists, "missing").finished).toBe(2);
  });
});

describe("Home timeline", () => {
  it("scopes parents, excludes forks and prior runs, ranks real finishes, and aligns bar bounds", () => {
    const active = {
      status: "running",
      latestRunId: RunId.make("run"),
      activeRunId: RunId.make("run"),
      activityRunStartedAt: before,
    } as const;
    const parent = shell("parent", active);
    const remote = EnvironmentId.make("remote");
    const lineage = {
      ...base.lineage,
      relationshipToParent: "subagent",
      parentThreadId: parent.id,
    } as const;
    const current = { ...completed, lineage, createdAt: before, latestRunStartedAt: before };
    const threads = [
      parent,
      { ...shell("parent", active), environmentId: remote },
      shell("running", { ...active, lineage, activityRunStartedAt: after }),
      shell("second", current),
      {
        ...shell("first", {
          ...current,
          lineage: base.lineage,
          latestRunCompletedAt: DateTime.makeUnsafe("2026-01-02T10:30:00Z"),
          delegatedFrom: {
            threadId: parent.id,
            environmentId: parent.environmentId,
            title: parent.title,
          },
        }),
        environmentId: remote,
      },
      shell("old", { ...current, latestRunStartedAt: DateTime.makeUnsafe("2026-01-01T10:00:00Z") }),
      shell("older-child-follow-up", {
        ...current,
        createdAt: DateTime.makeUnsafe("2026-01-01T10:00:00Z"),
      }),
      shell("no-finish", { ...current, latestRunCompletedAt: undefined }),
      shell("fork", { ...current, lineage: { ...lineage, relationshipToParent: "fork" } }),
    ];
    const lists = buildHomeLists({
      threads,
      projects: [project, { ...project, environmentId: remote }],
      localVisits: {},
      now,
    });
    const timeline = buildHomeTimeline(lists.moving, threads);
    const group = timeline.find((g) => g.parent.thread.environmentId === parent.environmentId)!;
    expect(timeline).toHaveLength(2);
    expect(timeline.find((g) => g.parent.thread.environmentId === remote)!.children).toEqual([]);
    expect(group.children.map((c) => [c.thread.id, c.place])).toEqual([
      ["running", null],
      ["first", 1],
      ["second", 2],
    ]);
    const axisStart = group.parent.start!;
    expect(laneBar(group.children[0]!, axisStart, Date.parse(now))).toEqual({
      left: "50%",
      width: "50%",
    });
    expect(laneBar(group.children[1]!, axisStart, Date.parse(now))).toEqual({
      left: "0%",
      width: "25%",
    });
  });
});

describe("Home preferences and versions", () => {
  it("retains an intentionally empty prompt list and survives unavailable or malformed storage", () => {
    expect(decodeQuickPrompts("[]")).toEqual([]);
    expect(decodeQuickPrompts('["custom"]')).toEqual(["custom"]);
    expect(decodeQuickPrompts('["custom",3]')).toEqual(decodeQuickPrompts(null));
    expect(decodeQuickPrompts("bad json")).toHaveLength(3);
    expect(() => saveQuickPrompts(["one"])).not.toThrow();
    expect(readQuickPrompts()).toEqual(decodeQuickPrompts(null));
  });
  it("requires two known, different versions and shows recovery steps for the installed release", () => {
    const tag = "0.1.16-nightly.20261210.6004";
    expect(homeVersionMismatch(tag, undefined)).toBeNull();
    expect(homeVersionMismatch("", tag)).toBeNull();
    expect(homeVersionMismatch(tag, tag)).toBeNull();
    expect(homeVersionMismatch("0.0.0", tag)).toBeNull();
    expect(homeVersionMismatch("0.1.15", tag)).toEqual({ frontend: "0.1.15", desktop: tag });
    const steps = frontendRecoverySteps(tag);
    expect(steps).toContain(`version ${tag}`);
    expect(steps).toContain("View → Restore Bundled Frontend");
    expect(steps).toContain("github.com/abdullah1854/golden-spring/releases");
  });
});
