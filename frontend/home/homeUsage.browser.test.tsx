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
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { expect, it, vi } from "vite-plus/test";

import appCss from "../../index.css?inline";
import { render } from "../../../test/render";
import { RegistryContext } from "@effect/atom-react";
import { homeTestRegistry } from "./homeTestRegistry";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { applyThemeCss } from "../../themeCss";
import type { Project } from "../../types";
import { SidebarProvider } from "../ui/sidebar";
import { HomePage } from "./HomePage";
import { autoFileSince, readAutoFileEnabled, saveAutoFileEnabled } from "./homePreferences";

const ENV_ID = EnvironmentId.make("local");
const web: Project = {
  id: ProjectId.make("web"),
  environmentId: ENV_ID,
  title: "Orbit",
  workspaceRoot: "/projects/orbit",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
};

function makeBucket(
  day: string,
  provider: "claude" | "codex" | "antigravity",
  model: string,
  totalInput: number,
  output: number,
  costUsd: number,
  cacheSavingsUsd: number,
  records: number,
): UsageBucket {
  const cached = Math.round(totalInput * 0.8);
  const uncached = totalInput - cached;
  return {
    day: UsageDay.make(day),
    provider,
    model,
    totals: {
      uncachedInputTokens: uncached,
      cachedInputTokens: cached,
      cacheCreationTokens: 0,
      outputTokens: output,
      reasoningTokens: Math.round(output * 0.2),
    },
    costUsd,
    cacheSavingsUsd,
    costSource: "modelPriced",
    records,
    unpricedRecords: 0,
    sessions: 2,
  };
}

function makeThread(id: string, title: string, at: Date): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    id: ThreadId.make(id),
    projectId: web.id,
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
    itemCount: 4,
    visibleItemCount: 4,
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
  } as unknown as EnvironmentThreadShell;
}

