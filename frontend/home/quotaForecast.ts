import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

const MINUTE = 60_000;
export interface QuotaForecast {
  /** Where even spending would put the bar right now, before reversing for "left". */
  readonly elapsedPercent: number;
  readonly elapsedAtCheck: number;
  readonly gapPoints: number;
  readonly emptyAt: number | null;
  readonly resetAt: number;
  readonly leftAtReset: number;
}

/**
 * Estimate from the average between the known window start and the provider's observation.
 * Advancing the UI clock must not dilute that rate. Never treat a pool's next partial refill
 * as the reset time for the entire pool.
 */
export function quotaForecast(
  window: Pick<ServerProviderUsageWindow, "usedPercent" | "resetsAt" | "windowDurationMins">,
  checkedAt: string | undefined,
  now: number,
): QuotaForecast | null {
  if (!window.resetsAt || !window.windowDurationMins || !checkedAt) return null;
  const resetAt = Date.parse(window.resetsAt);
  const sample = Date.parse(checkedAt);
  const duration = window.windowDurationMins * MINUTE;
  const used = window.usedPercent;
  if (
    ![resetAt, sample, duration, used, now].every(Number.isFinite) ||
    duration <= 0 ||
    used <= 0 ||
    used >= 100
  )
    return null;
  const start = resetAt - duration;
  const elapsed = sample - start;
  // The display clock is rounded down to a minute. Allow that rounding, but reject stale,
  // pre-reset and very early readings, where a small initial burst dominates the estimate.
  if (
    sample >= resetAt ||
    now >= resetAt ||
    sample - now >= MINUTE ||
    now - sample > Math.min(30 * MINUTE, duration / 4) ||
    elapsed < Math.min(15 * MINUTE, duration / 20) ||
    elapsed < MINUTE
  )
    return null;
  const estimatedEnd = start + (elapsed * 100) / used;
  if (estimatedEnd <= now) return null;
  const gapPoints = Math.round(used - (elapsed * 100) / duration);
  return {
    elapsedPercent: Math.round(((now - start) * 100) / duration),
    elapsedAtCheck: Math.round((elapsed * 100) / duration),
    gapPoints,
    emptyAt: estimatedEnd < resetAt - MINUTE ? estimatedEnd : null,
    resetAt,
    leftAtReset: Math.max(0, Math.round(100 - (used * duration) / elapsed)),
  };
}

export function describeForecast(prediction: QuotaForecast, now: number, m: MessageResolver) {
  const { gapPoints, emptyAt, resetAt, leftAtReset } = prediction;
  const pace =
    gapPoints === 0
      ? m(msg("On pace"))
      : gapPoints > 0
        ? m(msg`${{ points: gapPoints }} percentage points above pace`)
        : m(msg`${{ points: -gapPoints }} percentage points below pace`);
  const outcome =
    emptyAt !== null
      ? m(
          msg`May run out in ${{ duration: formatDuration(emptyAt - now, m) }} · ${{ early: formatDuration(resetAt - emptyAt, m) }} before reset`,
        )
      : leftAtReset === 0
        ? m(msg("At this pace, empty around reset"))
        : m(msg`At this pace, ~${{ left: leftAtReset }}% left at reset`);
  return { pace, outcome };
}
