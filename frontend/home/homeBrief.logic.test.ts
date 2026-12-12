import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { MessageId, RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import {
  BRIEF_STALE_AFTER_MS,
  briefIdentity,
  briefReadTarget,
  isBriefStale,
  isRunOpen,
  latestBrief,
  pickHomeBriefThread,
} from "./homeBrief.logic";
import { HOME_BRIEF_TAG } from "./homeTags";

type Run = NonNullable<EnvironmentThreadShell["latestRun"]>;

const run = (id: string, status: Run["status"], completedAt: string | null): Run => ({
  runId: RunId.make(id),
  status,
  requestedAt: "2026-12-10T22:00:00.000Z",
  startedAt: "2026-12-10T22:00:01.000Z",
  completedAt,
  assistantMessageId: null,
});

function thread(
  id: string,
  options: {
    readonly tags?: readonly string[];
    readonly latestRun?: Run | null;
    readonly archivedAt?: string;
  } = {},
): EnvironmentThreadShell {
  const base = makeThreadFixture({
    id: ThreadId.make(id),
    latestRun: options.latestRun ?? null,
    ...(options.archivedAt ? { archivedAt: options.archivedAt } : {}),
  });
  return {
    ...base,
    source: { ...base.source, tags: options.tags ? [...options.tags] : undefined },
  };
}

describe("pickHomeBriefThread", () => {
  it("finds nothing without the tag", () => {
    expect(pickHomeBriefThread([thread("t1"), thread("t2", { tags: ["ongoing"] })])).toBeNull();
  });

  it("takes the tagged thread whose brief is newest, and skips archived ones", () => {
    const older = thread("older", {
      tags: [HOME_BRIEF_TAG],
      latestRun: run("r1", "completed", "2026-12-09T23:00:00.000Z"),
    });
    const newer = thread("newer", {
      tags: [HOME_BRIEF_TAG],
      latestRun: run("r2", "completed", "2026-12-10T23:00:00.000Z"),
    });
    const archived = thread("archived", {
      tags: [HOME_BRIEF_TAG],
      latestRun: run("r3", "completed", "2026-12-11T00:00:00.000Z"),
      archivedAt: "2026-12-11T00:01:00.000Z",
    });
    expect(pickHomeBriefThread([older, newer, archived])?.id).toBe("newer");
    expect(pickHomeBriefThread([newer, older])?.id).toBe("newer");
  });
});

describe("briefReadTarget", () => {
  it("reads again once a run finishes, but not while it runs", () => {
    const done = briefReadTarget(
      thread("t1", { latestRun: run("r1", "completed", "2026-12-10T23:00:00.000Z") }),
    );
    const open = briefReadTarget(thread("t1", { latestRun: run("r2", "running", null) }));
    const next = briefReadTarget(
      thread("t1", { latestRun: run("r2", "completed", "2026-12-11T23:00:00.000Z") }),
    );
    expect(done.keepOlder).toBe(false);
    expect(open.keepOlder).toBe(true);
    expect(new Set([done.stamp, open.stamp, next.stamp]).size).toBe(3);
    expect(isRunOpen(run("r2", "waiting", null))).toBe(true);
    expect(isRunOpen(run("r2", "failed", "2026-12-11T23:00:00.000Z"))).toBe(false);
    expect(isRunOpen(null)).toBe(false);
  });
});

type Message = Parameters<typeof latestBrief>[0][number];
type ProjectionRun = Parameters<typeof latestBrief>[1][number];

const at = (iso: string) => DateTime.makeUnsafe(iso);
const message = (
  id: string,
  runId: string | null,
  createdAt: string,
  patch: Partial<Message> = {},
): Message => ({
  id: MessageId.make(id),
  role: "assistant",
  text: `Brief ${id}`,
  runId: runId === null ? null : RunId.make(runId),
  streaming: false,
  createdAt: at(createdAt),
  updatedAt: at(createdAt),
  ...patch,
});
const projectionRun = (
  id: string,
  status: ProjectionRun["status"],
  completedAt: string | null,
): ProjectionRun => ({
  id: RunId.make(id),
  status,
  requestedAt: at("2026-12-10T22:00:00.000Z"),
  completedAt: completedAt === null ? null : at(completedAt),
});

describe("latestBrief", () => {
  it("takes the final assistant message of the latest completed run, in full", () => {
    const text = "# Morning\n\n- Two tests to check\n- [Notes](https://example.com/notes)";
    const brief = latestBrief(
      [
        message("m1", "r1", "2026-12-10T22:01:00.000Z", { text: "Checking the calendar." }),
        message("m2", "r1", "2026-12-10T22:05:00.000Z", { text }),
        message("u1", "r1", "2026-12-10T22:00:00.000Z", { role: "user", text: "Brief me" }),
      ],
      [projectionRun("r1", "completed", "2026-12-10T22:06:00.000Z")],
    );
    expect(brief).toEqual({
      messageId: "m2",
      runId: "r1",
      text,
      writtenAt: "2026-12-10T22:06:00.000Z",
    });
  });

  it("keeps the previous brief while a run is open or after one fails", () => {
    const runs = [
      projectionRun("r1", "completed", "2026-12-09T22:06:00.000Z"),
      projectionRun("r2", "failed", "2026-12-10T22:02:00.000Z"),
      projectionRun("r3", "running", null),
    ];
    const brief = latestBrief(
      [
        message("m1", "r1", "2026-12-09T22:05:00.000Z"),
        message("m2", "r2", "2026-12-10T22:01:00.000Z", { text: "Half a brief" }),
        message("m3", "r3", "2026-12-11T22:01:00.000Z", { streaming: true }),
      ],
      runs,
    );
    expect(brief?.messageId).toBe("m1");
  });

  it("falls back to the latest finished assistant message without run records", () => {
    expect(
      latestBrief(
        [
          message("m1", null, "2026-12-10T22:05:00.000Z"),
          message("m2", null, "2026-12-10T22:06:00.000Z", { streaming: true }),
        ],
        [],
      )?.messageId,
    ).toBe("m1");
    expect(latestBrief([], [])).toBeNull();
    expect(latestBrief([], [projectionRun("r1", "completed", "2026-12-10T22:06:00.000Z")])).toBe(
      null,
    );
  });
});

describe("brief freshness and dismissal", () => {
  it("is stale only past 36 hours", () => {
    const writtenAt = "2026-12-10T00:00:00.000Z";
    const written = Date.parse(writtenAt);
    expect(isBriefStale(writtenAt, written + BRIEF_STALE_AFTER_MS)).toBe(false);
    expect(isBriefStale(writtenAt, written + BRIEF_STALE_AFTER_MS + 1)).toBe(true);
    expect(isBriefStale("not a date", written)).toBe(false);
  });

  it("dismisses one run's brief, so the next run's shows again", () => {
    const first = briefIdentity("env:t1", { runId: "r1", messageId: "m1" });
    expect(briefIdentity("env:t1", { runId: "r1", messageId: "m9" })).toBe(first);
    expect(briefIdentity("env:t1", { runId: "r2", messageId: "m2" })).not.toBe(first);
    expect(briefIdentity("env:t1", { runId: null, messageId: "m2" })).not.toBe(first);
  });
});
