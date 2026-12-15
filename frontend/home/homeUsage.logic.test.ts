import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  USAGE_CONTRACT_VERSION,
  UsageDay,
  type UsageBucket,
  type UsageSummary,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION, providersWithUsage } from "../usage/usageProviders";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentUsageStatus } from "../../state/usage";
import type { Project } from "../../types";
import { addDays, buildHeatmapCells, HEATMAP_MAX_WEEKS } from "./activityHeatmap.logic";
import {
  buildMonthlySummary,
  buildUsageHeatmap,
  computeUsageSummaryStats,
  findNearestActiveDay,
  firstUsageHistoryDay,
  formatUsagePeriod,
  HOME_USAGE_RANGES,
  mergeUsageForDay,
  mergeUsageSlice,
  resolveSelectedUsageDay,
  stepUsageDay,
  threadsActiveOnDay,
  usagePeriod,
} from "./homeUsage.logic";

const ENV_ID = EnvironmentId.make("local");
const TODAY = "2026-12-11";

function makeBucket(
  overrides: Partial<UsageBucket> & Pick<UsageBucket, "day" | "provider" | "model">,
): UsageBucket {
  return {
    day: overrides.day,
    provider: overrides.provider,
    model: overrides.model,
    totals: overrides.totals ?? {
      uncachedInputTokens: 1_000,
      cachedInputTokens: 4_000,
      cacheCreationTokens: 0,
      outputTokens: 500,
      reasoningTokens: 100,
    },
    costUsd: overrides.costUsd ?? 1.5,
    cacheSavingsUsd: overrides.cacheSavingsUsd ?? 0.8,
    costSource: overrides.costSource ?? "modelPriced",
    records: overrides.records ?? 4,
    unpricedRecords: overrides.unpricedRecords ?? 0,
    sessions: overrides.sessions ?? 1,
  };
}

function makeEnv(buckets: readonly UsageBucket[]): EnvironmentUsageStatus {
  const providers = [...new Set(buckets.map((bucket) => bucket.provider))];
  const summary: UsageSummary = {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-12-11T10:00:00.000Z",
    timeZone: "Asia/Taipei",
    sinceDay: UsageDay.make("2025-12-12"),
    untilDay: UsageDay.make(TODAY),
    buckets: [...buckets],
    sources: providers.map((provider) => ({
      fingerprint: {
        hostId: "laptop",
        provider,
        resolvedHomePath: `/example/home/.${provider}`,
        volumeId: "1:1",
      },
      status: "ok" as const,
      scannedFiles: 10,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: 25,
      message: null,
    })),
    pricing: {
      status: "fresh",
      source: "litellm",
      fetchedAt: "2026-12-11T00:00:00Z",
      knownModels: 50,
    },
    scanDurationMs: 12,
  };
  return {
    environmentId: ENV_ID,
    label: "Laptop",
    pinned: false,
    isPending: false,
    canReadDiagnostics: true,
    accessRequests: [],
    isConnected: true,
    error: null,
    summary,
  };
}

