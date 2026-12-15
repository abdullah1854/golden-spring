import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { UsageProviderKind } from "@t3tools/contracts";
import {
  formatCount,
  formatDayShort,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { isModelCostUnknown, type MergedUsage, type ModelTotals } from "@t3tools/shared/usageMerge";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useLocale } from "gt-react";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FlameIcon,
  LayersIcon,
  TrendingUpIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { Project } from "../../types";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Skeleton } from "../ui/skeleton";
import { Tooltip, TooltipPopup } from "../ui/tooltip";
import { UsageShareBar } from "../usage/UsageShareBar";
import { cacheHitRate, sortModelsByTokens, tokenTypeSegments } from "../usage/usageBreakdown";
import { readUsagePagePreferences } from "../usage/usagePagePreferences";
import {
  PROVIDER_PRESENTATION,
  providersWithUsage,
  rankProvidersByMetric,
} from "../usage/usageProviders";
import {
  buildHeatmapCells,
  formatHeatmapDate,
  formatHeatmapMonth,
  HEATMAP_MAX_WEEKS,
  heatmapWindow,
  moveHeatmapIndex,
  type ActivityHeatmap,
  type HeatmapCell,
} from "./activityHeatmap.logic";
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
  usageCacheHitRate,
  usagePeriod,
  type DayActiveThread,
  type HomeUsageMetric,
  type HomeUsageRange,
  type MonthlyUsageSummary,
} from "./homeUsage.logic";

const HEATMAP_PAGE_CELL_PX = 16;
const HEATMAP_PAGE_PITCH_PX = 20;

const LEVEL_CLASSES = [
  "bg-foreground/10 hover:bg-foreground/20",
  "bg-success/30 hover:bg-success/45",
  "bg-success/55 hover:bg-success/70",
  "bg-success/80 hover:bg-success/90",
  "bg-success hover:brightness-110",
] as const;

const LEGEND_CLASSES = [
  "bg-foreground/10",
  "bg-success/30",
  "bg-success/55",
  "bg-success/80",
  "bg-success",
] as const;

const CARD_CLASS = "rounded-xl border border-border bg-card/90 p-5";
const MODEL_PREVIEW_LIMIT = 8;
const THREAD_PREVIEW_LIMIT = 6;

function providerColor(provider: UsageProviderKind): string {
  if (provider === "codex") return "var(--foreground)";
  return PROVIDER_PRESENTATION[provider].color;
}

function executiveTokenSegments(merged: MergedUsage) {
  const base = tokenTypeSegments(merged);
  const colors = ["#60a5fa", "#34d399", "#a78bfa", "#f59e0b"] as const;
  return base.map((segment, index) => ({
    ...segment,
    color: colors[index] ?? segment.color,
  }));
}

function useHistoryWindow() {
  const nowMinute = useNowMinute();
  const { untilDay, timeZone } = makeWindow(1, new Date(`${nowMinute}:00Z`));
  // useUsage compares inputs by identity. Keep the same query through range changes and
  // minute ticks, but advance Today when the local date changes, including after sleep.
  const [previous, setPrevious] = useState(() =>
    heatmapWindow(untilDay, timeZone, HEATMAP_MAX_WEEKS),
  );
  if (previous.untilDay === untilDay && previous.timeZone === timeZone) return previous;
  const next = heatmapWindow(untilDay, timeZone, HEATMAP_MAX_WEEKS);
  setPrevious(next);
  return next;
}

function readHiddenProviders(): ReadonlySet<UsageProviderKind> {
  return new Set(readUsagePagePreferences().hiddenProviders ?? []);
}

function formatMetricValue(
  tokens: number,
  costUsd: number,
  metric: HomeUsageMetric,
  locale: string | undefined,
): string {
  return metric === "cost" ? formatUsd(costUsd, locale) : formatTokens(tokens, locale);
}

function sortModelsForMetric(
  models: readonly ModelTotals[],
  metric: HomeUsageMetric,
): readonly ModelTotals[] {
  if (metric === "tokens") return sortModelsByTokens(models);
  return models.toSorted(
    (left, right) => right.costUsd - left.costUsd || right.totalTokens - left.totalTokens,
  );
}

interface HoverDay {
  readonly day: string;
  readonly anchor: HTMLElement;
  readonly open: boolean;
  readonly keyboard: boolean;
}

export function HomeUsagePage({
  selectedDay: requestedDay,
  onSelectDay,
  threads,
  projects,
}: {
  readonly selectedDay: string | undefined;
  readonly onSelectDay: (day: string | undefined) => void;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projects: readonly Project[];
}) {
  const historyWindow = useHistoryWindow();
  const [hiddenProviders] = useState(readHiddenProviders);
  const [range, setRange] = useState<HomeUsageRange>("1y");
  const [metric, setMetric] = useState<HomeUsageMetric>("tokens");
  const [selectedProvider, setSelectedProvider] = useState<UsageProviderKind | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const { environments, isPending, shown, refresh } = useUsage(
    historyWindow,
    null,
    hiddenProviders,
  );
  const activeEnvironments = shown?.environments ?? environments;

  const handleRefresh = () => {
    setRefreshing(true);
    void refresh(historyWindow).finally(() => {
      setRefreshing(false);
    });
  };

  return (
    <HomeUsageContent
      today={historyWindow.untilDay}
      environments={activeEnvironments}
      isPending={isPending}
      refreshing={refreshing}
      onRefresh={handleRefresh}
      range={range}
      onRangeChange={setRange}
      metric={metric}
      onMetricChange={setMetric}
      selectedProvider={selectedProvider}
      onProviderChange={setSelectedProvider}
      requestedDay={requestedDay}
      onSelectDay={onSelectDay}
      threads={threads}
      projects={projects}
    />
  );
}