function makeUsageEnv(buckets: readonly UsageBucket[], untilDay: string): EnvironmentUsageStatus {
  const providers = [...new Set(buckets.map((b) => b.provider))];
  const summary: UsageSummary = {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: `${untilDay}T10:00:00.000Z`,
    timeZone: "Asia/Taipei",
    sinceDay: UsageDay.make("2025-12-01"),
    untilDay: UsageDay.make(untilDay),
    buckets: [...buckets],
    sources: providers.map((provider) => ({
      fingerprint: {
        hostId: "laptop",
        provider,
        resolvedHomePath: `/example/home/.${provider}`,
        volumeId: "1:1",
      },
      status: "ok" as const,
      scannedFiles: 12,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: 30,
      message: null,
    })),
    pricing: {
      status: "fresh",
      source: "litellm",
      fetchedAt: `${untilDay}T00:00:00Z`,
      knownModels: 50,
    },
    scanDurationMs: 14,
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

const FIXED_NOW = new Date(2026, 11, 11, 12, 0, 0);

function fixedIsoDay(daysDelta: number): string {
  const date = new Date(FIXED_NOW);
  date.setDate(date.getDate() + daysDelta);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

it("requires explicit opt-in for automatic server-side grouping", () => {
  localStorage.setItem("t3code:home:auto-file-off:v1", "0");
  expect(readAutoFileEnabled()).toBe(false);
  saveAutoFileEnabled(true);
  expect(readAutoFileEnabled()).toBe(true);
  saveAutoFileEnabled(false);
  expect(readAutoFileEnabled()).toBe(false);
});

it("does not backfill existing threads on a new device, even after a refresh", () => {
  const now = FIXED_NOW.getTime();
  expect(autoFileSince(now)).toBe(now);
  expect(autoFileSince(now + 60_000)).toBe(now);
  localStorage.removeItem("golden-spring:auto-file-since:v1");
  localStorage.setItem("t3code:home:auto-filed-threads:v1", '["seen"]');
  expect(autoFileSince(now)).toBe(0);
  localStorage.removeItem("t3code:home:auto-filed-threads:v1");
});

it("switches to Usage tab on Home, renders heatmap, and updates day details on cell click", async () => {
  using stack = new DisposableStack();
  vi.setSystemTime(FIXED_NOW);
  stack.defer(() => vi.useRealTimers());
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  document.documentElement.classList.add("dark");
  stack.defer(() => document.documentElement.classList.remove("dark"));
  applyThemeCss(
    "[data-slot=sidebar-inset],[data-slot=sidebar-inset]>div{background:rgba(0,0,0,0)}",
  );
  stack.defer(() => applyThemeCss(undefined));

  const today = fixedIsoDay(0);
  const yesterday = fixedIsoDay(-1);
  const idleDay = fixedIsoDay(-2);
  const peakDay = fixedIsoDay(-4);

  const buckets = [
    makeBucket(peakDay, "claude", "claude-opus-4-6", 8_000_000, 400_000, 62.5, 48.0, 42),
    makeBucket(peakDay, "codex", "gpt-5.4", 2_000_000, 100_000, 14.0, 9.5, 18),
    makeBucket(yesterday, "antigravity", "gemini-4-neon", 1_500_000, 120_000, 9.2, 6.1, 15),
    makeBucket(today, "claude", "claude-sonnet-4-6", 900_000, 80_000, 5.4, 3.8, 11),
  ];
  const env = makeUsageEnv(buckets, today);

  const peakDateParts = peakDay.split("-").map(Number);
  const peakDate = new Date(peakDateParts[0]!, peakDateParts[1]! - 1, peakDateParts[2]!, 14, 0, 0);

  const registry = homeTestRegistry(
    stack,
    web,
    [makeThread("t-peak", "Shipped quarterly analytics dashboard", peakDate)],
    env,
  );
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <SidebarProvider>
        <HomePage projectKey={undefined} onSelectProject={() => {}} />
      </SidebarProvider>
    </RegistryContext.Provider>,
    { router: "/" },
  );

  // Switch from Home to Usage tab
  const usageTab = document.querySelector<HTMLButtonElement>('[data-home-tab="usage"]')!;
  expect(usageTab).not.toBeNull();
  usageTab.click();

  await expect.element(screen.getByRole("heading", { name: "AI Usage" })).toBeInTheDocument();

  // Backing remains present on the Usage page
  expect(document.querySelector("[data-home-backing]")).not.toBeNull();

  // Click the peak day cell in the heatmap
  const peakCell = document.querySelector<HTMLElement>(`[data-heatmap-day="${peakDay}"]`)!;
  expect(peakCell).not.toBeNull();
  peakCell.click();

  await expect
    .element(screen.getByText("Shipped quarterly analytics dashboard"))
    .toBeInTheDocument();
  expect(document.querySelector(`[data-usage-day-detail="${peakDay}"]`)).not.toBeNull();
  expect(peakCell.getAttribute("aria-selected")).toBe("true");
  expect(document.querySelector("[data-usage-selected-ring]")).not.toBeNull();

  // Click an idle day and verify empty state + jump button
  const idleCell = document.querySelector<HTMLElement>(`[data-heatmap-day="${idleDay}"]`)!;
  idleCell.click();
  await expect.element(screen.getByText(/No recorded AI usage on/)).toBeInTheDocument();

  // The real useUsage hook has now answered and re-rendered twice. An unstable
  // window makes that render loop until React aborts instead of showing this day.
  expect(document.querySelector('[data-usage-day-detail="' + idleDay + '"]')).not.toBeNull();

  // Switch back to Home tab
  document.querySelector<HTMLButtonElement>('[data-home-tab="home"]')!.click();
  await expect.element(screen.getByRole("heading", { name: /Good / })).toBeInTheDocument();
});

it("uses exact short windows and keeps day navigation, provider and cost filters in sync", async () => {
  using stack = new DisposableStack();
  vi.setSystemTime(FIXED_NOW);
  stack.defer(() => vi.useRealTimers());
  const today = fixedIsoDay(0);
  const yesterday = fixedIsoDay(-1);
  const buckets = [
    makeBucket(fixedIsoDay(-30), "codex", "outside-month", 100, 10, 100, 0, 1),
    makeBucket(fixedIsoDay(-29), "codex", "month-start", 100, 10, 30, 0, 1),
    makeBucket(fixedIsoDay(-7), "codex", "outside-week", 100, 10, 8, 0, 1),
    makeBucket(fixedIsoDay(-6), "codex", "week-start", 100, 10, 7, 0, 1),
    makeBucket(yesterday, "codex", "yesterday-only", 200, 20, 2, 0, 2),
    makeBucket(today, "claude", "today-only", 300, 30, 1, 0, 3),
  ];
  const registry = homeTestRegistry(stack, web, [], makeUsageEnv(buckets, today));
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <SidebarProvider>
        <HomePage projectKey={undefined} tab="usage" onSelectProject={() => {}} />
      </SidebarProvider>
    </RegistryContext.Provider>,
    { router: "/" },
  );
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  const days = () =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-home-usage] [data-heatmap-day]"));
  const day = () => document.querySelector<HTMLElement>("[data-usage-day-detail]")!;
  const summary = () => document.querySelector('[aria-label="Usage summary"]')!.textContent;
  await expect.element(button("1Y")).toHaveAttribute("aria-pressed", "true");
  await button("1M").click();
  await expect.element(button("1M")).toHaveAttribute("aria-pressed", "true");
  expect(days()).toHaveLength(30);
  expect(days()[0]?.dataset.heatmapDay).toBe(fixedIsoDay(-29));
  expect(summary()).toContain("$48.00");
  await button("1W").click();
  await expect.element(button("1W")).toHaveAttribute("aria-pressed", "true");
  expect(days()).toHaveLength(7);
  expect(days()[0]?.dataset.heatmapDay).toBe(fixedIsoDay(-6));
  expect(days().at(-1)?.dataset.heatmapDay).toBe(today);
  expect(summary()).toContain("$10.00");
  await button("Est. Cost").click();
  days()[0]!.click();
  await vi.waitFor(() => expect(day().dataset.usageDayDetail).toBe(fixedIsoDay(-6)));
  expect(day().textContent).toContain("week-start");
  days()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await vi.waitFor(() => expect(day().dataset.usageDayDetail).toBe(fixedIsoDay(-5)));
  expect(document.activeElement).toBe(days()[1]);

  await button("1D").click();
  await expect.element(button("1D")).toHaveAttribute("aria-pressed", "true");
  expect(day().dataset.usageDayDetail).toBe(today);
  expect(day().textContent).toContain("today-only");
  expect(day().textContent).not.toContain("yesterday-only");
  expect(day().textContent).toContain("$1.00");
  await expect.element(button("Next day")).toBeDisabled();
  await button("Previous day").click();
  expect(day().dataset.usageDayDetail).toBe(yesterday);
  expect(day().textContent).toContain("yesterday-only");
  await button("Previous day").click();
  expect(day().textContent).toContain("No recorded AI usage");
  await button("Today").click();
  expect(day().dataset.usageDayDetail).toBe(today);

  await button("1W").click();
  await button("Codex").click();
  expect(summary()).toContain("$9.00");
  await button("1D").click();
  await expect.element(button("Codex")).toHaveAttribute("aria-pressed", "true");
  expect(day().textContent).toContain("No recorded AI usage");
  await button("All providers").click();
  expect(day().textContent).toContain("today-only");
  await button("3M").click();
  expect(days().length).toBeGreaterThan(80);
  await button("6M").click();
  expect(days().length).toBeGreaterThan(170);
  await button("1Y").click();
  expect(days().length).toBeGreaterThan(350);
  await expect.element(button("Est. Cost")).toHaveAttribute("aria-pressed", "true");
});
