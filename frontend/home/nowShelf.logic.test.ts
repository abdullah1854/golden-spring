import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  RuntimeRequestId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { makeThreadFixture } from "../../test-fixtures";
import { summarizeGroupStatus } from "./groupStatusSummary";
import { buildNowShelf, NOW_SHELF_KINDS, sameNowShelf } from "./nowShelf.logic";

const AT = "2026-12-10T10:00:00.000Z";
const providerInstanceId = ProviderInstanceId.make("codex");
const runtime = (status: "running" | "idle" | "failed" | "preparing", usageLimit = false) => ({
  status,
  activeRunId: status === "running" ? RunId.make("run") : null,
  providerInstanceId,
  providerName: null,
  lastError: null,
  ...(usageLimit ? { lastErrorClass: "usage_limit" as const } : {}),
  updatedAt: AT,
});
const completedRun = {
  runId: RunId.make("run"),
  status: "completed" as const,
  requestedAt: "2026-12-10T09:50:00.000Z",
  startedAt: "2026-12-10T09:50:01.000Z",
  completedAt: AT,
  assistantMessageId: null,
};

type Kind =
  | "working"
  | "waiting"
  | "preparing"
  | "approval"
  | "input"
  | "request"
  | "limited"
  | "failed"
  | "done-unseen"
  | "done-seen"
  | "ongoing"
  | "idle";

/** `sentAt` is the owner's last message, which orders each bucket. */
function thread(id: string, kind: Kind, sentAt = "2026-12-10T08:00:00.000Z") {
  const base = makeThreadFixture({
    id: ThreadId.make(id),
    title: `Thread ${id}`,
    latestUserAuthoredMessageAt: sentAt,
  });
  switch (kind) {
    case "working":
      return {
        ...base,
        runtime: runtime("running"),
        latestRun: { ...completedRun, status: "running" as const, completedAt: null },
      };
    case "waiting":
      return { ...base, runtime: runtime("idle"), latestRun: completedRun, lastVisitedAt: AT };
    case "preparing":
      return { ...base, runtime: runtime("preparing") };
    case "approval":
      return { ...base, hasPendingApprovals: true };
    case "input":
      return { ...base, hasPendingUserInput: true };
    case "request":
      return { ...base, pendingGuestMessageCount: 1 };
    case "limited":
      return { ...base, runtime: runtime("failed", true), latestRun: null };
    case "failed":
      return { ...base, runtime: runtime("failed"), latestRun: null };
    case "done-unseen":
      return { ...base, latestRun: completedRun, lastVisitedAt: "2026-12-10T09:00:00.000Z" };
    case "done-seen":
      return { ...base, latestRun: completedRun, lastVisitedAt: "2026-12-10T11:00:00.000Z" };
    case "ongoing":
      return { ...base, source: { ...base.source, tags: ["ongoing"] } };
    case "idle":
      return base;
  }
}

const titles = (entries: ReturnType<typeof buildNowShelf>) => entries.map((entry) => entry.title);
const noPlace = () => null;

