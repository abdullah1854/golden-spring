import { UsageDay, type UsageSummaryInput } from "@t3tools/contracts";

export const HEATMAP_CELL_PX = 10;
/** One cell plus the 2px gap after it, for both columns and rows. */
export const HEATMAP_PITCH_PX = 12;
export const HEATMAP_MAX_WEEKS = 53;
/** Below this scroll-viewport height the thread list needs the room more than the grid does. */
export const HEATMAP_MIN_LIST_HEIGHT_PX = 440;
export const HEATMAP_REFRESH_MS = 30 * 60_000;
export const HEATMAP_REFRESH_CHECK_MS = 5 * 60_000;

// Fixed steps keep the usage query's window stable while the sidebar is dragged wider or narrower.
const FETCH_WEEK_STEPS = [26, HEATMAP_MAX_WEEKS] as const;
const MONTH_LABEL_MIN_COLUMNS = 3;
const MONTH_LABEL_MIN_SPAN = 2;
const DAY_MS = 86_400_000;

export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

/** A day's processed tokens and cost, as the Usage page's `DailyTotals` carry them. */
export interface HeatmapDayTotals {
  readonly day: string;
  readonly totalTokens: number;
  readonly costUsd: number;
}

export interface HeatmapCell extends HeatmapDayTotals {
  readonly level: HeatmapLevel;
}

export interface HeatmapMonthLabel {
  readonly column: number;
  /** Columns the label may use before the next label or the grid's end. */
  readonly span: number;
  /** The column's first day, which names the month. */
  readonly day: string;
}

export interface ActivityHeatmap {
  readonly weeks: number;
  /** Oldest first and column by column, so cell `i` sits in column `i / 7`, row `i % 7`. */
  readonly cells: readonly HeatmapCell[];
  readonly months: readonly HeatmapMonthLabel[];
  readonly totalTokens: number;
  readonly totalCostUsd: number;
}

function dayToUtcMs(day: string): number {
  const [year = 0, month = 1, dayOfMonth = 1] = day.split("-").map(Number);
  return Date.UTC(year, month - 1, dayOfMonth);
}