describe("usagePeriod", () => {
  it("offers six ranges and keeps the original calendar columns for long views", () => {
    expect(HOME_USAGE_RANGES.map((item) => item.label)).toEqual([
      "1D",
      "1W",
      "1M",
      "3M",
      "6M",
      "1Y",
    ]);
    for (const [range, weeks] of [
      ["3m", 13],
      ["6m", 26],
      ["1y", 52],
    ] as const) {
      const grid = buildUsageHeatmap({ today: TODAY, weeks, daily: [], metric: "tokens" });
      expect(usagePeriod(range, TODAY)).toEqual({
        sinceDay: grid.cells[0]!.day,
        untilDay: TODAY,
        weeks,
      });
    }
  });

  it("defaults to today and bounds single-day navigation to real cached calendar dates", () => {
    const first = addDays(TODAY, 1 - HEATMAP_MAX_WEEKS * 7);
    expect(firstUsageHistoryDay(TODAY)).toBe(first);
    for (const requested of [undefined, "2026-12-12", "2026-02-30", "bad", addDays(first, -1)]) {
      expect(usagePeriod("1d", TODAY, requested)).toEqual({
        sinceDay: TODAY,
        untilDay: TODAY,
        weeks: null,
      });
    }
    expect(usagePeriod("1d", TODAY, first)).toEqual({
      sinceDay: first,
      untilDay: first,
      weeks: null,
    });
    expect(formatUsagePeriod(usagePeriod("1d", TODAY, "2026-12-10"), "en-US")).toBe("Dec 10, 2026");
  });

  it.each([
    ["1w", "2027-01-03", "2026-12-28", 7],
    ["1w", "2026-12-12", "2026-12-06", 7],
    ["1w", "2024-03-01", "2024-02-24", 7],
    ["1m", "2024-03-01", "2024-02-01", 30],
    ["1m", "2026-03-01", "2026-01-31", 30],
    ["1m", "2026-12-12", "2026-11-13", 30],
  ] as const)("shows exactly %s ending %s, including empty days", (range, today, first, count) => {
    const period = usagePeriod(range, today, "2025-12-31");
    expect(period).toEqual({ sinceDay: first, untilDay: today, weeks: null });
    const env = makeEnv(
      [addDays(first, -1), first, today, addDays(today, 1)].map((day) =>
        makeBucket({ day: UsageDay.make(day), provider: "codex", model: "example" }),
      ),
    );
    const merged = mergeUsageSlice([env], { ...period, provider: null });
    const cells = buildHeatmapCells({ ...period, daily: merged.daily });
    expect(cells).toHaveLength(count);
    expect(cells[0]?.day).toBe(first);
    expect(cells.at(-1)?.day).toBe(today);
    expect(cells[1]?.totalTokens).toBe(0);
    expect(computeUsageSummaryStats(cells, merged, "tokens")).toMatchObject({
      totalDays: count,
      activeDays: 2,
      totalTokens: 11_000,
      costUsd: 3,
      records: 8,
    });
  });
});

describe("buildUsageHeatmap", () => {
  it("colors cells by cost quartiles when metric is cost", () => {
    const daily = [
      { day: "2026-12-08", totalTokens: 100_000, costUsd: 1 },
      { day: "2026-12-09", totalTokens: 50_000, costUsd: 20 },
      { day: "2026-12-10", totalTokens: 25_000, costUsd: 5 },
      { day: "2026-12-11", totalTokens: 10_000, costUsd: 10 },
    ];
    const byTokens = buildUsageHeatmap({ today: TODAY, weeks: 1, daily, metric: "tokens" });
    const byCost = buildUsageHeatmap({ today: TODAY, weeks: 1, daily, metric: "cost" });
    expect(byTokens.cells.find((c) => c.day === "2026-12-08")?.level).toBe(4);
    expect(byCost.cells.find((c) => c.day === "2026-12-08")?.level).toBe(1);
    expect(byCost.cells.find((c) => c.day === "2026-12-09")?.level).toBe(4);
  });
});