export function HomeUsageContent({
  today,
  environments,
  isPending,
  refreshing,
  onRefresh,
  range,
  onRangeChange,
  metric,
  onMetricChange,
  selectedProvider,
  onProviderChange,
  requestedDay,
  onSelectDay,
  threads,
  projects,
}: {
  readonly today: string;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly isPending: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly range: HomeUsageRange;
  readonly onRangeChange: (range: HomeUsageRange) => void;
  readonly metric: HomeUsageMetric;
  readonly onMetricChange: (metric: HomeUsageMetric) => void;
  readonly selectedProvider: UsageProviderKind | null;
  readonly onProviderChange: (provider: UsageProviderKind | null) => void;
  readonly requestedDay: string | undefined;
  readonly onSelectDay: (day: string | undefined) => void;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projects: readonly Project[];
}) {
  const gt = useGT();
  const locale = useLocale();
  const [showAllPeriodModels, setShowAllPeriodModels] = useState(false);

  const period = usagePeriod(range, today, requestedDay);
  const singleDay = range === "1d";
  // In 1D the navigation and provider pills span the loaded history. The only card
  // rendered is dayDetail, which is always merged from just the selected calendar day.
  const { sinceDay, untilDay } = singleDay
    ? { sinceDay: firstUsageHistoryDay(today), untilDay: today }
    : period;
  const weeks = period.weeks;

  // Keep a selected provider visible even when the new range has no activity for it.
  const allProvidersMerged = mergeUsageSlice(environments, { sinceDay, untilDay, provider: null });
  const providers = providersWithUsage(allProvidersMerged.providers);
  const availableProviders = rankProvidersByMetric(
    selectedProvider !== null && !providers.includes(selectedProvider)
      ? [...providers, selectedProvider]
      : providers,
    allProvidersMerged.providers,
    metric,
  );

  const periodMerged =
    selectedProvider === null
      ? allProvidersMerged
      : mergeUsageSlice(environments, { sinceDay, untilDay, provider: selectedProvider });

  const heatmap =
    weeks === null ? null : buildUsageHeatmap({ today, weeks, daily: periodMerged.daily, metric });
  const cells =
    heatmap?.cells ?? buildHeatmapCells({ sinceDay, untilDay, daily: periodMerged.daily });
  const stats = computeUsageSummaryStats(cells, periodMerged, metric);
  const monthly = heatmap === null ? [] : buildMonthlySummary(cells);
  const resolvedDay = singleDay ? period.untilDay : resolveSelectedUsageDay(cells, requestedDay);
  const dayMerged =
    resolvedDay === null ? null : mergeUsageForDay(environments, resolvedDay, selectedProvider);
  const dayThreads =
    resolvedDay === null ? [] : threadsActiveOnDay({ threads, projects, day: resolvedDay });

  const answeredEnvironments = environments.filter((env) => env.summary !== null);
  const hasAnyUsage = allProvidersMerged.totalTokens > 0 || allProvidersMerged.costUsd > 0;
  const dateSpanLabel = formatUsagePeriod(period, locale);
  const dayDetail =
    resolvedDay !== null && dayMerged !== null ? (
      <DayDetailCard
        day={resolvedDay}
        today={today}
        peakDay={singleDay ? null : (stats.peakDay?.day ?? null)}
        cells={cells}
        merged={dayMerged}
        metric={metric}
        threads={dayThreads}
        onSelectDay={(day) => onSelectDay(singleDay && day === today ? undefined : day)}
      />
    ) : null;

  return (
    <div data-home-usage className="mx-auto max-w-7xl px-5 pt-7 pb-12 @md:px-8 @4xl:px-12">
      {/* Header & Controls */}
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl leading-none font-semibold tracking-tight @md:text-4xl">
            <T>AI Usage</T>
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {dateSpanLabel}
            {answeredEnvironments.length > 0 ? (
              <>
                {" · "}
                {answeredEnvironments.length === 1
                  ? answeredEnvironments[0]!.label
                  : gt`${{ count: answeredEnvironments.length }} environments`}
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Time Range Switcher */}
          <div
            role="group"
            aria-label={gt`Time range`}
            className="inline-flex items-center rounded-lg border border-border/70 bg-card/70 p-0.5"
          >
            {HOME_USAGE_RANGES.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={range === option.value}
                onClick={() => {
                  if (option.value === "1d" && requestedDay !== undefined) onSelectDay(undefined);
                  onRangeChange(option.value);
                }}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  range === option.value
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          {/* Metric Switcher */}
          <div
            role="group"
            aria-label={gt`Display metric`}
            className="inline-flex items-center rounded-lg border border-border/70 bg-card/70 p-0.5"
          >
            {(
              [
                { value: "tokens", label: gt`Tokens` },
                { value: "cost", label: gt`Est. Cost` },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={metric === option.value}
                onClick={() => onMetricChange(option.value)}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  metric === option.value
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={refreshing}
              onClick={onRefresh}
              aria-label={gt`Refresh usage`}
            >
              <RefreshIcon refreshing={refreshing} />
              <T>Refresh</T>
            </Button>

            <Link
              to="/usage"
              className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <T>Limits &amp; pricing</T>
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </header>

      {/* Provider Filter Pills */}
      {availableProviders.length > 1 || selectedProvider !== null ? (
        <div
          role="group"
          aria-label={gt`Filter by provider`}
          className="mb-5 flex flex-wrap items-center gap-1.5"
        >
          <Button
            size="sm-pill"
            variant={selectedProvider === null ? "default" : "outline"}
            aria-pressed={selectedProvider === null}
            onClick={() => onProviderChange(null)}
          >
            <T>All providers</T>
          </Button>
          {availableProviders.map((provider) => {
            const meta = PROVIDER_PRESENTATION[provider];
            const active = selectedProvider === provider;
            return (
              <Button
                key={provider}
                size="sm-pill"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => onProviderChange(active ? null : provider)}
              >
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: providerColor(provider) }}
                />
                {meta.label}
              </Button>
            );
          })}
        </div>
      ) : null}

      {isPending ? (
        <UsageSkeleton />
      ) : singleDay ? (
        dayDetail
      ) : !hasAnyUsage ? (
        <div className={cn(CARD_CLASS, "flex flex-col items-start gap-3 py-10")}>
          <p className="text-base font-medium">
            <T>No AI usage recorded in this window yet.</T>
          </p>
          <p className="max-w-xl text-sm text-muted-foreground">
            <T>
              Make sure usage reading is enabled for your providers or refresh to scan recent
              transcripts.
            </T>
          </p>
          <div className="flex items-center gap-2 pt-1">
            <Button size="sm" onClick={onRefresh}>
              <T>Scan now</T>
            </Button>
            <Link
              to="/usage"
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-3 text-xs font-medium hover:bg-accent"
            >
              <T>Open Usage settings</T>
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {/* Executive KPI Strip */}
          <section
            aria-label={gt`Usage summary`}
            className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @5xl:grid-cols-4"
          >
            <KpiCard
              icon={<ActivityIcon className="size-4 text-success" aria-hidden />}
              label={gt`Total Tokens`}
              value={formatTokens(stats.totalTokens, locale)}
              subline={
                stats.activeDays > 0
                  ? gt`${{ avg: formatTokens(stats.avgTokensPerActiveDay, locale) }} / active day · ${{ requests: formatCount(stats.records, locale) }} requests`
                  : gt`No active days`
              }
            />
            <KpiCard
              icon={<LayersIcon className="size-4 text-primary" aria-hidden />}
              label={gt`Est. API Value`}
              value={formatUsd(stats.costUsd, locale)}
              subline={
                stats.cacheSavingsUsd > 0 && stats.cacheHitRate !== null
                  ? gt`Saved ${{ saved: formatUsd(stats.cacheSavingsUsd, locale) }} via cache (${{ hit: formatPercent(stats.cacheHitRate, 0, locale) }} hit)`
                  : stats.cacheHitRate !== null
                    ? gt`${{ hit: formatPercent(stats.cacheHitRate, 0, locale) }} prompt cache hit`
                    : gt`${{ avg: formatUsd(stats.avgCostPerActiveDay, locale) }} / active day`
              }
            />
            <KpiCard
              icon={<FlameIcon className="size-4 text-warning" aria-hidden />}
              label={gt`Active Days`}
              value={
                <>
                  {formatCount(stats.activeDays, locale)}
                  <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                    / {formatCount(stats.totalDays, locale)} (
                    {formatPercent(stats.activeRate, 0, locale)})
                  </span>
                </>
              }
              subline={gt`Current streak: ${{ current: stats.currentStreak }}d · Best: ${{ best: stats.longestStreak }}d`}
            />
            {stats.peakDay !== null ? (
              <button
                type="button"
                onClick={() => onSelectDay(stats.peakDay!.day)}
                className={cn(
                  CARD_CLASS,
                  "group flex cursor-pointer flex-col justify-between gap-2 text-left transition-colors hover:border-foreground/30 hover:bg-card/85 focus-visible:outline-2 focus-visible:outline-ring",
                )}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <TrendingUpIcon className="size-4 text-success" aria-hidden />
                    <T>Peak Day</T>
                  </span>
                  <span className="text-2xs text-muted-foreground/80 transition-colors group-hover:text-foreground">
                    <T>Inspect →</T>
                  </span>
                </div>
                <div className="text-2xl font-semibold tracking-tight tabular-nums">
                  {formatMetricValue(
                    stats.peakDay.totalTokens,
                    stats.peakDay.costUsd,
                    metric,
                    locale,
                  )}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {formatHeatmapDate(stats.peakDay.day, locale)}
                  {" · "}
                  {metric === "cost"
                    ? `${formatTokens(stats.peakDay.totalTokens, locale)} tokens`
                    : formatUsd(stats.peakDay.costUsd, locale)}
                </p>
              </button>
            ) : (
              <KpiCard
                icon={<TrendingUpIcon className="size-4 text-success" aria-hidden />}
                label={gt`Peak Day`}
                value="-"
                subline={gt`No activity yet`}
              />
            )}
          </section>

          {heatmap !== null ? (
            <UsageHeatmapCard
              heatmap={heatmap}
              metric={metric}
              selectedDay={resolvedDay}
              onSelectDay={onSelectDay}
            />
          ) : (
            <DailyUsageChart
              cells={cells}
              metric={metric}
              selectedDay={resolvedDay}
              onSelectDay={onSelectDay}
            />
          )}
          {dayDetail}

          {/* Monthly Trend */}
          {monthly.length > 1 ? <MonthlyTrendCard months={monthly} metric={metric} /> : null}

          {/* Period Breakdown: Providers + Top Models */}
          <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-2">
            <PeriodProvidersCard merged={periodMerged} metric={metric} />
            <PeriodModelsCard
              merged={periodMerged}
              metric={metric}
              expanded={showAllPeriodModels}
              onToggleExpanded={() => setShowAllPeriodModels((prev) => !prev)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value,
  subline,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly value: React.ReactNode;
  readonly subline: string;
}) {
  return (
    <div className={cn(CARD_CLASS, "flex flex-col justify-between gap-2")}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      <p className="truncate text-xs text-muted-foreground tabular-nums">{subline}</p>
    </div>
  );
}

function DailyUsageChart({
  cells,
  metric,
  selectedDay,
  onSelectDay,
}: {
  readonly cells: readonly HeatmapCell[];
  readonly metric: HomeUsageMetric;
  readonly selectedDay: string | null;
  readonly onSelectDay: (day: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const week = cells.length === 7;
  const values = cells.map((cell) => (metric === "cost" ? cell.costUsd : cell.totalTokens));
  const maximum = Math.max(...values, 0);
  const current =
    cells.find((cell) => cell.day === hoveredDay) ?? cells.find((cell) => cell.day === selectedDay);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });

  return (
    <section data-usage-heatmap className={CARD_CLASS}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight">
          <T>Activity</T>
        </h2>
        {current !== undefined ? (
          <div className="text-xs text-muted-foreground tabular-nums">
            {formatHeatmapDate(current.day, locale)}
            {" · "}
            <span className="font-medium text-foreground">
              {metric === "cost"
                ? formatUsd(current.costUsd, locale)
                : gt`${{ tokens: formatTokens(current.totalTokens, locale) }} tokens`}
            </span>
          </div>
        ) : null}
      </div>
      <div
        role="radiogroup"
        aria-label={gt`Daily AI usage`}
        className="grid grid-flow-col auto-cols-fr"
        onPointerLeave={() => setHoveredDay(null)}
      >
        {cells.map((cell, index) => {
          const selected = cell.day === selectedDay;
          const date = formatHeatmapDate(cell.day, locale);
          const label = gt`${{ date }}: ${{ tokens: formatTokens(cell.totalTokens, locale) }} tokens, ${{ cost: formatUsd(cell.costUsd, locale) }}`;
          const value = values[index]!;
          const dayNumber = Number(cell.day.slice(-2));
          const tick =
            index === 0 ||
            index === cells.length - 1 ||
            (index % 7 === 0 && index < cells.length - 3);
          return (
            <button
              key={cell.day}
              type="button"
              data-heatmap-day={cell.day}
              role="radio"
              aria-checked={selected}
              aria-label={label}
              tabIndex={selected ? 0 : -1}
              className={cn(
                "group flex min-w-0 cursor-pointer flex-col items-center rounded-md py-2 text-2xs text-muted-foreground tabular-nums hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring",
                selected && "bg-primary/10 font-semibold text-foreground",
              )}
              onPointerEnter={() => setHoveredDay(cell.day)}
              onClick={() => onSelectDay(cell.day)}
              onKeyDown={(event) => {
                // This chart runs horizontally, one day per column.
                const key =
                  event.key === "ArrowLeft"
                    ? "ArrowUp"
                    : event.key === "ArrowRight"
                      ? "ArrowDown"
                      : event.key;
                const target = moveHeatmapIndex(index, key, cells.length);
                if (target === null) return;
                event.preventDefault();
                setHoveredDay(null);
                const next = cells[target]!;
                event.currentTarget.parentElement
                  ?.querySelector<HTMLButtonElement>(`[data-heatmap-day="${next.day}"]`)
                  ?.focus();
                onSelectDay(next.day);
              }}
            >
              {week ? (
                <span className="mb-1 hidden text-xs font-medium @2xl:block">
                  {formatMetricValue(cell.totalTokens, cell.costUsd, metric, locale)}
                </span>
              ) : null}
              <span
                aria-hidden
                className="flex h-24 w-full items-end justify-center border-b border-border"
              >
                <span
                  className={cn(
                    "w-3/5 rounded-t-sm group-hover:brightness-110",
                    week ? "max-w-12" : "max-w-5",
                    selected ? "bg-primary" : value > 0 ? "bg-success" : "bg-foreground/20",
                  )}
                  style={{
                    height: maximum > 0 ? `${(value / maximum) * 100}%` : "0%",
                    minHeight: value > 0 ? 2 : 0,
                  }}
                />
              </span>
              {week ? (
                <span className="mt-2 flex flex-col items-center gap-x-1 @2xl:flex-row">
                  <span>{weekday.format(Date.parse(cell.day))}</span>
                  <span className="hidden @2xl:inline">{formatDayShort(cell.day, locale)}</span>
                  <span className="@2xl:hidden">{dayNumber}</span>
                </span>
              ) : (
                <span className={cn("mt-2", !tick && !selected && "invisible @4xl:visible")}>
                  {dayNumber}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function UsageHeatmapCard({
  heatmap,
  metric,
  selectedDay,
  onSelectDay,
}: {
  readonly heatmap: ActivityHeatmap;
  readonly metric: HomeUsageMetric;
  readonly selectedDay: string | null;
  readonly onSelectDay: (day: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const optionIdPrefix = useId();
  const [hover, setHover] = useState<HoverDay | null>(null);

  const { cells } = heatmap;
  const hoverIndex = hover === null ? -1 : cells.findIndex((cell) => cell.day === hover.day);
  const hoverCell = hoverIndex === -1 ? undefined : cells[hoverIndex];
  const selectedIndex =
    selectedDay === null ? -1 : cells.findIndex((cell) => cell.day === selectedDay);

  const headlineTotal =
    metric === "cost"
      ? formatUsd(heatmap.totalCostUsd, locale)
      : gt`${{ tokens: formatTokens(heatmap.totalTokens, locale) }} ${plural(
          { n: Math.round(heatmap.totalTokens) },
          { one: "token", other: "tokens" },
        )}`;

  const cellLabel = (cell: HeatmapCell) => {
    const date = formatHeatmapDate(cell.day, locale);
    return cell.totalTokens > 0 || cell.costUsd > 0
      ? gt`${{ date }}: ${{ tokens: formatTokens(cell.totalTokens, locale) }} tokens, ${{ cost: formatUsd(cell.costUsd, locale) }}`
      : gt`${{ date }}: no usage`;
  };

  const showHoverDay = (grid: HTMLElement, day: string, keyboard: boolean) => {
    const anchor = grid.querySelector<HTMLElement>(`[data-heatmap-day="${day}"]`);
    if (anchor !== null) setHover({ day, anchor, open: true, keyboard });
  };
  const closeTooltip = () => {
    setHover((current) => (current === null ? null : { ...current, open: false, keyboard: false }));
  };

  return (
    <section data-usage-heatmap className={CARD_CLASS}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="text-lg font-semibold tracking-tight">
            <T>Activity</T>
          </h2>
          <span className="text-sm font-medium text-muted-foreground tabular-nums">
            {headlineTotal}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="hidden @md:inline">
            <T>Click any day to inspect usage</T>
          </span>
          <div className="flex items-center gap-1" aria-hidden>
            <span>
              <T>Less</T>
            </span>
            {LEGEND_CLASSES.map((cls) => (
              <span key={cls} className={cn("size-[11px] rounded-xs", cls)} />
            ))}
            <span>
              <T>More</T>
            </span>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="inline-flex items-start gap-2">
          {/* Weekday labels aligned to rows 1 (Mon), 3 (Wed), 5 (Fri) */}
          <div
            aria-hidden
            className="relative mt-5 w-7 shrink-0 text-2xs leading-none text-muted-foreground"
            style={{ height: 7 * HEATMAP_PAGE_PITCH_PX }}
          >
            <span className="absolute right-0" style={{ top: 1 * HEATMAP_PAGE_PITCH_PX + 2 }}>
              <T>Mon</T>
            </span>
            <span className="absolute right-0" style={{ top: 3 * HEATMAP_PAGE_PITCH_PX + 2 }}>
              <T>Wed</T>
            </span>
            <span className="absolute right-0" style={{ top: 5 * HEATMAP_PAGE_PITCH_PX + 2 }}>
              <T>Fri</T>
            </span>
          </div>

          <div>
            {/* Month labels */}
            <div
              aria-hidden
              className="relative mb-1.5 h-3.5"
              style={{ width: heatmap.weeks * HEATMAP_PAGE_PITCH_PX }}
            >
              {heatmap.months.map((month) => (
                <span
                  key={month.day}
                  className="absolute top-0 truncate text-2xs leading-none text-muted-foreground"
                  style={{
                    left: month.column * HEATMAP_PAGE_PITCH_PX,
                    maxWidth: month.span * HEATMAP_PAGE_PITCH_PX - 2,
                  }}
                >
                  {formatHeatmapMonth(month.day, locale)}
                </span>
              ))}
            </div>

            {/* Grid of days */}
            <div className="relative w-max">
              <div
                role="listbox"
                tabIndex={0}
                aria-label={gt`Daily AI usage heatmap for the last ${plural(
                  { count: heatmap.weeks },
                  {
                    one: part`${{ count: heatmap.weeks }} week`,
                    other: part`${{ count: heatmap.weeks }} weeks`,
                  },
                )}. Click or press Enter on a day to inspect its breakdown.`}
                aria-activedescendant={
                  hover?.keyboard && hoverCell !== undefined
                    ? `${optionIdPrefix}${hoverCell.day}`
                    : selectedDay !== null
                      ? `${optionIdPrefix}${selectedDay}`
                      : undefined
                }
                className="grid cursor-pointer auto-cols-[20px] grid-flow-col grid-rows-[repeat(7,20px)] focus-visible:outline-none"
                onClick={(event) => {
                  const target =
                    event.target instanceof Element
                      ? event.target.closest<HTMLElement>("[data-heatmap-day]")
                      : null;
                  const day = target?.dataset.heatmapDay;
                  if (day !== undefined) onSelectDay(day);
                }}
                onPointerMove={(event) => {
                  const target =
                    event.target instanceof Element
                      ? event.target.closest<HTMLElement>("[data-heatmap-day]")
                      : null;
                  const day = target?.dataset.heatmapDay;
                  if (target === null || day === undefined) return;
                  if (hover?.open && hover.day === day) return;
                  setHover({ day, anchor: target, open: true, keyboard: false });
                }}
                onPointerLeave={() => {
                  if (hover !== null && !hover.keyboard) closeTooltip();
                }}
                onFocus={(event) => {
                  const day = hover?.day ?? selectedDay ?? cells.at(-1)?.day;
                  if (day !== undefined && event.currentTarget.matches(":focus-visible")) {
                    showHoverDay(event.currentTarget, day, true);
                  }
                }}
                onBlur={closeTooltip}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    const targetDay = hover?.day ?? selectedDay;
                    if (targetDay !== null && targetDay !== undefined) {
                      event.preventDefault();
                      onSelectDay(targetDay);
                    }
                    return;
                  }
                  if (event.key === "Escape") {
                    if (hover?.open) {
                      event.preventDefault();
                      closeTooltip();
                    }
                    return;
                  }
                  const from =
                    hoverIndex !== -1
                      ? hoverIndex
                      : selectedIndex !== -1
                        ? selectedIndex
                        : cells.length - 1;
                  const next = moveHeatmapIndex(from, event.key, cells.length);
                  const day = next === null ? undefined : cells[next]?.day;
                  if (day === undefined) return;
                  event.preventDefault();
                  showHoverDay(event.currentTarget, day, true);
                  onSelectDay(day);
                }}
              >
                {cells.map((cell) => {
                  const isSelected = cell.day === selectedDay;
                  return (
                    <div
                      key={cell.day}
                      id={`${optionIdPrefix}${cell.day}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-label={cellLabel(cell)}
                      data-heatmap-day={cell.day}
                      className={cn("rounded-xs transition-colors", LEVEL_CLASSES[cell.level])}
                      style={{ width: HEATMAP_PAGE_CELL_PX, height: HEATMAP_PAGE_CELL_PX }}
                    />
                  );
                })}
              </div>

              {/* Selected day bright ring */}
              {selectedIndex !== -1 ? (
                <div
                  aria-hidden
                  data-usage-selected-ring
                  className="pointer-events-none absolute rounded-xs ring-2 ring-foreground"
                  style={{
                    width: HEATMAP_PAGE_CELL_PX,
                    height: HEATMAP_PAGE_CELL_PX,
                    left: Math.floor(selectedIndex / 7) * HEATMAP_PAGE_PITCH_PX,
                    top: (selectedIndex % 7) * HEATMAP_PAGE_PITCH_PX,
                    boxShadow: "0 0 8px color-mix(in srgb, var(--foreground) 75%, transparent)",
                  }}
                />
              ) : null}

              {/* Hovered day subtle ring */}
              {hover?.open && hoverIndex !== -1 && hoverIndex !== selectedIndex ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute rounded-xs ring-1 ring-foreground/70 ring-inset"
                  style={{
                    width: HEATMAP_PAGE_CELL_PX,
                    height: HEATMAP_PAGE_CELL_PX,
                    left: Math.floor(hoverIndex / 7) * HEATMAP_PAGE_PITCH_PX,
                    top: (hoverIndex % 7) * HEATMAP_PAGE_PITCH_PX,
                  }}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {hover !== null && hoverCell !== undefined ? (
        <Tooltip
          open={hover.open}
          onOpenChange={(open) => {
            if (!open) closeTooltip();
          }}
        >
          <TooltipPopup anchor={hover.anchor} side="top" instantPosition>
            <div className="flex flex-col">
              <span className="font-medium">{formatHeatmapDate(hoverCell.day, locale)}</span>
              <span className="text-muted-foreground tabular-nums">
                {hoverCell.totalTokens > 0 || hoverCell.costUsd > 0
                  ? gt`${{ tokens: formatTokens(hoverCell.totalTokens, locale) }} tokens · ${{ cost: formatUsd(hoverCell.costUsd, locale) }}`
                  : gt`No usage`}
              </span>
            </div>
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </section>
  );
}

function DayDetailCard({
  day,
  today,
  peakDay,
  cells,
  merged,
  metric,
  threads,
  onSelectDay,
}: {
  readonly day: string;
  readonly today: string;
  readonly peakDay: string | null;
  readonly cells: readonly HeatmapCell[];
  readonly merged: MergedUsage;
  readonly metric: HomeUsageMetric;
  readonly threads: readonly DayActiveThread[];
  readonly onSelectDay: (day: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [showAllThreads, setShowAllThreads] = useState(false);

  const prevDay = stepUsageDay(cells, day, -1);
  const nextDay = stepUsageDay(cells, day, 1);
  const nearestActive = findNearestActiveDay(cells, day);
  const hasUsage = merged.totalTokens > 0 || merged.costUsd > 0;
  const hitRate = usageCacheHitRate(merged);
  const rankedProviders = rankProvidersByMetric(
    providersWithUsage(merged.providers),
    merged.providers,
    metric,
  );
  const sortedModels = sortModelsForMetric(merged.models, metric);
  const visibleThreads = showAllThreads ? threads : threads.slice(0, THREAD_PREVIEW_LIMIT);

  return (
    <section data-usage-day-detail={day} className={CARD_CLASS}>
      {/* Day Header + Stepper */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <CalendarIcon className="size-4 text-muted-foreground" aria-hidden />
          <h2 className="text-lg font-semibold tracking-tight">{formatHeatmapDate(day, locale)}</h2>
          {day === today ? (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-2xs font-medium text-primary">
              <T>Today</T>
            </span>
          ) : null}
          {day === peakDay ? (
            <span className="rounded-full bg-success/10 px-2 py-0.5 text-2xs font-medium text-foreground">
              <T>Peak day</T>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={prevDay === null}
            onClick={() => prevDay !== null && onSelectDay(prevDay)}
            aria-label={gt`Previous day`}
          >
            <ChevronLeftIcon className="size-3.5" aria-hidden />
            <T>Prev</T>
          </Button>
          {day !== today ? (
            <Button size="sm" variant="outline" onClick={() => onSelectDay(today)}>
              <T>Today</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={nextDay === null}
            onClick={() => nextDay !== null && onSelectDay(nextDay)}
            aria-label={gt`Next day`}
          >
            <T>Next</T>
            <ChevronRightIcon className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>

      {!hasUsage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-5 text-sm text-muted-foreground">
          <span>{gt`No recorded AI usage on ${{ date: formatHeatmapDate(day, locale) }}.`}</span>
          {nearestActive !== null ? (
            <Button size="sm" variant="outline" onClick={() => onSelectDay(nearestActive)}>
              {gt`Jump to ${{ date: formatDayShort(nearestActive, locale) }}`}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-6">
          {/* Day KPI Strip */}
          <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
            <DayStat
              label={gt`Tokens`}
              value={formatTokens(merged.totalTokens, locale)}
              hint={gt`${{ output: formatTokens(merged.outputTokens, locale) }} output`}
            />
            <DayStat
              label={gt`Est. Cost`}
              value={formatUsd(merged.costUsd, locale)}
              hint={
                merged.costQuality.cacheSavingsUsd > 0
                  ? gt`Saved ${{ saved: formatUsd(merged.costQuality.cacheSavingsUsd, locale) }}`
                  : undefined
              }
            />
            <DayStat
              label={gt`Cache Hit Rate`}
              value={hitRate === null ? "-" : formatPercent(hitRate, 1, locale)}
              hint={
                merged.cachedInputTokens > 0
                  ? gt`${{ cached: formatTokens(merged.cachedInputTokens, locale) }} cached`
                  : undefined
              }
            />
            <DayStat
              label={gt`Requests`}
              value={formatCount(merged.records, locale)}
              hint={gt`${{ models: sortedModels.length }} ${plural(
                { n: sortedModels.length },
                { one: "model", other: "models" },
              )}`}
            />
          </div>

          {/* Provider + Token Mix | Models */}
          <div className="grid grid-cols-1 gap-6 @4xl:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-5">
              {/* By Provider */}
              <div>
                <h3 className="mb-3 text-sm font-medium text-foreground">
                  <T>By Provider</T>
                </h3>
                <ul className="flex flex-col gap-2.5">
                  {rankedProviders.map((provider) => {
                    const totals = merged.providers.find((p) => p.provider === provider);
                    if (totals === undefined) return null;
                    const meta = PROVIDER_PRESENTATION[provider];
                    const share = metric === "cost" ? totals.costShare : totals.tokenShare;
                    return (
                      <li key={provider} className="flex flex-col gap-1">
                        <div className="flex items-baseline justify-between gap-3 text-xs">
                          <span className="flex min-w-0 items-center gap-2 font-medium">
                            <span
                              aria-hidden
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: providerColor(provider) }}
                            />
                            <span className="truncate">{meta.label}</span>
                            <span className="font-normal text-muted-foreground tabular-nums">
                              {formatPercent(share, 0, locale)}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            <span className="font-medium text-foreground">
                              {formatTokens(totals.totalTokens, locale)}
                            </span>
                            <span className="ml-2 text-muted-foreground">
                              {formatUsd(totals.costUsd, locale)}
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/60">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.min(100, share * 100))}%`,
                              backgroundColor: providerColor(provider),
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Token Composition */}
              <div className="border-t border-border/50 pt-4">
                <UsageShareBar
                  label={gt`Token mix`}
                  segments={executiveTokenSegments(merged)}
                  format={(value) => formatTokens(value, locale)}
                  aside={
                    merged.reasoningTokens > 0 ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {gt`Includes ${{ tokens: formatTokens(merged.reasoningTokens, locale) }} reasoning`}
                      </span>
                    ) : undefined
                  }
                />
              </div>
            </div>

            {/* Models on this day */}
            <div className="min-w-0">
              <h3 className="mb-3 text-sm font-medium text-foreground">
                <T>Models Used</T>
              </h3>
              <ul className="divide-y divide-border/50 border-y border-border/50">
                {sortedModels.map((model) => (
                  <ModelRow
                    key={`${model.provider}:${model.model}`}
                    model={model}
                    metric={metric}
                  />
                ))}
              </ul>
            </div>
          </div>

          {/* Active Threads on this day */}
          {threads.length > 0 ? (
            <div className="border-t border-border/60 pt-4">
              <div className="mb-2.5 flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-medium text-foreground">
                  <T>Threads active on this day</T>
                  <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
                    {threads.length}
                  </span>
                </h3>
                {threads.length > THREAD_PREVIEW_LIMIT ? (
                  <button
                    type="button"
                    onClick={() => setShowAllThreads((prev) => !prev)}
                    className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    {showAllThreads ? gt`Show fewer` : gt`Show all ${{ count: threads.length }}`}
                  </button>
                ) : null}
              </div>
              <ul className="grid grid-cols-1 gap-1.5 @3xl:grid-cols-2">
                {visibleThreads.map(({ key, thread, project }) => (
                  <li key={key} className="min-w-0">
                    <Link
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(
                        scopeThreadRef(thread.environmentId, thread.id),
                      )}
                      className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-border/40 bg-background/40 px-3 py-2 text-xs transition-colors hover:border-border hover:bg-accent"
                    >
                      <span className="min-w-0 truncate font-medium text-foreground">
                        {thread.title}
                      </span>
                      <span className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 text-2xs text-muted-foreground">
                        {project.title}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function DayStat({
  label,
  value,
  hint,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string | undefined;
}) {
  return (
    <div className="rounded-lg border border-border/80 bg-background/80 px-3.5 py-2.5">
      <div className="text-2xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tracking-tight tabular-nums">{value}</div>
      {hint !== undefined ? (
        <div className="mt-0.5 truncate text-2xs text-muted-foreground tabular-nums">{hint}</div>
      ) : null}
    </div>
  );
}

function ModelRow({
  model,
  metric,
}: {
  readonly model: ModelTotals;
  readonly metric: HomeUsageMetric;
}) {
  const gt = useGT();
  const locale = useLocale();
  const meta = PROVIDER_PRESENTATION[model.provider];
  const hit = cacheHitRate(model);
  const costUnknown = isModelCostUnknown(model);
  const share = metric === "cost" && !costUnknown ? model.costShare : model.tokenShare;

  return (
    <li className="flex items-center justify-between gap-3 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: providerColor(model.provider) }}
        />
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground">{model.model}</div>
          <div className="text-2xs text-muted-foreground tabular-nums">
            {hit !== null
              ? gt`${{ provider: meta.label }} · ${{ req: formatCount(model.records, locale) }} req · ${{ hit: formatPercent(hit, 0, locale) }} cache`
              : gt`${{ provider: meta.label }} · ${{ req: formatCount(model.records, locale) }} req`}
          </div>
        </div>
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <div className="font-medium text-foreground">
          {metric === "cost"
            ? costUnknown
              ? "-"
              : formatUsd(model.costUsd, locale)
            : formatTokens(model.totalTokens, locale)}
        </div>
        <div className="text-2xs text-muted-foreground">
          {metric === "cost"
            ? formatTokens(model.totalTokens, locale)
            : costUnknown
              ? "-"
              : formatUsd(model.costUsd, locale)}
          {" · "}
          {formatPercent(share, 0, locale)}
        </div>
      </div>
    </li>
  );
}

function MonthlyTrendCard({
  months,
  metric,
}: {
  readonly months: readonly MonthlyUsageSummary[];
  readonly metric: HomeUsageMetric;
}) {
  const locale = useLocale();
  const maxVal = Math.max(
    ...months.map((month) => (metric === "cost" ? month.costUsd : month.totalTokens)),
    1,
  );

  return (
    <section className={CARD_CLASS}>
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">
          <T>Monthly Trend</T>
        </h2>
        <span className="text-xs text-muted-foreground">
          {metric === "cost" ? (
            <T>Estimated API value by month</T>
          ) : (
            <T>Tokens processed by month</T>
          )}
        </span>
      </div>
      <div className="grid auto-cols-fr grid-flow-col items-end gap-2 overflow-x-auto pt-2">
        {months.map((month) => {
          const val = metric === "cost" ? month.costUsd : month.totalTokens;
          const heightPct = val > 0 ? Math.max(8, Math.round((val / maxVal) * 100)) : 2;
          return (
            <div key={month.monthKey} className="flex min-w-12 flex-col items-center gap-1.5">
              <span className="text-2xs font-medium text-foreground/90 tabular-nums">
                {val > 0
                  ? formatMetricValue(month.totalTokens, month.costUsd, metric, locale)
                  : "-"}
              </span>
              <div className="flex h-24 w-full items-end justify-center">
                <div
                  className={cn(
                    "w-full max-w-10 rounded-t-md transition-all",
                    val > 0 ? "bg-success/75 hover:bg-success" : "bg-muted-foreground/15",
                  )}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
              <div className="text-center">
                <div className="text-2xs font-medium text-foreground">
                  {formatHeatmapMonth(month.firstDay, locale)}
                </div>
                <div className="text-3xs text-muted-foreground tabular-nums">
                  {month.activeDays}d
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PeriodProvidersCard({
  merged,
  metric,
}: {
  readonly merged: MergedUsage;
  readonly metric: HomeUsageMetric;
}) {
  const gt = useGT();
  const locale = useLocale();
  const providers = rankProvidersByMetric(
    providersWithUsage(merged.providers),
    merged.providers,
    metric,
  );
  const segments = providers.flatMap((provider) => {
    const totals = merged.providers.find((entry) => entry.provider === provider);
    if (totals === undefined) return [];
    const meta = PROVIDER_PRESENTATION[provider];
    return [
      {
        label: meta.label,
        value: metric === "cost" ? totals.costUsd : totals.totalTokens,
        color: providerColor(provider),
      },
    ];
  });

  return (
    <section className={CARD_CLASS}>
      <h2 className="mb-4 text-base font-semibold tracking-tight">
        <T>Providers Breakdown</T>
      </h2>
      <div className="mb-5">
        <UsageShareBar
          label={metric === "cost" ? gt`Share of est. cost` : gt`Share of tokens`}
          segments={segments}
          format={(value) =>
            metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale)
          }
        />
      </div>
      <ul className="divide-y divide-border/50 border-t border-border/50">
        {providers.map((provider) => {
          const totals = merged.providers.find((entry) => entry.provider === provider);
          if (totals === undefined) return null;
          const meta = PROVIDER_PRESENTATION[provider];
          const share = metric === "cost" ? totals.costShare : totals.tokenShare;
          return (
            <li key={provider} className="flex items-center justify-between gap-3 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: providerColor(provider) }}
                />
                <span className="truncate font-medium text-foreground">{meta.label}</span>
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {formatCount(totals.records, locale)} req
                </span>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <span className="font-medium text-foreground">
                  {formatTokens(totals.totalTokens, locale)}
                </span>
                <span className="ml-2 text-muted-foreground">
                  {formatUsd(totals.costUsd, locale)}
                </span>
                <span className="ml-2 text-2xs text-muted-foreground">
                  ({formatPercent(share, 0, locale)})
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PeriodModelsCard({
  merged,
  metric,
  expanded,
  onToggleExpanded,
}: {
  readonly merged: MergedUsage;
  readonly metric: HomeUsageMetric;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
}) {
  const gt = useGT();
  const sorted = sortModelsForMetric(merged.models, metric);
  const visible = expanded ? sorted : sorted.slice(0, MODEL_PREVIEW_LIMIT);

  return (
    <section className={CARD_CLASS}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">
          <T>Top Models</T>
          <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
            {sorted.length}
          </span>
        </h2>
        {sorted.length > MODEL_PREVIEW_LIMIT ? (
          <button
            type="button"
            onClick={onToggleExpanded}
            className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {expanded
              ? gt`Show top ${MODEL_PREVIEW_LIMIT}`
              : gt`Show all ${{ count: sorted.length }}`}
          </button>
        ) : null}
      </div>
      <ul className="divide-y divide-border/50 border-t border-border/50">
        {visible.map((model) => (
          <ModelRow key={`${model.provider}:${model.model}`} model={model} metric={metric} />
        ))}
      </ul>
    </section>
  );
}

function UsageSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @5xl:grid-cols-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-48" />
      <Skeleton className="h-64" />
    </div>
  );
}
