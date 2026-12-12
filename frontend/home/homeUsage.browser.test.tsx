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
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useQuietThreadShells,
} from "../../state/entities";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { applyThemeCss } from "../../themeCss";
import type { Project } from "../../types";
import { SidebarProvider } from "../ui/sidebar";
import { readAutoFileEnabled, saveAutoFileEnabled } from "./homePreferences";
import { HomePage } from "./HomePage";

vi.mock("../../state/entities", { spy: true });
vi.mock("../../state/usage", { spy: true });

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

  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    makeThread("t-peak", "Shipped quarterly analytics dashboard", peakDate),
  ]);
  vi.mocked(useAllEnvironmentShellsBootstrapped).mockReturnValue(true);
  vi.mocked(useUsage).mockReturnValue({
    merged: {} as ReturnType<typeof useUsage>["merged"],
    environments: [env],
    selectedEnvironments: [env],
    isPending: false,
    shown: {
      window: {
        sinceDay: UsageDay.make("2025-12-01"),
        untilDay: UsageDay.make(today),
        timeZone: "Asia/Taipei",
        resolution: "day",
      },
      merged: {} as ReturnType<typeof useUsage>["merged"],
      environments: [env],
    },
    isPartial: false,
    refresh: vi.fn(async () => {}),
  });

  await using screen = await render(
    <SidebarProvider>
      <HomePage projectKey={undefined} onSelectProject={() => {}} />
    </SidebarProvider>,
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

  // useUsage compares its input window by reference during render, so the object must stay stable.
  const passedWindows = vi.mocked(useUsage).mock.calls.map(([input]) => input);
  expect(passedWindows.length).toBeGreaterThanOrEqual(2);
  expect(new Set(passedWindows).size).toBe(1);

  // Switch back to Home tab
  document.querySelector<HTMLButtonElement>('[data-home-tab="home"]')!.click();
  await expect.element(screen.getByRole("heading", { name: /Good / })).toBeInTheDocument();
});