describe("mergeUsageSlice and mergeUsageForDay", () => {
  it("includes every provider supported by the host and isolates its day and range", () => {
    const kinds = [
      "claude",
      "codex",
      "grok",
      "cursor",
      "opencode",
      "antigravity",
      "pi",
      "muse",
    ] as const;
    expect(new Set(PROVIDER_ORDER)).toEqual(new Set(kinds));
    const env = makeEnv(
      kinds.map((provider, index) =>
        makeBucket({
          day: UsageDay.make(TODAY),
          provider,
          model: "example-" + index,
          costUsd: index + 1,
        }),
      ),
    );
    const all = mergeUsageForDay([env], TODAY, null);
    expect(all.costUsd).toBe(36);
    expect(all.totalTokens).toBe(8 * 5500);
    expect(new Set(providersWithUsage(all.providers))).toEqual(new Set(kinds));
    for (const [index, provider] of kinds.entries()) {
      expect(PROVIDER_PRESENTATION[provider].label.length).toBeGreaterThan(0);
      for (const merged of [
        mergeUsageSlice([env], { sinceDay: "2026-12-01", untilDay: TODAY, provider }),
        mergeUsageForDay([env], TODAY, provider),
      ]) {
        expect(merged.costUsd).toBe(index + 1);
        expect(merged.totalTokens).toBe(5500);
        expect(providersWithUsage(merged.providers)).toEqual([provider]);
      }
    }
  });

  it("isolates a single day and optional provider without losing cache savings", () => {
    const env = makeEnv([
      makeBucket({
        day: UsageDay.make("2026-12-10"),
        provider: "claude",
        model: "claude-opus-4-6",
        costUsd: 12,
        cacheSavingsUsd: 4,
      }),
      makeBucket({
        day: UsageDay.make("2026-12-10"),
        provider: "codex",
        model: "gpt-5.4",
        costUsd: 3,
        cacheSavingsUsd: 1,
      }),
      makeBucket({
        day: UsageDay.make("2026-12-11"),
        provider: "claude",
        model: "claude-opus-4-6",
        costUsd: 9,
        cacheSavingsUsd: 2,
      }),
    ]);

    const dec10 = mergeUsageForDay([env], "2026-12-10", null);
    expect(dec10.costUsd).toBe(15);
    expect(dec10.costQuality.cacheSavingsUsd).toBe(5);
    expect(dec10.models.map((m) => m.model)).toEqual(["claude-opus-4-6", "gpt-5.4"]);

    const dec10Codex = mergeUsageForDay([env], "2026-12-10", "codex");
    expect(dec10Codex.costUsd).toBe(3);
    expect(dec10Codex.models).toHaveLength(1);
    expect(dec10Codex.models[0]?.model).toBe("gpt-5.4");

    const range = mergeUsageSlice([env], {
      sinceDay: "2026-12-11",
      untilDay: "2026-12-11",
      provider: null,
    });
    expect(range.costUsd).toBe(9);
  });
});

describe("computeUsageSummaryStats", () => {
  it("computes active days, current/longest streak (tolerating idle today), peak day, and cache hit rate", () => {
    const env = makeEnv([
      makeBucket({
        day: UsageDay.make("2026-12-06"),
        provider: "claude",
        model: "claude-opus-4-6",
        totals: {
          uncachedInputTokens: 100,
          cachedInputTokens: 900,
          cacheCreationTokens: 0,
          outputTokens: 200,
          reasoningTokens: 0,
        },
        costUsd: 2,
      }),
      makeBucket({
        day: UsageDay.make("2026-12-09"),
        provider: "claude",
        model: "claude-opus-4-6",
        totals: {
          uncachedInputTokens: 200,
          cachedInputTokens: 800,
          cacheCreationTokens: 0,
          outputTokens: 500,
          reasoningTokens: 0,
        },
        costUsd: 5,
      }),
      makeBucket({
        day: UsageDay.make("2026-12-10"),
        provider: "claude",
        model: "claude-opus-4-6",
        totals: {
          uncachedInputTokens: 200,
          cachedInputTokens: 800,
          cacheCreationTokens: 0,
          outputTokens: 200,
          reasoningTokens: 0,
        },
        costUsd: 3,
      }),
    ]);
    const merged = mergeUsageSlice([env], {
      sinceDay: "2026-12-06",
      untilDay: TODAY,
      provider: null,
    });
    const heatmap = buildUsageHeatmap({
      today: TODAY,
      weeks: 1,
      daily: merged.daily,
      metric: "tokens",
    });
    const stats = computeUsageSummaryStats(heatmap.cells, merged, "tokens");

    expect(stats.totalDays).toBe(6);
    expect(stats.activeDays).toBe(3);
    expect(stats.currentStreak).toBe(2); // Dec 9 + Dec 10, today (Dec 11) is idle
    expect(stats.longestStreak).toBe(2);
    expect(stats.peakDay?.day).toBe("2026-12-09");
    expect(stats.cacheHitRate).toBeCloseTo(2500 / 3000, 5);
  });
});

