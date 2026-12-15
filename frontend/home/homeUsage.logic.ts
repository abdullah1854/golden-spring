import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { UsageProviderKind } from "@t3tools/contracts";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { mergeAnsweredUsage, type EnvironmentUsageStatus } from "../../state/usage";
import type { Project } from "../../types";
import {
  addDays,
  buildActivityHeatmap,
  firstHeatmapDay,
  HEATMAP_MAX_WEEKS,
  heatmapLevel,
  heatmapThresholds,
  type ActivityHeatmap,
  type HeatmapCell,
  type HeatmapDayTotals,
} from "./activityHeatmap.logic";
import { listedHomeThreads } from "./homeLists";
import { threadSentAtMs } from "./homeRecap.logic";

export type HomeUsageMetric = "tokens" | "cost";

export const HOME_USAGE_RANGES = [
  { value: "1d", label: "1D", days: 1 },
  { value: "1w", label: "1W", days: 7 },
  { value: "1m", label: "1M", days: 30 },
  { value: "3m", label: "3M", weeks: 13 },
  { value: "6m", label: "6M", weeks: 26 },
  { value: "1y", label: "1Y", weeks: 52 },
] as const;

export type HomeUsageRange = (typeof HOME_USAGE_RANGES)[number]["value"];

/** The stepper can inspect any day in the existing query, including days without activity. */
export function firstUsageHistoryDay(today: string): string {
  return addDays(today, 1 - HEATMAP_MAX_WEEKS * 7);
}

/** Short windows are inclusive, independent of the weekday. Long windows follow the calendar grid. */
export function usagePeriod(range: HomeUsageRange, today: string, requestedDay?: string) {
  const option = HOME_USAGE_RANGES.find((item) => item.value === range)!;
  if ("weeks" in option) {
    return { sinceDay: firstHeatmapDay(today, option.weeks), untilDay: today, weeks: option.weeks };
  }
  const untilDay =
    range === "1d" &&
    requestedDay !== undefined &&
    requestedDay <= today &&
    requestedDay >= firstUsageHistoryDay(today) &&
    localBoundsForIsoDay(requestedDay) !== null
      ? requestedDay
      : today;
  return { sinceDay: addDays(untilDay, 1 - option.days), untilDay, weeks: null };
}

export function formatUsagePeriod(period: ReturnType<typeof usagePeriod>, locale?: string): string {
  const { sinceDay, untilDay, weeks } = period;
  if (weeks !== null) {
    return `${formatUsageMonthYear(sinceDay, locale)} – ${formatUsageMonthYear(untilDay, locale)}`;
  }
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).formatRange(Date.parse(sinceDay), Date.parse(untilDay));
}

export function isIsoUsageDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * Builds the activity heatmap for `weeks` ending at `today`, coloring cells by the chosen
 * metric's active-day quartiles (`totalTokens` or `costUsd`).
 */
export function buildUsageHeatmap(input: {
  readonly today: string;
  readonly weeks: number;
  readonly daily: readonly HeatmapDayTotals[];
  readonly metric: HomeUsageMetric;
}): ActivityHeatmap {
  const base = buildActivityHeatmap({
    today: input.today,
    weeks: input.weeks,
    daily: input.daily,
  });
  if (input.metric === "tokens") return base;
  const thresholds = heatmapThresholds(base.cells.map((cell) => cell.costUsd));
  return {
    ...base,
    cells: base.cells.map((cell) => ({
      ...cell,
      level: heatmapLevel(cell.costUsd, thresholds),
    })),
  };
}

/**
 * Merges usage buckets restricted to `[sinceDay, untilDay]` and an optional single provider,
 * keeping upstream's source deduplication and contract checks intact.
 */
export function mergeUsageSlice(
  environments: readonly EnvironmentUsageStatus[],
  filter: {
    readonly sinceDay: string;
    readonly untilDay: string;
    readonly provider: UsageProviderKind | null;
  },
): MergedUsage {
  return mergeAnsweredUsage(
    environments,
    (bucket) =>
      bucket.day >= filter.sinceDay &&
      bucket.day <= filter.untilDay &&
      (filter.provider === null || bucket.provider === filter.provider),
  );
}

