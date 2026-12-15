import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { memo, useEffect, useState, type ReactNode } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getProviderSummary, PROVIDER_STATUS_STYLES } from "../settings/providerStatus";
import { useHomeProviderPresentations } from "./homeProviderSource";
import {
  buildProviderStrip,
  isNearLimit,
  type StripEntry,
  type StripWindow,
} from "./homeProviders.logic";
import { whenIdle } from "./SidebarActivityHeatmap";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { describeForecast } from "./quotaForecast";

/**
 * Each enabled provider on each connected environment: whether it is ready, and its limits as the
 * Usage page and the thread details card show them. Renders nothing until an idle moment, and
 * nothing at all when no environment reports a provider.
 */
export const HomeProviders = memo(function HomeProviders({ className }: { className?: string }) {
  const [started, setStarted] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers the strip to an idle moment so it never competes with Home's first paint
  useEffect(() => whenIdle(() => setStarted(true)), []);
  return started ? <HomeProvidersStrip className={className} /> : null;
});

function HomeProvidersStrip({ className }: { className: string | undefined }) {
  const presentations = useHomeProviderPresentations();
  // Limits arrive with the server's own checks; the minute tick only moves reset countdowns.
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const groups = buildProviderStrip(presentations, now);
  if (groups.length === 0) return null;
  const count = groups.reduce((total, group) => total + group.entries.length, 0);
  return (
    <section data-home-providers className={cn("@container/providers min-w-0", className)}>
      <h2 className="mb-2 flex items-baseline gap-2 text-lg font-semibold tracking-tight">
        <T>Providers</T>
        <span className="text-sm font-normal tabular-nums text-muted-foreground">{count}</span>
      </h2>
      <div className="divide-y border-y">
        {groups.map((group) => (
          <div key={group.environmentId} className="py-1">
            {groups.length > 1 && (
              <h3 className="px-2 pt-1 text-xs font-medium text-muted-foreground">{group.label}</h3>
            )}
            <ul className="grid gap-x-4 @3xl/providers:grid-cols-2">
              {group.entries.map((entry) => (
                <ProviderEntry key={entry.key} entry={entry} now={now} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

const linkClass =
  "flex min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";

/** Limits open the Usage page; anything else opens the provider in Settings. */
function EntryLink({ entry, children }: { entry: StripEntry; children: ReactNode }) {
  return entry.ready && entry.windows.length > 0 ? (
    <Link to="/usage" className={linkClass}>
      {children}
    </Link>
  ) : (
    <Link
      to="/settings/providers"
      search={{ environmentId: entry.environmentId, instanceId: entry.provider.instanceId }}
      className={linkClass}
    >
      {children}
    </Link>
  );
}

function ProviderEntry({ entry, now }: { entry: StripEntry; now: number }) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { display } = entry;
  const status = getProviderSummary(entry.provider, m).headline;
  const risk = entry.ready
    ? entry.windows
        .filter((w) => w.forecast?.emptyAt != null)
        .toSorted((a, b) => a.forecast!.emptyAt! - b.forecast!.emptyAt!)[0]
    : null;
  const resets = entry.ready
    ? entry.windows.flatMap((window) => {
        const at = Date.parse(window.resetsAt ?? "");
        return isNearLimit(window) && window.resetsAt !== null && at > now
          ? [{ window, at, resetsAt: window.resetsAt }]
          : [];
      })
    : [];
  return (
    <li data-home-provider={entry.key} data-ready={entry.ready} className="min-w-0">
      <EntryLink entry={entry}>
        <span className="flex min-w-0 items-center gap-2">
          <ProviderInstanceIcon
            driverKind={display.driverKind}
            displayName={display.displayName}
            accentColor={display.accentColor}
            acpRegistryIconUrl={display.acpRegistryIconUrl}
            showBadge={entry.showBadge}
            size="compact"
            indicatorBackground="var(--background)"
            className="size-4"
          />
          <span className="min-w-0 truncate text-sm">{display.displayName}</span>
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              PROVIDER_STATUS_STYLES[entry.statusKey].dot,
            )}
          />
          {entry.ready ? (
            <>
              <span className="sr-only">{status}</span>
              <span className="ms-auto flex shrink-0 items-center gap-3">
                {entry.windows.map((window) => (
                  <WindowMeter key={window.key} window={window} now={now} />
                ))}
                {entry.hiddenWindows > 0 && (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {gt`+${{ count: entry.hiddenWindows }}`}
                  </span>
                )}
              </span>
            </>
          ) : (
            <span
              className={cn(
                "ms-auto min-w-0 truncate text-xs",
                entry.statusKey === "error"
                  ? "text-error-foreground"
                  : entry.statusKey === "warning"
                    ? "text-warning-foreground"
                    : "text-muted-foreground",
              )}
            >
              {status}
            </span>
          )}
        </span>
        {risk?.forecast && (
          <span data-home-forecast className="mt-0.5 text-xs text-warning-foreground tabular-nums">
            {risk.label} · {describeForecast(risk.forecast, now, m).outcome}
          </span>
        )}
        {resets.map(({ window, at, resetsAt }) => (
          <span key={window.key} className="ps-6 text-xs text-warning-foreground">
            {gt`${{ label: window.label }} resets in ${{ duration: formatDuration(at - now, m) }} · ${{ time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m) }}`}
          </span>
        ))}
      </EntryLink>
    </li>
  );
}

/** One limit as a thin bar, in the thread details card's tones and the "show used" setting. */
function WindowMeter({ window, now }: { window: StripWindow; now: number }) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const displayed = usageLimitDisplayPercent(window.left, showUsed);
  const tone = window.left <= 10 ? "error" : isNearLimit(window) ? "warning" : null;
  const forecast = window.forecast;
  const tick = forecast ? usageLimitDisplayPercent(100 - forecast.elapsedPercent, showUsed) : null;
  const content = (
    <>
      <span className="max-w-20 truncate text-muted-foreground">{window.label}</span>
      <span aria-hidden className="relative h-1 w-10 overflow-hidden rounded-full bg-muted">
        {displayed > 0 && (
          <span
            className={cn(
              "absolute inset-y-0 left-0 rounded-full",
              tone === "error"
                ? "bg-error"
                : tone === "warning"
                  ? "bg-warning"
                  : "bg-foreground/70",
            )}
            style={{ width: `${displayed}%` }}
          />
        )}
        {tick !== null && (
          <span
            data-usage-pace-mark
            className="absolute inset-y-0 w-px bg-foreground ring-1 ring-background"
            style={{ left: `${tick}%` }}
          />
        )}
      </span>
      <span
        className={cn(
          "w-8 text-end font-medium tabular-nums",
          tone === "error"
            ? "text-error-foreground"
            : tone === "warning"
              ? "text-warning-foreground"
              : "text-foreground/80",
        )}
      >
        <span className="sr-only">
          {showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left: displayed }}% left`}
        </span>
        <span aria-hidden>{displayed}%</span>
      </span>
    </>
  );
  if (!forecast) return <span className="flex items-center gap-1.5 text-xs">{content}</span>;
  const { pace, outcome } = describeForecast(forecast, now, m);
  return (
    <SharedTooltipTrigger
      side="top"
      render={<span data-home-quota-meter className="flex items-center gap-1.5 text-xs" />}
      label={
        <div data-home-forecast-details className="flex max-w-64 flex-col gap-1 text-xs">
          <span className="font-medium">
            {window.label} · {pace}
          </span>
          <span className="text-muted-foreground">{gt`${{ used: 100 - window.left }}% used · ${{ elapsed: forecast.elapsedAtCheck }}% of time elapsed at last check`}</span>
          <span>{outcome}</span>
        </div>
      }
    >
      {content}
      <span className="sr-only">
        {pace} · {outcome}
      </span>
    </SharedTooltipTrigger>
  );
}
