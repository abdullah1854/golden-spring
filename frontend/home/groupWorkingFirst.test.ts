import { describe, expect, it } from "vite-plus/test";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { makeThreadFixture } from "../../test-fixtures";
import {
  planSidebarGroupMove,
  planSidebarThreadDrop,
  resolveSidebarDropTarget,
  type SidebarListItem,
} from "../Sidebar.logic";
import {
  inSavedOrder,
  keepSavedGroupOrder,
  listGroupsRecentFirst,
  listGroupsWorkingFirst,
  workingFirstWithinGroups,
} from "./groupWorkingFirst";

const environmentId = EnvironmentId.make("local");
const G = { id: "G", name: "Release" };
const H = { id: "H", name: "Docs" };
const row = (id: string, group?: { id: string }) => ({
  environmentId,
  id: ThreadId.make(id),
  ...(group ? { group } : {}),
});
const key = (id: string) => scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(id)));
const ids = (threads: readonly { id: string }[]) => threads.map((thread) => thread.id);
const workingIn =
  (...working: string[]) =>
  (thread: { id: string }) =>
    working.includes(thread.id);

// A group of six in join order, the 4th and 6th running, between two ungrouped threads.
const listedAsSaved = [
  row("u1"),
  ...["g1", "g2", "g3", "g4", "g5", "g6"].map((id) => row(id, G)),
  row("h1", H),
  row("h2", H),
  row("u2"),
];
const running = workingIn("g4", "g6");

describe("workingFirstWithinGroups", () => {
  it("lists a group's working threads first and keeps every other order", () => {
    expect(ids(workingFirstWithinGroups(listedAsSaved, running))).toEqual([
      "u1",
      "g4",
      "g6",
      "g1",
      "g2",
      "g3",
      "g5",
      "h1",
      "h2",
      "u2",
    ]);
  });

  it("returns the same list when no group changes", () => {
    for (const isWorking of [workingIn(), workingIn("g1", "g2"), workingIn("u1", "h1", "h2")]) {
      expect(workingFirstWithinGroups(listedAsSaved, isWorking)).toBe(listedAsSaved);
    }
  });

  it("fills the places a group's threads already hold", () => {
    const scattered = [row("g1", G), row("u1"), row("g2", G), row("g3", G)];
    expect(ids(workingFirstWithinGroups(scattered, workingIn("g3")))).toEqual([
      "g3",
      "u1",
      "g1",
      "g2",
    ]);
  });

  it("uses the app's working state: a run, or background work the thread waits on", () => {
    const thread = (id: string, state: Parameters<typeof makeThreadFixture>[0]) =>
      makeThreadFixture({ environmentId, id: ThreadId.make(id), group: G, ...state });
    const run = (id: string, status: "running" | "completed") => ({
      runtime: {
        status: status === "running" ? ("running" as const) : ("idle" as const),
        activeRunId: status === "running" ? RunId.make(id) : null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make(id),
        status,
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: status === "running" ? null : "2026-06-20T00:04:00.000Z",
        assistantMessageId: null,
      },
    });
    const threads = [
      thread("done", {}),
      thread("asks", { ...run("asks", "running"), hasPendingUserInput: true }),
      // Background work parks a finished run at "idle", and the app still counts it as working.
      thread("subagents", run("subagents", "completed")),
      thread("runs", run("runs", "running")),
    ];
    expect(ids(workingFirstWithinGroups(threads, isThreadWorking))).toEqual([
      "subagents",
      "runs",
      "done",
      "asks",
    ]);
  });
});