export function addDays(day: string, days: number): string {
  return new Date(dayToUtcMs(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 is Sunday, the first row, as on GitHub. */
function weekday(day: string): number {
  return new Date(dayToUtcMs(day)).getUTCDay();
}

export function fitHeatmapWeeks(widthPx: number): number {
  if (!(widthPx > 0)) return 0;
  const weeks = Math.floor((widthPx + HEATMAP_PITCH_PX - HEATMAP_CELL_PX) / HEATMAP_PITCH_PX);
  return Math.min(HEATMAP_MAX_WEEKS, weeks);
}

export function heatmapFetchWeeks(visibleWeeks: number): number {
  return FETCH_WEEK_STEPS.find((step) => visibleWeeks <= step) ?? HEATMAP_MAX_WEEKS;
}

/** `makeWindow(fetchWeeks * 7)` for a known day, so it covers every visible column. */
export function heatmapWindow(
  today: UsageDay,
  timeZone: string,
  fetchWeeks: number,
): UsageSummaryInput {
  // Keys in useUsage's window-key order: a refresh must name the query atom useUsage reads.
  return {
    sinceDay: UsageDay.make(addDays(today, -(fetchWeeks * 7 - 1))),
    untilDay: today,
    timeZone,
    resolution: "day",
  };
}

/** GitHub-style quartiles of the active days, linearly interpolated. */
export function heatmapThresholds(
  values: readonly number[],
): readonly [number, number, number] | null {
  const active = values.filter((value) => value > 0).toSorted((a, b) => a - b);
  if (active.length === 0) return null;
  const quantile = (q: number) => {
    const position = (active.length - 1) * q;
    const lower = active[Math.floor(position)]!;
    const upper = active[Math.ceil(position)]!;
    return lower + (upper - lower) * (position - Math.floor(position));
  };
  return [quantile(0.25), quantile(0.5), quantile(0.75)];
}

export function heatmapLevel(
  value: number,
  thresholds: readonly [number, number, number] | null,
): HeatmapLevel {
  if (!(value > 0) || thresholds === null) return 0;
  const [q1, q2, q3] = thresholds;
  if (value <= q1) return 1;
  if (value <= q2) return 2;
  if (value <= q3) return 3;
  return 4;
}

/**
 * A label where a column's first day starts a new month, as on GitHub. A partial first month
 * gives way to the next label, and labels without room are dropped rather than overlapped.
 */
export function heatmapMonthLabels(firstDay: string, weeks: number): readonly HeatmapMonthLabel[] {
  const starts: number[] = [];
  for (let column = 0; column < weeks; column++) {
    const start = addDays(firstDay, column * 7);
    if (column === 0 || start.slice(0, 7) !== addDays(start, -7).slice(0, 7)) starts.push(column);
  }
  if (starts.length > 1 && starts[1]! - starts[0]! < MONTH_LABEL_MIN_COLUMNS) starts.shift();
  const kept: number[] = [];
  for (const column of starts) {
    const previous = kept.at(-1);
    if (previous === undefined || column - previous >= MONTH_LABEL_MIN_COLUMNS) kept.push(column);
  }
  const last = kept.at(-1);
  if (last !== undefined && weeks - last < MONTH_LABEL_MIN_SPAN) kept.pop();
  return kept.map((column, index) => ({
    column,
    span: (kept[index + 1] ?? weeks) - column,
    day: addDays(firstDay, column * 7),
  }));
}

export function firstHeatmapDay(today: string, weeks: number): string {
  return addDays(today, -(weekday(today) + 7 * (weeks - 1)));
}

/** Inclusive calendar days, including dates with no reported usage. */
export function buildHeatmapCells(input: {
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly daily: readonly HeatmapDayTotals[];
}): readonly HeatmapCell[] {
  const byDay = new Map(input.daily.map((entry) => [entry.day, entry]));
  const days: HeatmapDayTotals[] = [];
  for (let day = input.sinceDay; day <= input.untilDay; day = addDays(day, 1)) {
    const totals = byDay.get(day);
    days.push({ day, totalTokens: totals?.totalTokens ?? 0, costUsd: totals?.costUsd ?? 0 });
  }
  const thresholds = heatmapThresholds(days.map((entry) => entry.totalTokens));
  return days.map((entry) => ({ ...entry, level: heatmapLevel(entry.totalTokens, thresholds) }));
}

/** Whole weeks ending with the one that holds `today`; later days of that week are left out. */
export function buildActivityHeatmap(input: {
  readonly today: string;
  readonly weeks: number;
  readonly daily: readonly HeatmapDayTotals[];
}): ActivityHeatmap {
  const { today, weeks } = input;
  if (weeks <= 0) return { weeks: 0, cells: [], months: [], totalTokens: 0, totalCostUsd: 0 };
  const firstDay = firstHeatmapDay(today, weeks);
  const cells = buildHeatmapCells({ sinceDay: firstDay, untilDay: today, daily: input.daily });
  let totalTokens = 0;
  let totalCostUsd = 0;
  for (const entry of cells) {
    totalTokens += entry.totalTokens;
    totalCostUsd += entry.costUsd;
  }
  return {
    weeks,
    cells,
    months: heatmapMonthLabels(firstDay, weeks),
    totalTokens,
    totalCostUsd,
  };
}

/** Up and down step a day, left and right a week; null for keys the grid does not handle. */
export function moveHeatmapIndex(index: number, key: string, count: number): number | null {
  if (count === 0) return null;
  const last = count - 1;
  switch (key) {
    case "ArrowUp":
      return Math.max(0, index - 1);
    case "ArrowDown":
      return Math.min(last, index + 1);
    case "ArrowLeft":
      return index >= 7 ? index - 7 : index;
    case "ArrowRight":
      return Math.min(last, index + 7);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/** Equal for equal day totals, so a re-merge that changed nothing keeps the grid as it is. */
export function heatmapDailyKey(daily: readonly HeatmapDayTotals[]): string {
  let key = "";
  for (const entry of daily) key += `${entry.day}:${entry.totalTokens}:${entry.costUsd};`;
  return key;
}

export function sameMembers<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify([locale, options]);
  let formatter = dateFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
    dateFormatters.set(key, formatter);
  }
  return formatter;
}

export function formatHeatmapDate(day: string, locale?: string): string {
  return dateFormatter(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(dayToUtcMs(day));
}

export function formatHeatmapMonth(day: string, locale?: string): string {
  return dateFormatter(locale, { month: "short" }).format(dayToUtcMs(day));
}
