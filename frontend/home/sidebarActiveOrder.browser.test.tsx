import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { makeThreadFixture } from "../../test-fixtures";
import type { Project } from "../../types";
import Sidebar from "../Sidebar";
import { SidebarProvider } from "../ui/sidebar";

vi.mock("../../state/entities", { spy: true });
vi.mock("../../hooks/useHandleNewThread", { spy: true });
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
const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 10, minute)).toISOString();

// A thread started at `started` whose run ended at `ended`, last opened at `visited`.
function shell(
  id: string,
  started: number,
  ended: number,
  visited: number,
): EnvironmentThreadShell {
  return {
    ...makeThreadFixture({ environmentId, id: ThreadId.make(id), projectId: web.id, title: id }),
    createdAt: at(started),
    latestRun: {
      runId: RunId.make(`run-${id}`),
      status: "completed",
      requestedAt: at(ended),
      startedAt: at(ended),
      completedAt: at(ended),
      assistantMessageId: null,
    },
    lastVisitedAt: at(visited),
  };
}
const fresh = shell("fresh", 30, 31, 32);
// Older, and its last run finished after the owner last looked.
const unseen = shell("unseen", 0, 5, 1);
const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

async function listedActiveOrder(workingShelfEnabled: boolean) {
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarWorkingShelfEnabled: workingShelfEnabled,
  });
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue([fresh, unseen]);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn(),
    routeDraftId: null,
    routeThreadRef: null,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("unseen").first()).toBeInTheDocument();
  return [...document.querySelectorAll<HTMLElement>("li[data-thread-item]")].map(
    (row) => row.dataset.threadItem,
  );
}

describe("Active order in the sidebar", () => {
  it("lists the unread thread first with the Working shelf on", async () => {
    expect(await listedActiveOrder(true)).toEqual([keyOf(unseen), keyOf(fresh)]);
  });

  it("keeps the saved order with the Working shelf off", async () => {
    expect(await listedActiveOrder(false)).toEqual([keyOf(fresh), keyOf(unseen)]);
  });
});