describe("listGroupsRecentFirst", () => {
  const at = (minute: number) => `2026-12-10T10:${String(minute).padStart(2, "0")}:00.000Z`;
  // Join order a, b, c, d. The owner last wrote in c, then a, then d; never in b since creating it.
  const sent = (id: string, created: number, wrote: number | null) => ({
    ...row(id, G),
    createdAt: at(created),
    latestUserAuthoredMessageAt: wrote === null ? null : at(wrote),
    latestRun: null,
  });
  const group = [sent("a", 1, 40), sent("b", 2, null), sent("c", 3, 55), sent("d", 4, 30)];

  it("lists the thread the owner used last first, then the rest by their latest message", () => {
    const result = listGroupsRecentFirst(
      { pinnedThreads: [], activeThreads: group, isWorking: () => false },
      true,
    );
    expect(ids(result.activeThreads)).toEqual(["c", "a", "d", "b"]);
  });

  it("keeps working threads above idle ones, each half by latest message", () => {
    const result = listGroupsRecentFirst(
      { pinnedThreads: [], activeThreads: group, isWorking: workingIn("d", "b") },
      true,
    );
    expect(ids(result.activeThreads)).toEqual(["d", "b", "c", "a"]);
  });

  it("records the saved order of a group it moved, and nothing for one already in order", () => {
    const moved = listGroupsRecentFirst(
      { pinnedThreads: [], activeThreads: group, isWorking: () => false },
      true,
    );
    expect(moved.reorderedGroups.get("G")).toEqual({
      section: "active",
      saved: ["a", "b", "c", "d"].map(key),
      listedFirst: key("c"),
    });
    const inOrder = [sent("a", 1, 50), sent("b", 2, 40), sent("c", 3, 30)];
    const same = listGroupsRecentFirst(
      { pinnedThreads: [], activeThreads: inOrder, isWorking: () => false },
      true,
    );
    expect(same.activeThreads).toBe(inOrder);
    expect(same.reorderedGroups.size).toBe(0);
  });

  it("lists pinned threads above the rest, each block working first and then most recent", () => {
    // A group pulled into Pinned because some members are pinned. Join order a..f.
    const pinned = (thread: ReturnType<typeof sent>, at: string | null) => ({
      ...thread,
      pinnedAt: at,
    });
    const mixed = [
      pinned(sent("a", 1, 10), null), // idle, used long ago
      pinned(sent("b", 2, 20), "2026-12-01T00:00:00.000Z"), // pinned, idle, older
      pinned(sent("c", 3, 50), null), // idle, used last
      pinned(sent("d", 4, 30), "2026-12-02T00:00:00.000Z"), // pinned, idle, newer
      pinned(sent("e", 5, 5), "2026-12-03T00:00:00.000Z"), // pinned, working
      pinned(sent("f", 6, 40), null), // working, not pinned
    ];
    const result = listGroupsRecentFirst(
      { pinnedThreads: mixed, activeThreads: [], isWorking: workingIn("e", "f") },
      true,
    );
    expect(ids(result.pinnedThreads)).toEqual(["e", "d", "b", "f", "c", "a"]);
    expect(result.reorderedGroups.get("G")?.section).toBe("pinned");
  });

  it("keeps the plain working-then-recent order when nothing in the group is pinned", () => {
    const none = group.map((thread) => ({ ...thread, pinnedAt: null }));
    const result = listGroupsRecentFirst(
      { pinnedThreads: [], activeThreads: none, isWorking: workingIn("d") },
      true,
    );
    expect(ids(result.activeThreads)).toEqual(["d", "c", "a", "b"]);
  });

  it("leaves ungrouped threads where they are", () => {
    const loose = {
      ...row("u"),
      createdAt: at(59),
      latestUserAuthoredMessageAt: at(59),
      latestRun: null,
    };
    const result = listGroupsRecentFirst(
      {
        pinnedThreads: [],
        activeThreads: [...group.slice(0, 2), loose, ...group.slice(2)],
        isWorking: () => false,
      },
      true,
    );
    expect(ids(result.activeThreads)).toEqual(["c", "a", "u", "d", "b"]);
  });
});

describe("listGroupsWorkingFirst", () => {
  it("reorders Pinned and Active and records each moved group's saved order", () => {
    const pinned = [row("p1", H), row("p2", H)];
    const result = listGroupsWorkingFirst(
      {
        pinnedThreads: pinned,
        activeThreads: listedAsSaved,
        isWorking: workingIn("g4", "g6", "p2"),
      },
      true,
    );
    expect(ids(result.pinnedThreads)).toEqual(["p2", "p1"]);
    expect(ids(result.activeThreads).slice(1, 7)).toEqual(["g4", "g6", "g1", "g2", "g3", "g5"]);
    expect(result.reorderedGroups.get("G")).toEqual({
      section: "active",
      saved: ["g1", "g2", "g3", "g4", "g5", "g6"].map(key),
      listedFirst: key("g4"),
    });
    expect(result.reorderedGroups.get("H")?.section).toBe("pinned");
  });

  it("leaves Active alone while it lists project folders, and shares one empty record", () => {
    const listed = { pinnedThreads: [], activeThreads: listedAsSaved, isWorking: running };
    const folders = listGroupsWorkingFirst(listed, false);
    expect(folders.activeThreads).toBe(listedAsSaved);
    expect(folders.reorderedGroups.size).toBe(0);
    expect(
      listGroupsWorkingFirst({ ...listed, isWorking: workingIn() }, true).reorderedGroups,
    ).toBe(folders.reorderedGroups);
  });
});