export function mergeUsageForDay(
  environments: readonly EnvironmentUsageStatus[],
  day: string,
  provider: UsageProviderKind | null,
): MergedUsage {
  return mergeUsageSlice(environments, { sinceDay: day, untilDay: day, provider });
}

export interface UsageSummaryStats {
  readonly totalDays: number;
  readonly activeDays: number;
  readonly activeRate: number;
  readonly totalTokens: number;
  readonly costUsd: number;
  readonly avgTokensPerActiveDay: number;
  readonly avgCostPerActiveDay: number;
  readonly currentStreak: number;
  readonly longestStreak: number;
  readonly peakDay: HeatmapCell | null;
  readonly cacheHitRate: number | null;
  readonly cacheSavingsUsd: number;
  readonly records: number;
}

function isCellActive(cell: HeatmapCell): boolean {
  return cell.totalTokens > 0 || cell.costUsd > 0;
}

export function usageCacheHitRate(merged: {
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
}): number | null {
  const totalInput =
    merged.uncachedInputTokens + merged.cachedInputTokens + merged.cacheCreationTokens;
  return totalInput === 0 ? null : merged.cachedInputTokens / totalInput;
}

/**
 * Executive KPI summary for the visible heatmap window. Current streak tolerates an idle
 * "today" by continuing from yesterday, matching GitHub's contribution streak convention.
 */
export function computeUsageSummaryStats(
  cells: readonly HeatmapCell[],
  merged: MergedUsage,
  metric: HomeUsageMetric,
): UsageSummaryStats {
  const totalDays = cells.length;
  let activeDays = 0;
  let longestStreak = 0;
  let runningStreak = 0;
  let peakDay: HeatmapCell | null = null;

  for (const cell of cells) {
    if (isCellActive(cell)) {
      activeDays += 1;
      runningStreak += 1;
      if (runningStreak > longestStreak) longestStreak = runningStreak;
      const cellValue = metric === "cost" ? cell.costUsd : cell.totalTokens;
      const peakValue =
        peakDay === null ? -1 : metric === "cost" ? peakDay.costUsd : peakDay.totalTokens;
      if (
        peakDay === null ||
        cellValue > peakValue ||
        (cellValue === peakValue && cell.day > peakDay.day)
      ) {
        peakDay = cell;
      }
    } else {
      runningStreak = 0;
    }
  }

  let currentStreak = 0;
  if (cells.length > 0) {
    const lastIndex = cells.length - 1;
    let cursor = isCellActive(cells[lastIndex]!) ? lastIndex : lastIndex - 1;
    while (cursor >= 0 && isCellActive(cells[cursor]!)) {
      currentStreak += 1;
      cursor -= 1;
    }
  }

  return {
    totalDays,
    activeDays,
    activeRate: totalDays === 0 ? 0 : activeDays / totalDays,
    totalTokens: merged.totalTokens,
    costUsd: merged.costUsd,
    avgTokensPerActiveDay: activeDays === 0 ? 0 : merged.totalTokens / activeDays,
    avgCostPerActiveDay: activeDays === 0 ? 0 : merged.costUsd / activeDays,
    currentStreak,
    longestStreak,
    peakDay,
    cacheHitRate: usageCacheHitRate(merged),
    cacheSavingsUsd: merged.costQuality.cacheSavingsUsd,
    records: merged.records,
  };
}

export interface MonthlyUsageSummary {
  readonly monthKey: string;
  /** First day of this month present in the heatmap range, for Intl month formatting. */
  readonly firstDay: string;
  readonly totalTokens: number;
  readonly costUsd: number;
  readonly activeDays: number;
  readonly totalDays: number;
}

export function buildMonthlySummary(cells: readonly HeatmapCell[]): readonly MonthlyUsageSummary[] {
  const byMonth = new Map<
    string,
    {
      firstDay: string;
      totalTokens: number;
      costUsd: number;
      activeDays: number;
      totalDays: number;
    }
  >();
  for (const cell of cells) {
    const monthKey = cell.day.slice(0, 7);
    const entry = byMonth.get(monthKey) ?? {
      firstDay: cell.day,
      totalTokens: 0,
      costUsd: 0,
      activeDays: 0,
      totalDays: 0,
    };
    entry.totalTokens += cell.totalTokens;
    entry.costUsd += cell.costUsd;
    entry.totalDays += 1;
    if (isCellActive(cell)) entry.activeDays += 1;
    byMonth.set(monthKey, entry);
  }
  return [...byMonth.entries()].map(([monthKey, entry]) => ({ monthKey, ...entry }));
}

