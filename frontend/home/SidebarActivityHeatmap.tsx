import type { UsageProviderKind } from "@t3tools/contracts";
import { usageSummaryInput } from "@t3tools/client-runtime/state/usage";
import { formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useLocale } from "gt-react";
import { memo, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { useUsage } from "../../state/usage";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSidebarMobile, useSidebarVisibility } from "../ui/sidebar";
import { Tooltip, TooltipPopup } from "../ui/tooltip";
import { readUsagePagePreferences } from "../usage/usagePagePreferences";
import {
  buildActivityHeatmap,
  fitHeatmapWeeks,
  formatHeatmapDate,
  formatHeatmapMonth,
  HEATMAP_MIN_LIST_HEIGHT_PX,
  HEATMAP_PITCH_PX,
  HEATMAP_REFRESH_CHECK_MS,
  HEATMAP_REFRESH_MS,
  heatmapDailyKey,
  heatmapFetchWeeks,
  heatmapWindow,
  moveHeatmapIndex,
  sameMembers,
  type HeatmapCell,
  type HeatmapDayTotals,
} from "./activityHeatmap.logic";
import { readHomePreference, writeHomePreference } from "./homePreferences";

const COLLAPSED_KEY = "t3code:home:activity-heatmap-collapsed:v1";
const IDLE_TIMEOUT_MS = 10_000;
const IDLE_FALLBACK_MS = 2_000;

const LEVEL_CLASSES = [
  "bg-sidebar-muted-foreground/15",
  "bg-success/30",
  "bg-success/50",
  "bg-success/75",
  "bg-success",
] as const;

export function whenIdle(callback: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(callback, IDLE_FALLBACK_MS);
  return () => clearTimeout(handle);
}

function readClock() {
  const { untilDay, timeZone } = makeWindow(1);
  return { today: untilDay, timeZone };
}

function readHiddenProviders(): ReadonlySet<UsageProviderKind> {
  return new Set(readUsagePagePreferences().hiddenProviders ?? []);
}

/**
 * GitHub-style daily usage above the sidebar's Settled shelf. Hidden on the mobile sheet and
 * whenever there is nothing to show; the Usage page explains access and read problems.
 */
export const SidebarActivityHeatmap = memo(function SidebarActivityHeatmap({
  pinToBottom,
}: {
  /** Takes the Settled header's bottom alignment when no Working or Snoozed shelf sits above it. */
  readonly pinToBottom: boolean;
}) {
  const { isMobile } = useSidebarMobile();
  const sidebarVisible = useSidebarVisibility();
  const [started, setStarted] = useState(false);
  const waiting = !started && !isMobile && sidebarVisible;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers the first usage read to an idle moment so it never competes with the sidebar's first paint
  useEffect(() => {
    if (!waiting) return;
    return whenIdle(() => setStarted(true));
  }, [waiting]);
  if (isMobile || !started) return null;
  return <SidebarActivityHeatmapData pinToBottom={pinToBottom} active={sidebarVisible} />;
});