// The Active section as the sidebar lists it: heading, then the group's working threads first.
const { activeThreads: listed, reorderedGroups } = listGroupsWorkingFirst(
  {
    pinnedThreads: [],
    activeThreads: listedAsSaved.slice(0, 7).concat(row("u2")),
    isWorking: running,
  },
  true,
);
const items: SidebarListItem[] = [
  { kind: "marker", marker: "pinned-header" },
  { kind: "marker", marker: "pinned-divider" },
  { kind: "marker", marker: "active-placeholder" },
  ...listed.flatMap((thread): SidebarListItem[] => {
    const item = { kind: "thread", key: key(thread.id), section: "active" } as const;
    if (!thread.group) return [item];
    return [
      ...(thread.id === "g4"
        ? [{ kind: "group", key: "group:active:G", section: "active", group: "G" } as const]
        : []),
      { ...item, group: "G" },
    ];
  }),
  { kind: "marker", marker: "settled-header" },
  { kind: "marker", marker: "settled-placeholder" },
];
// Saved keys: the group holds its place at g1's key.
const keysById = new Map(
  Object.entries({ u1: "b", g1: "d", g2: "f", g3: "h", g4: "j", g5: "l", g6: "n", u2: "t" }).map(
    ([id, orderKey]) => [key(id), orderKey],
  ),
);

describe("keepSavedGroupOrder", () => {
  it("bounds a drop above a reordered group by the thread that holds its place", () => {
    const target = resolveSidebarDropTarget(items, key("u2"), "group:active:G");
    expect(target?.bounds).toEqual({ before: key("u1"), after: key("g4") });
    const kept = keepSavedGroupOrder(target, key("u2"), reorderedGroups);
    expect(kept?.bounds).toEqual({ before: key("u1"), after: key("g1") });
    const plan = planSidebarThreadDrop({
      activeKey: key("u2"),
      activeSection: "active",
      target: kept!,
      pinnedOrder: [],
      pinnedKeysById: new Map(),
      reorderableKeys: new Set(keysById.keys()),
      activeOrder: listed.map((thread) => key(thread.id)),
      activeKeysById: keysById,
    });
    // Below g1's "d" the thread lists above the group, where it was dropped.
    expect(plan).toMatchObject({ kind: "move-active", assignments: [{ orderKey: "c" }] });
  });

  it("moves a reordered group with its threads' keys in saved order", () => {
    const target = keepSavedGroupOrder(
      resolveSidebarDropTarget(items, "group:active:G", key("u2")),
      null,
      reorderedGroups,
    );
    const members = inSavedOrder(
      listed.filter((thread) => thread.group),
      reorderedGroups,
    );
    expect(ids(members)).toEqual(["g1", "g2", "g3", "g4", "g5", "g6"]);
    const assignments = planSidebarGroupMove({
      members: members.map((thread) => key(thread.id)),
      target: target!,
      keysById,
      reorderableKeys: new Set(keysById.keys()),
    });
    expect(assignments?.map(({ id }) => id)).toEqual(members.map((thread) => key(thread.id)));
    const written = assignments!.map(({ orderKey }) => orderKey);
    expect(written).toEqual(written.toSorted());
    expect(written[0]! > "t").toBe(true);
  });

  it("refuses drops whose keys would come from a reordered group's rows", () => {
    // Into the group, between g1 and g2.
    expect(resolveSidebarDropTarget(items, key("u2"), key("g1"))?.group).toBe("G");
    expect(
      keepSavedGroupOrder(
        resolveSidebarDropTarget(items, key("u2"), key("g1")),
        key("u2"),
        reorderedGroups,
      ),
    ).toBeNull();
    // A working thread out of the group, or a thread within it.
    for (const [dragged, over] of [
      ["g4", key("u1")],
      ["g1", key("g3")],
    ] as const) {
      expect(resolveSidebarDropTarget(items, key(dragged), over)).not.toBeNull();
      expect(
        keepSavedGroupOrder(
          resolveSidebarDropTarget(items, key(dragged), over),
          key(dragged),
          reorderedGroups,
        ),
      ).toBeNull();
    }
  });

  it("lets a reordered group's thread settle, and changes nothing while no group is reordered", () => {
    const settle = resolveSidebarDropTarget(items, key("g4"), "sidebar-marker-settled-placeholder");
    expect(settle?.section).toBe("settled");
    expect(keepSavedGroupOrder(settle, key("g4"), reorderedGroups)).toBe(settle);
    const target = resolveSidebarDropTarget(items, key("u2"), key("g1"));
    expect(keepSavedGroupOrder(target, key("u2"), new Map())).toBe(target);
  });
});

describe("inSavedOrder", () => {
  it("returns a group listed in saved order as it is", () => {
    const members = listedAsSaved.filter((thread) => thread.group === H);
    expect(inSavedOrder(members, reorderedGroups)).toBe(members);
  });
});
