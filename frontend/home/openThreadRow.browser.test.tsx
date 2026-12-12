import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import appCss from "../../index.css?inline";

import { render } from "../../../test/render";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useThreadRouteTarget } from "../../hooks/useThreadRouteTarget";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { makeThreadFixture } from "../../test-fixtures";
import { applyThemeCss } from "../../themeCss";
import type { Project } from "../../types";
import Sidebar from "../Sidebar";
import { SidebarProvider } from "../ui/sidebar";

vi.mock("../../state/entities", { spy: true });
vi.mock("../../hooks/useHandleNewThread", { spy: true });
vi.mock("../../hooks/useThreadRouteTarget", { spy: true });
vi.mock("../sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const environmentId = EnvironmentId.make("local");
const web: Project = {
  id: ProjectId.make("web"),
  environmentId,
  title: "web",
  workspaceRoot: "/projects/web",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
};
const startedAt = "2026-12-10T10:00:00.000Z";

function runningShell(id: string, groupId?: string): EnvironmentThreadShell {
  const runId = RunId.make(`run-${id}`);
  return {
    ...makeThreadFixture({
      environmentId,
      id: ThreadId.make(id),
      projectId: web.id,
      title: id,
      ...(groupId ? { group: { id: groupId, name: groupId } } : {}),
    }),
    createdAt: startedAt,
    latestUserAuthoredMessageAt: startedAt,
    runtime: {
      status: "running",
      activeRunId: runId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
      updatedAt: startedAt,
    },
    latestRun: {
      runId,
      status: "running",
      requestedAt: startedAt,
      startedAt,
      completedAt: null,
      assistantMessageId: null,
    },
  };
}
const open = runningShell("open");
const elsewhere = runningShell("elsewhere");
const rowOf = (thread: EnvironmentThreadShell) => {
  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const row = document.querySelector<HTMLElement>(`[data-sidebar-row="${key}"]`);
  if (row === null) throw new Error(`no sidebar row for ${thread.id}`);
  return row;
};
// The outline is a child element; which kind says whether it marks a thread or a group.
const openMark = (element: Element) =>
  element.querySelector<HTMLElement>(":scope > [data-home-row-open]")?.dataset.homeRowOpen ?? null;
const headingOf = (groupId: string) => {
  const heading = document.querySelector(`button[data-sidebar-row="group:active:${groupId}"]`);
  if (heading === null) throw new Error(`no heading for group ${groupId}`);
  return heading;
};
const COLLAPSED_GROUPS_KEY = "t3code:sidebar:collapsed-groups";

async function renderSidebar(threads: EnvironmentThreadShell[], opened: EnvironmentThreadShell) {
  const routeThreadRef = scopeThreadRef(opened.environmentId, opened.id);
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn(),
    routeDraftId: null,
    routeThreadRef,
  });
  return render(
    <SidebarProvider>
      <div className="flex h-[420px] w-72 min-w-0 flex-col overflow-hidden">
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </div>
    </SidebarProvider>,
  );
}

describe("The open thread's row among running rows", () => {
  it("is the only one outlined and the only one without the sweep", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });
    await using screen = await renderSidebar([open, elsewhere], open);
    await expect.element(screen.getByText("elsewhere").first()).toBeInTheDocument();

    const openRow = rowOf(open);
    const otherRow = rowOf(elsewhere);
    // Both are running: each keeps the blue status bar.
    expect(openRow.querySelector('[data-home-row-edge="working"]')).not.toBeNull();
    expect(otherRow.querySelector('[data-home-row-edge="working"]')).not.toBeNull();

    expect(openRow.getAttribute("aria-current")).toBe("page");
    expect(otherRow.getAttribute("aria-current")).toBeNull();
    expect(openMark(openRow)).toBe("thread");
    expect(openMark(otherRow)).toBeNull();
    expect(openRow.querySelector("[data-home-row-sweep]")).toBeNull();
    expect(otherRow.querySelector("[data-home-row-sweep]")).not.toBeNull();
  });
});

// regression: a theme's own rule for the open row replaced its shadow, and the outline was a ring
describe("The open row's outline under a theme that restyles the open row", () => {
  it("is still drawn", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });
    applyThemeCss("[data-thread-item] [aria-current=page]{background:none;box-shadow:none}");
    stack.defer(() => applyThemeCss(undefined));
    await using screen = await renderSidebar([open, elsewhere], open);
    await expect.element(screen.getByText("elsewhere").first()).toBeInTheDocument();

    const row = rowOf(open);
    expect(getComputedStyle(row).boxShadow, "the theme rule did not reach the row").toBe("none");
    const mark = row.querySelector(":scope > [data-home-row-open]");
    expect(mark).not.toBeNull();
    const drawn = getComputedStyle(mark!);
    expect([drawn.borderTopStyle, drawn.borderTopWidth]).toEqual(["solid", "2px"]);
    const box = mark!.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([rowBox.width, rowBox.height]);
  });
});

describe("The heading of the group that holds the open thread", () => {
  const here = [runningShell("here-open", "here"), runningShell("here-other", "here")];
  const away = [runningShell("away-1", "away"), runningShell("away-2", "away")];

  async function headings(collapsedGroups: readonly string[]) {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });
    const previous = window.localStorage.getItem(COLLAPSED_GROUPS_KEY);
    stack.defer(() =>
      previous === null
        ? window.localStorage.removeItem(COLLAPSED_GROUPS_KEY)
        : window.localStorage.setItem(COLLAPSED_GROUPS_KEY, previous),
    );
    window.localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(collapsedGroups));
    await using screen = await renderSidebar([...here, ...away], here[0]!);
    await expect.element(screen.getByText("here-open").first()).toBeInTheDocument();
    return {
      here: openMark(headingOf("here")),
      away: openMark(headingOf("away")),
      hereCollapsed: headingOf("here").getAttribute("aria-expanded") === "false",
      openRow: openMark(rowOf(here[0]!)),
    };
  }

  it("is outlined while collapsed, and only that heading", async () => {
    expect(await headings(["here", "away"])).toEqual({
      here: "group",
      away: null,
      hereCollapsed: true,
      // The collapsed group still lists the open thread's own row.
      openRow: "thread",
    });
  });

  it("is plain while expanded: the open row inside carries the outline", async () => {
    expect(await headings(["away"])).toEqual({
      here: null,
      away: null,
      hereCollapsed: false,
      openRow: "thread",
    });
  });
});