describe("day selection and monthly summary", () => {
  it("picks requested day if valid, otherwise most recent active day, and steps/finds nearest active", () => {
    const heatmap = buildUsageHeatmap({
      today: TODAY,
      weeks: 2,
      daily: [
        { day: "2026-11-30", totalTokens: 500, costUsd: 0.5 },
        { day: "2026-12-09", totalTokens: 1_000, costUsd: 1 },
      ],
      metric: "tokens",
    });

    expect(resolveSelectedUsageDay(heatmap.cells, undefined)).toBe("2026-12-09");
    expect(resolveSelectedUsageDay(heatmap.cells, "2026-12-05")).toBe("2026-12-05");
    expect(resolveSelectedUsageDay(heatmap.cells, "2020-01-01")).toBe("2026-12-09");
    expect(stepUsageDay(heatmap.cells, "2026-12-09", -1)).toBe("2026-12-08");
    expect(stepUsageDay(heatmap.cells, TODAY, 1)).toBeNull();
    expect(findNearestActiveDay(heatmap.cells, "2026-12-08")).toBe("2026-12-09");

    const months = buildMonthlySummary(heatmap.cells);
    expect(months.map((m) => m.monthKey)).toEqual(["2026-11", "2026-12"]);
    expect(months[0]?.totalTokens).toBe(500);
    expect(months[1]?.activeDays).toBe(1);
  });
});

describe("threadsActiveOnDay", () => {
  it("returns threads with activity on the selected local day, newest first", () => {
    const project: Project = {
      id: ProjectId.make("p1"),
      environmentId: ENV_ID,
      title: "Orbit",
      workspaceRoot: "/tmp/orbit",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      scripts: [],
    };
    const makeThread = (id: string, title: string, at: Date): EnvironmentThreadShell =>
      ({
        environmentId: ENV_ID,
        id: ThreadId.make(id),
        projectId: project.id,
        title,
        providerInstanceId: ProviderInstanceId.make("claude-default"),
        modelSelection: null,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          sideChat: false,
          workflowStep: false,
        },
        forkedFrom: null,
        linkOrigin: null,
        delegatedFrom: null,
        handoff: null,
        workflowRun: null,
        activeProviderThreadId: null,
        latestRun: null,
        runtime: null,
        latestUserMessageAt: at.toISOString(),
        latestUserAuthoredMessageAt: at.toISOString(),
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        pendingBackgroundTasks: [],
        providerInstanceHistory: [],
        goal: null,
        itemCount: 2,
        visibleItemCount: 2,
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
        archivedAt: null,
        deletedAt: null,
        settledOverride: null,
        settledAt: null,
        unsettledAt: null,
        snoozedUntil: null,
        snoozedAt: null,
        pinnedAt: null,
        autoSettleDisabledAt: null,
        pinOrderKey: null,
        activeOrderKey: null,
      }) as unknown as EnvironmentThreadShell;

    const morning = new Date(2026, 11, 10, 9, 30, 0);
    const evening = new Date(2026, 11, 10, 18, 15, 0);
    const otherDay = new Date(2026, 11, 9, 14, 0, 0);

    const rows = threadsActiveOnDay({
      day: "2026-12-10",
      projects: [project],
      threads: [
        makeThread("t1", "Morning sync", morning),
        makeThread("t2", "Evening deploy", evening),
        makeThread("t3", "Yesterday task", otherDay),
      ],
    });

    expect(rows.map((r) => r.thread.title)).toEqual(["Evening deploy", "Morning sync"]);
  });
});