export function resolveSelectedUsageDay(
  cells: readonly HeatmapCell[],
  requestedDay: string | undefined,
): string | null {
  if (cells.length === 0) return null;
  if (requestedDay !== undefined && cells.some((cell) => cell.day === requestedDay)) {
    return requestedDay;
  }
  for (let index = cells.length - 1; index >= 0; index -= 1) {
    const cell = cells[index]!;
    if (isCellActive(cell)) return cell.day;
  }
  return cells.at(-1)?.day ?? null;
}

export function stepUsageDay(
  cells: readonly HeatmapCell[],
  currentDay: string | null,
  delta: -1 | 1,
): string | null {
  if (currentDay === null) return null;
  const index = cells.findIndex((cell) => cell.day === currentDay);
  if (index === -1) return null;
  return cells[index + delta]?.day ?? null;
}

export function findNearestActiveDay(
  cells: readonly HeatmapCell[],
  currentDay: string,
): string | null {
  const index = cells.findIndex((cell) => cell.day === currentDay);
  if (index === -1) return null;
  for (let offset = 1; offset < cells.length; offset += 1) {
    const earlier = cells[index - offset];
    if (earlier !== undefined && isCellActive(earlier)) return earlier.day;
    const later = cells[index + offset];
    if (later !== undefined && isCellActive(later)) return later.day;
  }
  return null;
}

export interface DayActiveThread {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly project: Project;
  readonly activityAt: string;
}

/** Local calendar day bounds `[startMs, endMs)` for a `YYYY-MM-DD` day string. */
export function localBoundsForIsoDay(
  day: string,
): { readonly startMs: number; readonly endMs: number } | null {
  if (!isIsoUsageDay(day)) return null;
  const [year = 0, month = 1, dayOfMonth = 1] = day.split("-").map(Number);
  const start = new Date(year, month - 1, dayOfMonth, 0, 0, 0, 0);
  if (
    Number.isNaN(start.getTime()) ||
    start.getFullYear() !== year ||
    start.getMonth() !== month - 1 ||
    start.getDate() !== dayOfMonth
  ) {
    return null;
  }
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

/**
 * Threads whose creation, latest user send, or latest run activity fell on `day` (local time),
 * ordered newest activity on that day first.
 */
export function threadsActiveOnDay(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projects: readonly Project[];
  readonly day: string;
}): readonly DayActiveThread[] {
  const bounds = localBoundsForIsoDay(input.day);
  if (bounds === null) return [];
  const projectMap = new Map(
    input.projects
      .filter((project) => project.archivedAt == null)
      .map((project) => [
        scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
        project,
      ]),
  );
  const matches: Array<{ row: DayActiveThread; atMs: number }> = [];
  for (const thread of listedHomeThreads(input.threads)) {
    const project = projectMap.get(
      scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
    );
    if (project === undefined) continue;
    const candidates = [
      toSortableTimestamp(thread.createdAt),
      threadSentAtMs(thread),
      toSortableTimestamp(thread.latestRun?.requestedAt ?? undefined),
      toSortableTimestamp(thread.latestRun?.completedAt ?? undefined),
    ].filter((ms): ms is number => ms !== null && ms >= bounds.startMs && ms < bounds.endMs);
    if (candidates.length === 0) continue;
    const atMs = Math.max(...candidates);
    matches.push({
      atMs,
      row: {
        key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        thread,
        project,
        activityAt: new Date(atMs).toISOString(),
      },
    });
  }
  matches.sort(
    (left, right) => right.atMs - left.atMs || left.row.key.localeCompare(right.row.key),
  );
  return matches.map((entry) => entry.row);
}

const monthYearFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatUsageMonthYear(day: string, locale?: string): string {
  const [year = 0, month = 1, dayOfMonth = 1] = day.split("-").map(Number);
  const key = locale ?? "";
  let formatter = monthYearFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    monthYearFormatters.set(key, formatter);
  }
  return formatter.format(Date.UTC(year, month - 1, dayOfMonth));
}