describe("buildNowShelf", () => {
  it("lists what needs the owner, then failures, then running work, then unread finishes", () => {
    const entries = buildNowShelf(
      [
        thread("done", "done-unseen"),
        thread("run", "working"),
        thread("fail", "failed"),
        thread("ask", "approval"),
      ],
      noPlace,
    );
    expect(entries.map((entry) => entry.kind)).toEqual(NOW_SHELF_KINDS);
    expect(titles(entries)).toEqual(["Thread ask", "Thread fail", "Thread run", "Thread done"]);
  });

  it("lists the most recently sent thread first within each kind", () => {
    const entries = buildNowShelf(
      [
        thread("old", "working", "2026-12-10T07:00:00.000Z"),
        thread("new", "working", "2026-12-10T09:00:00.000Z"),
        thread("mid", "waiting", "2026-12-10T08:00:00.000Z"),
      ],
      noPlace,
    );
    expect(titles(entries)).toEqual(["Thread new", "Thread mid", "Thread old"]);
  });

  it("counts every request for the owner as attention and background waits as working", () => {
    const entries = buildNowShelf(
      [
        thread("a", "approval"),
        thread("i", "input"),
        thread("r", "request"),
        thread("l", "limited"),
        thread("w", "waiting"),
        thread("p", "preparing"),
      ],
      noPlace,
    );
    expect(Object.fromEntries(entries.map((entry) => [entry.title, entry.kind]))).toEqual({
      "Thread a": "attention",
      "Thread i": "attention",
      "Thread r": "attention",
      "Thread l": "attention",
      "Thread w": "working",
      "Thread p": "working",
    });
    expect(entries.find((entry) => entry.title === "Thread l")?.status).toBe("limited");
  });

  it("dates requests from the prompt rather than the run and resets on replacement", () => {
    const busy = thread("a", "working");
    const awaiting = (at: string) => ({
      ...busy,
      hasPendingApprovals: true,
      source: {
        ...busy.source,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("approval"),
          kind: "command" as const,
          createdAt: DateTime.makeUnsafe(at),
        },
      },
    });
    const a = buildNowShelf([awaiting(AT)], noPlace);
    expect(a[0]).toMatchObject({
      kind: "attention",
      status: "approval",
      waitingSince: AT,
      startedAt: null,
    });
    expect(sameNowShelf(a, buildNowShelf([awaiting(completedRun.startedAt)], noPlace))).toBe(false);
    expect(buildNowShelf([busy], noPlace)[0]?.waitingSince).toBeNull();
    expect(
      buildNowShelf([{ ...busy, hasPendingUserInput: true, pendingUserInputAt: AT }], noPlace)[0]
        ?.waitingSince,
    ).toBe(AT);
    expect(buildNowShelf([thread("b", "approval")], noPlace)[0]?.waitingSince).toBeNull();
  });

  it("leaves out quiet, ongoing-only, settled, archived and deleted threads", () => {
    const entries = buildNowShelf(
      [
        thread("idle", "idle"),
        thread("seen", "done-seen"),
        thread("ongoing", "ongoing"),
        { ...thread("settled", "working"), settledOverride: "settled" as const },
        { ...thread("archived", "approval"), archivedAt: AT },
        { ...thread("deleted", "failed"), deletedAt: AT },
      ],
      noPlace,
    );
    expect(entries).toEqual([]);
  });

  it("names the thread's group, or its project when it has none", () => {
    const grouped = { ...thread("g", "working"), group: { id: "g1", name: "Billing" } };
    const loose = { ...thread("l", "working"), environmentId: EnvironmentId.make("mac") };
    const entries = buildNowShelf([grouped, loose], (candidate) =>
      candidate.group ? candidate.group.name : `project on ${candidate.environmentId}`,
    );
    expect(entries.map((entry) => entry.place)).toEqual(["Billing", "project on mac"]);
  });

  it("times the work in progress even when a newer message has been queued", () => {
    const running = thread("active", "working");
    const resumed = {
      ...running,
      runtime: { ...runtime("running"), activityStartedAt: completedRun.startedAt },
      latestRun: {
        ...completedRun,
        runId: RunId.make("new"),
        status: "queued" as const,
        startedAt: null,
        completedAt: null,
      },
    };
    const start = (candidate: typeof running) => buildNowShelf([candidate], noPlace)[0]?.startedAt;
    expect(start(running)).toBe(completedRun.startedAt);
    expect(start(resumed)).toBe(completedRun.startedAt);
    expect(start({ ...resumed, runtime: runtime("running") })).toBeNull();
    expect(start({ ...resumed, hasPendingApprovals: true })).toBeNull();
    expect(start(thread("idle", "waiting"))).toBeNull();
    expect(start(thread("done", "done-unseen"))).toBeNull();
  });

  it("buckets each thread exactly as the group heading chips count it", () => {
    const members = (
      [
        "working",
        "waiting",
        "approval",
        "limited",
        "failed",
        "done-unseen",
        "done-seen",
        "ongoing",
        "idle",
      ] as const
    ).map((kind, index) => thread(`t${index}`, kind));
    const summary = summarizeGroupStatus(members);
    const entries = buildNowShelf(members, noPlace);
    for (const kind of NOW_SHELF_KINDS) {
      expect(entries.filter((entry) => entry.kind === kind).length, kind).toBe(summary[kind]);
    }
  });
});

describe("sameNowShelf", () => {
  const shelf = () => buildNowShelf([thread("a", "approval"), thread("b", "working")], noPlace);

  it("treats a rebuilt shelf with the same rows as unchanged", () => {
    expect(sameNowShelf(shelf(), shelf())).toBe(true);
  });

  it("sees a new title, state, start time, place or order", () => {
    const [first, second] = shelf();
    expect(sameNowShelf(shelf(), [{ ...first!, title: "Renamed" }, second!])).toBe(false);
    expect(sameNowShelf(shelf(), [{ ...first!, kind: "failed" }, second!])).toBe(false);
    expect(sameNowShelf(shelf(), [{ ...first!, place: "Billing" }, second!])).toBe(false);
    expect(sameNowShelf(shelf(), [first!, { ...second!, startedAt: AT }])).toBe(false);
    expect(sameNowShelf(shelf(), [second!, first!])).toBe(false);
    expect(sameNowShelf(shelf(), [first!])).toBe(false);
  });
});
