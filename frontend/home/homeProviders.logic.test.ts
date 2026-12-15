import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { quotaForecast } from "./quotaForecast";

import {
  buildProviderStrip,
  pickStripWindows,
  providerStripWindows,
  type StripPresentations,
  type StripWindow,
} from "./homeProviders.logic";

const now = Date.parse("2026-12-11T01:00:00.000Z");
const checkedAt = "2026-12-11T00:59:00.000Z";

const window = (
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  usedPercent: number,
  resetsAt?: string,
): ServerProviderUsageWindow => ({
  id,
  kind,
  label: id,
  usedPercent,
  ...(resetsAt ? { resetsAt } : {}),
});

function provider(
  instanceId: string,
  driver: string,
  patch: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    ...patch,
  };
}

const presentations = (
  entries: ReadonlyArray<
    readonly [string, string, readonly ServerProvider[], ("connected" | "disconnected")?]
  >,
): StripPresentations =>
  new Map(
    entries.map(([id, label, providers, phase = "connected"]) => [
      EnvironmentId.make(id),
      { entry: { target: { label } }, connection: { phase }, serverConfig: { providers } },
    ]),
  );

describe("buildProviderStrip", () => {
  it("lists enabled instances per connected environment, not-ready ones first", () => {
    const groups = buildProviderStrip(
      presentations([
        [
          "laptop",
          "Laptop",
          [
            provider("claudeAgent", "claudeAgent"),
            provider("claude_work", "claudeAgent", {
              displayName: "Claude Work",
              auth: { status: "unauthenticated" },
              status: "error",
            }),
            provider("cursor", "cursor", { enabled: false }),
          ],
        ],
        ["workstation", "Workstation", [provider("codex", "codex")]],
        ["offline", "Old laptop", [provider("codex", "codex")], "disconnected"],
      ]),
      now,
    );
    expect(groups.map((group) => group.label)).toEqual(["Laptop", "Workstation"]);
    expect(groups[0]!.entries.map((entry) => [entry.display.displayName, entry.ready])).toEqual([
      ["Claude Work", false],
      ["Claude", true],
    ]);
    // Two Claude accounts on one machine are told apart by the badge the pickers show.
    expect(groups[0]!.entries.every((entry) => entry.showBadge)).toBe(true);
    expect(groups[1]!.entries[0]!.showBadge).toBe(false);
  });

  it("treats a disabled status as not ready, and renders nothing without providers", () => {
    const [group] = buildProviderStrip(
      presentations([["laptop", "Laptop", [provider("codex", "codex", { status: "disabled" })]]]),
      now,
    );
    expect(group!.entries[0]!.ready).toBe(false);
    expect(buildProviderStrip(presentations([["laptop", "Laptop", []]]), now)).toEqual([]);
    expect(buildProviderStrip(new Map(), now)).toEqual([]);
  });
});

describe("quotaForecast", () => {
  const minute = 60_000;
  const report = {
    usedPercent: 75,
    resetsAt: new Date(now + 120 * minute).toISOString(),
    windowDurationMins: 300,
  };
  const observation = new Date(now).toISOString();

  it("keeps the predicted exhaustion time fixed between readings", () => {
    const earlier = quotaForecast(report, observation, now);
    expect(earlier).toMatchObject({
      gapPoints: 15,
      elapsedPercent: 60,
      emptyAt: now + 60 * minute,
      leftAtReset: 0,
    });
    const later = quotaForecast(report, observation, now + 10 * minute);
    expect(later?.emptyAt).toBe(earlier?.emptyAt);
    expect(later?.elapsedPercent).toBe(63);
  });
  it("separates even usage from headroom and does not combine different providers", () => {
    expect(quotaForecast({ ...report, usedPercent: 60 }, observation, now)).toMatchObject({
      gapPoints: 0,
      emptyAt: null,
      leftAtReset: 0,
    });
    expect(quotaForecast({ ...report, usedPercent: 45 }, observation, now)).toMatchObject({
      gapPoints: -15,
      emptyAt: null,
      leftAtReset: 25,
    });
    const window = { ...report, id: "5h", label: "Session", kind: "session" as const };
    const active = provider("first", "codex", {
      usageLimits: { checkedAt: observation, windows: [window] },
    });
    const other = provider("other", "claudeAgent", {
      usageLimits: { checkedAt: observation, windows: [{ ...window, usedPercent: 30 }] },
    });
    expect(providerStripWindows(active, [active, other], [], now)[0]?.forecast?.gapPoints).toBe(15);
  });
  it("omits stale, too early, reset, full and incomplete samples", () => {
    for (const sample of [
      undefined,
      "unknown",
      new Date(now - 31 * minute).toISOString(),
      new Date(now + 2 * minute).toISOString(),
    ]) {
      expect(quotaForecast(report, sample, now)).toBeNull();
    }
    for (const override of [
      { resetsAt: "invalid" },
      { resetsAt: observation },
      { resetsAt: new Date(now + 299 * minute).toISOString() },
      { windowDurationMins: 0 },
      { windowDurationMins: undefined },
      { usedPercent: 0 },
      { usedPercent: 100 },
    ])
      expect(quotaForecast({ ...report, ...override }, observation, now)).toBeNull();
  });
});

describe("providerStripWindows", () => {
  it("reads the instance's own windows as the thread details card does", () => {
    const codex = provider("codex", "codex", {
      usageLimits: {
        checkedAt,
        windows: [
          window("session", "session", 34),
          window("weekly", "weekly", 92, "2026-12-12T09:00:00.000Z"),
        ],
      },
    });
    expect(providerStripWindows(codex, [codex], [], now)).toEqual([
      { key: "session", label: "session", kind: "session", left: 66, resetsAt: null },
      {
        key: "weekly",
        label: "weekly",
        kind: "weekly",
        left: 8,
        resetsAt: "2026-12-12T09:00:00.000Z",
      },
    ]);
  });

  it("has no windows for a provider that reports no limits", () => {
    const local = provider("ollama", "ollama");
    const unsupported = provider("opencode", "opencode", {
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
    });
    const needsAccess = provider("claudeAgent", "claudeAgent", {
      usageLimits: { checkedAt, windows: [], needsUsageAccess: true },
    });
    for (const entry of [local, unsupported, needsAccess]) {
      expect(providerStripWindows(entry, [entry], [], now)).toEqual([]);
    }
  });
});

describe("pickStripWindows", () => {
  const strip = (key: string, kind: StripWindow["kind"], left: number): StripWindow => ({
    key,
    label: key,
    kind,
    left,
    resetsAt: null,
  });

  it("keeps up to two windows, session and weekly first, in the app's order", () => {
    const windows = [
      strip("monthly", "monthly", 80),
      strip("session", "session", 70),
      strip("weekly", "weekly", 60),
    ];
    expect(pickStripWindows(windows)).toEqual({ shown: windows.slice(1), hidden: 1 });
    expect(pickStripWindows(windows.slice(0, 2))).toEqual({
      shown: windows.slice(0, 2),
      hidden: 0,
    });
  });

  it("never hides a window near its limit behind a roomier one", () => {
    const windows = [
      strip("session", "session", 70),
      strip("weekly", "weekly", 60),
      strip("opus", "weekly", 5),
    ];
    expect(pickStripWindows(windows).shown.map((entry) => entry.key)).toEqual(["weekly", "opus"]);
  });
});
