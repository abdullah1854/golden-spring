import type {
  EnvironmentId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

import {
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import {
  nextPoolReset,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "../chat/ThreadDetailsUsage.logic";
import { getProviderStatusKey, type ProviderStatusKey } from "../settings/providerStatus";
import { quotaForecast, type QuotaForecast } from "./quotaForecast";

/** Bars per entry, so a provider with many windows still takes one line. */
export const STRIP_WINDOW_LIMIT = 2;
/** The thread details card's warning tone; at or under this much left, the reset time shows. */
export const NEAR_LIMIT_LEFT_PERCENT = 20;

export interface StripWindow {
  readonly key: string;
  readonly label: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  /** Percent left, as the Usage page and the thread details card round it. */
  readonly left: number;
  readonly resetsAt: string | null;
  readonly forecast?: QuotaForecast;
}

export interface StripEntry {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly display: ProviderInstanceEntry;
  readonly showBadge: boolean;
  readonly provider: ServerProvider;
  readonly statusKey: ProviderStatusKey;
  /** Settings' green dot, or its grey one for a sign-in it cannot check. */
  readonly ready: boolean;
  readonly windows: readonly StripWindow[];
  /** Windows the entry has no room for; see `pickStripWindows`. */
  readonly hiddenWindows: number;
}

export interface StripGroup {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly entries: readonly StripEntry[];
}

/** The fields of the Usage page's environment presentations this strip reads. */
export type StripPresentations = ReadonlyMap<
  EnvironmentId,
  {
    readonly entry: { readonly target: { readonly label: string } };
    readonly connection: { readonly phase: string };
    readonly serverConfig: {
      readonly providers: readonly ServerProvider[];
      readonly usageLimitSources?: UsageLimitSourceSnapshots | undefined;
    } | null;
  }
>;

const NO_SOURCES: UsageLimitSourceSnapshots = [];

const fromWindow = (window: ServerProviderUsageWindow, key = window.id): StripWindow => ({
  key,
  label: window.label,
  kind: window.kind,
  left: remainingPercent(window),
  resetsAt: window.resetsAt ?? null,
});

/**
 * The thread details card's limits for this instance, model aside: its own windows or its hub's
 * pool, then any HTTP quota assigned to it. A provider that reports no limits has no windows.
 */
export function providerStripWindows(
  provider: ServerProvider,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): readonly StripWindow[] {
  const resolved = resolveThreadDetailsLimits(provider.instanceId, null, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(provider.instanceId, sources).map(({ key, window }) =>
    fromWindow(window, key),
  );
  if (resolved === null) return quotas;
  if (resolved.kind === "pool") {
    return [
      ...resolved.windows.map((window) => ({
        key: `${window.kind}:${window.id}`,
        label: window.label,
        kind: window.kind,
        left: window.remainingPercent,
        resetsAt: nextPoolReset(window, now)?.member.window.resetsAt ?? null,
      })),
      ...quotas,
    ];
  }
  if (limitsNotice(resolved.limits) !== null) return quotas;
  const direct = resolved.limits.windows.map((window) => {
    const base = fromWindow(window);
    const forecast = quotaForecast(window, resolved.limits.checkedAt, now);
    return forecast ? { ...base, forecast } : base;
  });
  return [...direct, ...quotas];
}

/**
 * Up to `limit` windows in the order the app lists them, preferring the first session and weekly
 * window. A window near its limit is never left out while a roomier one is shown.
 */
export function pickStripWindows(windows: readonly StripWindow[], limit = STRIP_WINDOW_LIMIT) {
  if (windows.length <= limit) return { shown: windows, hidden: 0 };
  const chosen = new Set<StripWindow>();
  for (const kind of ["session", "weekly"] as const) {
    const first = windows.find((window) => window.kind === kind);
    if (first && chosen.size < limit) chosen.add(first);
  }
  for (const window of windows) {
    if (chosen.size >= limit) break;
    chosen.add(window);
  }
  const nearFirst = windows
    .filter((window) => isNearLimit(window) && !chosen.has(window))
    .toSorted((left, right) => left.left - right.left);
  for (const window of nearFirst) {
    const roomiest = [...chosen].toSorted((left, right) => right.left - left.left)[0];
    if (roomiest === undefined || window.left >= roomiest.left) break;
    chosen.delete(roomiest);
    chosen.add(window);
  }
  return {
    shown: windows.filter((window) => chosen.has(window)),
    hidden: windows.length - chosen.size,
  };
}

export function isNearLimit(window: Pick<StripWindow, "left">) {
  return window.left <= NEAR_LIMIT_LEFT_PERCENT;
}

/**
 * One entry per enabled provider instance per connected environment, not-ready entries first and
 * otherwise in the server's order. Environments without a connection or a config are left out.
 */
export function buildProviderStrip(
  presentations: StripPresentations,
  now: number,
): readonly StripGroup[] {
  const groups: StripGroup[] = [];
  for (const [environmentId, presentation] of presentations) {
    const config = presentation.serverConfig;
    if (presentation.connection.phase !== "connected" || config === null) continue;
    const enabled = config.providers.filter((provider) => provider.enabled);
    if (enabled.length === 0) continue;
    const displays = deriveProviderInstanceEntries(enabled);
    const sources = config.usageLimitSources ?? NO_SOURCES;
    const entries = enabled.map((provider, index): StripEntry => {
      const statusKey = getProviderStatusKey(provider);
      const display = displays[index]!;
      const { shown, hidden } = pickStripWindows(
        providerStripWindows(provider, config.providers, sources, now),
      );
      return {
        key: `${environmentId}:${provider.instanceId}`,
        environmentId,
        display,
        showBadge: shouldShowInstanceBadge(display, displays),
        provider,
        statusKey,
        ready: statusKey === "ready" || statusKey === "neutral",
        windows: shown,
        hiddenWindows: hidden,
      };
    });
    groups.push({
      environmentId,
      label: presentation.entry.target.label,
      entries: [
        ...entries.filter((entry) => !entry.ready),
        ...entries.filter((entry) => entry.ready),
      ],
    });
  }
  return groups;
}
