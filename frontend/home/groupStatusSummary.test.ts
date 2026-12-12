import { describe, expect, it } from "vite-plus/test";
import { ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { makeThreadFixture } from "../../test-fixtures";
import { m } from "../../i18n/messages";
import {
  describeGroupStatus,
  summarizeGroupStatus,
  visibleGroupStatusChips,
} from "./groupStatusSummary";

const COMPLETED_AT = "2026-12-10T10:00:00.000Z";
const providerInstanceId = ProviderInstanceId.make("codex");
const runtime = (status: "running" | "idle" | "failed") => ({
  status,
  activeRunId: status === "running" ? RunId.make("run") : null,
  providerInstanceId,
  providerName: null,
  lastError: null,
  updatedAt: COMPLETED_AT,
});
const completedRun = {
  runId: RunId.make("run"),
  status: "completed" as const,
  requestedAt: "2026-12-10T09:50:00.000Z",
  startedAt: "2026-12-10T09:50:01.000Z",
  completedAt: COMPLETED_AT,
  assistantMessageId: null,
};

let next = 0;
function member(
  kind:
    | "working"
    | "waiting"
    | "approval"
    | "failed"
    | "done-unseen"
    | "done-seen"
    | "ongoing"
    | "ongoing-settled"
    | "idle",
) {
  next += 1;
  const base = makeThreadFixture({ id: ThreadId.make(`t${next}`) });
  const tagged = (tags: string[]) => ({ ...base.source, tags });
  switch (kind) {
    case "working":
      return {
        ...base,
        runtime: runtime("running"),
        latestRun: { ...completedRun, status: "running" as const, completedAt: null },
      };
    case "waiting":
      return {
        ...base,
        runtime: runtime("idle"),
        latestRun: completedRun,
        lastVisitedAt: COMPLETED_AT,
      };
    case "approval":
      return { ...base, hasPendingApprovals: true };
    case "failed":
      return { ...base, runtime: runtime("failed"), latestRun: null };
    case "done-unseen":
      return { ...base, latestRun: completedRun, lastVisitedAt: "2026-12-10T09:00:00.000Z" };
    case "done-seen":
      return { ...base, latestRun: completedRun, lastVisitedAt: "2026-12-10T11:00:00.000Z" };
    case "ongoing":
      return {
        ...base,
        latestRun: completedRun,
        lastVisitedAt: "2026-12-10T11:00:00.000Z",
        source: tagged(["ongoing"]),
      };
    case "ongoing-settled":
      return { ...base, settledOverride: "settled" as const, source: tagged(["ongoing"]) };
    case "idle":
      return base;
  }
}

describe("summarizeGroupStatus", () => {
  it("counts every state at once instead of the most urgent one", () => {
    const summary = summarizeGroupStatus([
      member("working"),
      member("working"),
      member("done-unseen"),
      member("ongoing"),
      member("idle"),
    ]);
    expect(summary).toEqual({
      attention: 0,
      failed: 0,
      working: 2,
      "done-unseen": 1,
      ongoing: 1,
      leadTone: "working",
    });
  });

  it("counts a thread waiting on background work as working", () => {
    expect(summarizeGroupStatus([member("waiting")]).working).toBe(1);
  });

  it("counts each member once, in its most urgent bucket", () => {
    const workingOngoing = {
      ...member("working"),
      source: { ...member("idle").source, tags: ["ongoing"] },
    };
    const unseenOngoing = {
      ...member("done-unseen"),
      source: { ...member("idle").source, tags: ["ongoing"] },
    };
    const summary = summarizeGroupStatus([workingOngoing, unseenOngoing]);
    expect([summary.working, summary["done-unseen"], summary.ongoing]).toEqual([1, 1, 0]);
  });

  it("does not count a settled thread as ongoing", () => {
    expect(summarizeGroupStatus([member("ongoing-settled")]).ongoing).toBe(0);
  });

  it("leads with the most urgent state, and with nothing for a quiet group", () => {
    expect(summarizeGroupStatus([member("ongoing"), member("approval")]).leadTone).toBe(
      "attention",
    );
    expect(summarizeGroupStatus([member("ongoing"), member("failed")]).leadTone).toBe("failed");
    expect(summarizeGroupStatus([member("ongoing")]).leadTone).toBe("ongoing");
    expect(summarizeGroupStatus([member("done-seen"), member("idle")]).leadTone).toBeNull();
  });
});

describe("visibleGroupStatusChips", () => {
  it("keeps the three most urgent non-empty buckets", () => {
    const summary = summarizeGroupStatus([
      member("approval"),
      member("failed"),
      member("working"),
      member("done-unseen"),
      member("ongoing"),
    ]);
    expect(visibleGroupStatusChips(summary).map((chip) => chip.tone)).toEqual([
      "attention",
      "failed",
      "working",
    ]);
    expect(visibleGroupStatusChips(summarizeGroupStatus([member("ongoing")]))).toEqual([
      { tone: "ongoing", count: 1 },
    ]);
  });
});

describe("describeGroupStatus", () => {
  it("names every non-empty bucket, most urgent first", () => {
    const summary = summarizeGroupStatus([
      member("ongoing"),
      member("working"),
      member("working"),
      member("done-unseen"),
      member("approval"),
    ]);
    expect(describeGroupStatus(summary, m)).toBe("1 needs you, 2 working, 1 done, 1 ongoing");
  });
});