function SidebarActivityHeatmapData({
  pinToBottom,
  active,
}: {
  readonly pinToBottom: boolean;
  readonly active: boolean;
}) {
  const [clock, setClock] = useState(readClock);
  const [hiddenProviders, setHiddenProviders] = useState(readHiddenProviders);
  const [fetchWeeks, setFetchWeeks] = useState(() => heatmapFetchWeeks(0));
  const usageWindow = heatmapWindow(clock.today, clock.timeZone, fetchWeeks);
  // The Usage page's hook and merge, so a day here reads the same as its row there.
  const { merged, shown, environments } = useUsage(usageWindow, null, hiddenProviders);
  const daily = (shown?.merged ?? merged).daily;
  const dailyKey = heatmapDailyKey(daily);
  const [kept, setKept] = useState(() => ({ key: dailyKey, daily }));
  let current = kept;
  if (kept.key !== dailyKey) {
    current = { key: dailyKey, daily };
    setKept(current);
  }
  const lastReadAt = useRef(0);

  const reread = useEffectEvent(() => {
    const nextHidden = readHiddenProviders();
    if (!sameMembers(nextHidden, hiddenProviders)) setHiddenProviders(nextHidden);
    const nextClock = readClock();
    if (nextClock.today !== clock.today || nextClock.timeZone !== clock.timeZone) {
      // A new day is a new window, which loads on its own.
      setClock(nextClock);
      return;
    }
    // Not useUsage's refresh: that one forces a full rescan and a rates fetch, as the Refresh button should.
    for (const environment of environments) {
      if (!environment.canReadDiagnostics || !environment.isConnected) continue;
      const { environmentId } = environment;
      appAtomRegistry.refresh(
        serverEnvironment.usageSummary({
          environmentId,
          input: usageSummaryInput(
            usageWindow,
            appAtomRegistry.get(serverEnvironment.usageModelFilterAtom(environmentId)),
          ),
        }),
      );
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads usage about every 30 minutes while the sidebar and the window are visible
  useEffect(() => {
    if (!active) return;
    if (lastReadAt.current === 0) lastReadAt.current = Date.now();
    const readIfDue = () => {
      const now = Date.now();
      if (document.visibilityState !== "visible" || now - lastReadAt.current < HEATMAP_REFRESH_MS)
        return;
      lastReadAt.current = now;
      reread();
    };
    readIfDue();
    const timer = setInterval(readIfDue, HEATMAP_REFRESH_CHECK_MS);
    document.addEventListener("visibilitychange", readIfDue);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", readIfDue);
    };
  }, [active]);

  return (
    <ActivityHeatmapView
      daily={current.daily}
      today={clock.today}
      pinToBottom={pinToBottom}
      onWeeksChange={(weeks) => setFetchWeeks(heatmapFetchWeeks(weeks))}
    />
  );
}

interface ActiveDay {
  readonly day: string;
  readonly anchor: HTMLElement;
  readonly open: boolean;
  readonly keyboard: boolean;
}

export function ActivityHeatmapView({
  daily,
  today,
  pinToBottom,
  onWeeksChange,
}: {
  readonly daily: readonly HeatmapDayTotals[];
  readonly today: string;
  readonly pinToBottom: boolean;
  readonly onWeeksChange?: (weeks: number) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const optionIdPrefix = useId();
  const [collapsed, setCollapsed] = useState(() => readHomePreference(COLLAPSED_KEY) === "1");
  const [layout, setLayout] = useState<{ readonly weeks: number; readonly roomy: boolean } | null>(
    null,
  );
  const [active, setActive] = useState<ActiveDay | null>(null);

  const heatmap = buildActivityHeatmap({ today, weeks: layout?.weeks ?? 0, daily });
  const { cells } = heatmap;
  const show = layout !== null && layout.roomy && heatmap.totalTokens > 0;
  const activeIndex = active === null ? -1 : cells.findIndex((cell) => cell.day === active.day);
  const activeCell = activeIndex === -1 ? undefined : cells[activeIndex];

  const tokensText = (tokens: number) =>
    gt`${{ tokens: formatTokens(tokens, locale) }} ${plural(
      { n: Math.round(tokens) },
      { one: "token", other: "tokens" },
    )}`;
  const cellLabel = (cell: HeatmapCell) => {
    const date = formatHeatmapDate(cell.day, locale);
    return cell.totalTokens > 0
      ? gt`${{ date }}: ${{ tokens: formatTokens(cell.totalTokens, locale) }} ${plural(
          { n: Math.round(cell.totalTokens) },
          { one: "token", other: "tokens" },
        )}, ${{ cost: formatUsd(cell.costUsd, locale) }}`
      : gt`${{ date }}: no usage`;
  };

  // Watches the sidebar's scroll viewport, not the window. Observing this item instead would
  // loop: its height follows the grid that the measurement shows or hides.
  const measure = (item: HTMLLIElement) => {
    const viewport = item.closest("[data-slot=scroll-area-viewport]");
    const frame = viewport ?? item.parentElement;
    if (frame === null) return;
    return observeResize(frame, ([entry]) => {
      const style = getComputedStyle(item);
      const width =
        item.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const weeks = fitHeatmapWeeks(width);
      const roomy =
        viewport === null || (entry?.contentRect.height ?? 0) >= HEATMAP_MIN_LIST_HEIGHT_PX;
      onWeeksChange?.(weeks);
      setLayout((previous) =>
        previous?.weeks === weeks && previous.roomy === roomy ? previous : { weeks, roomy },
      );
    });
  };

  const openUsage = (day?: string) => {
    void navigate({
      to: "/",
      search: (previous) => ({ ...previous, tab: "usage", day }),
    });
  };
  const showDay = (grid: HTMLElement, day: string, keyboard: boolean) => {
    const anchor = grid.querySelector<HTMLElement>(`[data-heatmap-day="${day}"]`);
    if (anchor !== null) setActive({ day, anchor, open: true, keyboard });
  };
  const closeTooltip = () => {
    setActive((current) =>
      current === null ? null : { ...current, open: false, keyboard: false },
    );
  };

  const cellNodes = cells.map((cell) => (
    <div
      key={cell.day}
      id={`${optionIdPrefix}${cell.day}`}
      role="option"
      aria-label={cellLabel(cell)}
      data-heatmap-day={cell.day}
      className={cn("size-[10px] rounded-xs", LEVEL_CLASSES[cell.level])}
    />
  ));

  return (
    <li
      ref={measure}
      // An empty item keeps its width for measuring and, like the list's placeholders, takes no room.
      className={cn(
        "relative mx-0.5 list-none px-2",
        show ? pinToBottom && "mt-auto [&+li]:mt-0" : "-mb-px h-0",
      )}
    >
      {show ? (
        <>
          <div className="-mx-2">
            <CollapsibleSectionHeader
              data-sidebar-row="activity"
              expanded={!collapsed}
              onClick={() => {
                const next = !collapsed;
                setCollapsed(next);
                setActive(null);
                writeHomePreference(COLLAPSED_KEY, next ? "1" : "0");
              }}
              accessory={
                <span className="font-normal tabular-nums">{tokensText(heatmap.totalTokens)}</span>
              }
            >
              {gt({ context: "sidebar section showing daily usage" })`Activity`}
            </CollapsibleSectionHeader>
          </div>
          {collapsed ? null : (
            <div className="pb-2">
              <div aria-hidden className="relative h-3.5">
                {heatmap.months.map((month) => (
                  <span
                    key={month.day}
                    className="absolute top-0 truncate text-3xs leading-none text-sidebar-muted-foreground"
                    style={{
                      left: month.column * HEATMAP_PITCH_PX,
                      maxWidth: month.span * HEATMAP_PITCH_PX - 2,
                    }}
                  >
                    {formatHeatmapMonth(month.day, locale)}
                  </span>
                ))}
              </div>
              <div className="relative w-max">
                <div
                  role="listbox"
                  tabIndex={0}
                  aria-label={gt`Daily usage for the last ${plural(
                    { count: heatmap.weeks },
                    {
                      one: part`${{ count: heatmap.weeks }} week`,
                      other: part`${{ count: heatmap.weeks }} weeks`,
                    },
                  )}. Enter opens Usage.`}
                  aria-activedescendant={
                    active?.keyboard && activeCell !== undefined
                      ? `${optionIdPrefix}${activeCell.day}`
                      : undefined
                  }
                  className="grid cursor-pointer auto-cols-[12px] grid-flow-col grid-rows-[repeat(7,12px)] focus-visible:outline-none"
                  onClick={(event) => {
                    const cell =
                      event.target instanceof Element
                        ? event.target.closest<HTMLElement>("[data-heatmap-day]")
                        : null;
                    openUsage(cell?.dataset.heatmapDay);
                  }}
                  onPointerMove={(event) => {
                    const cell =
                      event.target instanceof Element
                        ? event.target.closest<HTMLElement>("[data-heatmap-day]")
                        : null;
                    const day = cell?.dataset.heatmapDay;
                    if (cell === null || day === undefined) return;
                    if (active?.open && active.day === day) return;
                    setActive({ day, anchor: cell, open: true, keyboard: false });
                  }}
                  onPointerLeave={() => {
                    if (active !== null && !active.keyboard) closeTooltip();
                  }}
                  onFocus={(event) => {
                    const day = active?.day ?? cells.at(-1)?.day;
                    if (day !== undefined && event.currentTarget.matches(":focus-visible")) {
                      showDay(event.currentTarget, day, true);
                    }
                  }}
                  onBlur={closeTooltip}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openUsage(active?.day);
                      return;
                    }
                    if (event.key === "Escape") {
                      if (active?.open) {
                        event.preventDefault();
                        closeTooltip();
                      }
                      return;
                    }
                    const from = activeIndex === -1 ? cells.length - 1 : activeIndex;
                    const next = moveHeatmapIndex(from, event.key, cells.length);
                    const day = next === null ? undefined : cells[next]?.day;
                    if (day === undefined) return;
                    event.preventDefault();
                    showDay(event.currentTarget, day, true);
                  }}
                >
                  {cellNodes}
                </div>
                {active?.open && activeIndex !== -1 ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute size-[10px] rounded-xs ring-1 ring-sidebar-foreground/70 ring-inset"
                    style={{
                      left: Math.floor(activeIndex / 7) * HEATMAP_PITCH_PX,
                      top: (activeIndex % 7) * HEATMAP_PITCH_PX,
                    }}
                  />
                ) : null}
              </div>
            </div>
          )}
          {active !== null && activeCell !== undefined ? (
            <Tooltip
              open={active.open}
              onOpenChange={(open) => {
                if (!open) closeTooltip();
              }}
            >
              <TooltipPopup anchor={active.anchor} side="top" instantPosition>
                <div className="flex flex-col">
                  <span className="font-medium">{formatHeatmapDate(activeCell.day, locale)}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {activeCell.totalTokens > 0
                      ? gt`${{ tokens: formatTokens(activeCell.totalTokens, locale) }} ${plural(
                          { n: Math.round(activeCell.totalTokens) },
                          { one: "token", other: "tokens" },
                        )} · ${{ cost: formatUsd(activeCell.costUsd, locale) }}`
                      : gt`No usage`}
                  </span>
                </div>
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </>
      ) : null}
    </li>
  );
}
