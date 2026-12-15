import { describe, expect, it } from "vite-plus/test";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { makeThreadFixture } from "../../test-fixtures";
import type { Thread } from "../../types";
import { activeOrderKeyAt } from "@t3tools/client-runtime/state/thread-sort";
import {
  planSidebarThreadDrop,
  resolveSidebarDropTarget,
  type SidebarListItem,
  type SidebarSection,
} from "../Sidebar.logic";
import {
  guardActiveOrderDrop,
  listActiveTopLevel,
  orderActiveTopLevel,
  topActiveThreadKey,
} from "./sidebarActiveOrder";

const environmentId = EnvironmentId.make("local");
const providerInstanceId = ProviderInstanceId.make("codex");
const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 10, minute)).toISOString();
const ids = (threads: readonly { id: string }[]) => threads.map((thread) => thread.id);
const group = (id: string) => ({ id, name: `Group ${id}` });

type State = "quiet" | "working" | "done-unseen" | "attention" | "failed";

// A thread whose last activity was at `minute`, in the given state.
function thread(id: string, minute: number, state: State = "quiet", inGroup?: string): Thread {
  const base = makeThreadFixture({
    environmentId,
    id: ThreadId.make(id),
    ...(inGroup ? { group: group(inGroup) } : {}),
  });
  const runtime = (status: "running" | "idle" | "failed") => ({
    status,
    activeRunId: status === "running" ? RunId.make(`run-${id}`) : null,
    providerInstanceId,
    providerName: null,
    lastError: null,
    updatedAt: at(minute),
  });
  const run = {
    runId: RunId.make(`run-${id}`),
    status: "completed" as const,
    requestedAt: at(minute),
    startedAt: at(minute),
    completedAt: at(minute),
    assistantMessageId: null,
  };
  // The owner's latest message started the thread's latest run.
  const created = { ...base, createdAt: at(0), latestUserAuthoredMessageAt: at(minute) };
  switch (state) {
    case "quiet":
      return { ...created, latestRun: run, lastVisitedAt: at(minute + 1) };
    case "working":
      return {
        ...created,
        runtime: runtime("running"),
        latestRun: { ...run, status: "running" as const, completedAt: null },
      };
    case "done-unseen":
      return { ...created, latestRun: run, lastVisitedAt: at(0) };
    case "attention":
      return {
        ...created,
        latestRun: run,
        lastVisitedAt: at(minute + 1),
        hasPendingApprovals: true,
      };
    case "failed":
      return { ...created, runtime: runtime("failed"), latestRun: null, createdAt: at(minute) };
  }
}

const groupIds = (threads: readonly Thread[]) => [
  ...new Set(threads.map((member) => member.group?.id ?? member.id)),
];

describe("orderActiveTopLevel", () => {
  it("lists groups that need the owner first, then working, then finished unread, then quiet", () => {
    const listed = [
      thread("q1", 50, "quiet", "Q"),
      thread("d1", 40, "done-unseen", "D"),
      thread("w1", 30, "working", "W"),
      thread("a1", 10, "attention", "A"),
      thread("f1", 20, "failed", "F"),
    ];
    const ordered = orderActiveTopLevel(listed, { isWorking: isThreadWorking });
    expect(groupIds(ordered)).toEqual(["F", "A", "W", "D", "Q"]);
  });

  it("ranks quiet groups by their newest member and moves each group whole, in its own order", () => {
    const listed = [
      thread("m1", 30, "quiet", "Mid"),
      thread("m2", 31, "quiet", "Mid"),
      thread("u1", 40),
      thread("o1", 5, "quiet", "Old"),
      thread("o2", 55, "quiet", "Old"),
      thread("o3", 1, "quiet", "Old"),
    ];
    const ordered = orderActiveTopLevel(listed, { isWorking: isThreadWorking });
    expect(ids(ordered)).toEqual(["o1", "o2", "o3", "u1", "m1", "m2"]);
  });

  it("returns the same list when nothing moves", () => {
    const listed = [
      thread("w1", 10, "working", "W"),
      thread("q1", 50, "quiet", "Q"),
      thread("q2", 40, "quiet", "Q"),
      thread("u1", 20),
    ];
    expect(orderActiveTopLevel(listed, { isWorking: isThreadWorking })).toBe(listed);
    const single = [thread("u1", 1)];
    expect(orderActiveTopLevel(single, { isWorking: isThreadWorking })).toBe(single);
  });

  it("uses the list's held working state, so a group does not drop between two runs", () => {
    // x1's run just ended and its continuation has not started; the list still holds it working.
    const ended = thread("x1", 10, "done-unseen", "X");
    const listed = [thread("d1", 40, "done-unseen", "D"), ended];
    const held = (member: Thread) => member === ended || isThreadWorking(member);
    expect(groupIds(orderActiveTopLevel(listed, { isWorking: held }))).toEqual(["X", "D"]);
    expect(groupIds(orderActiveTopLevel(listed, { isWorking: isThreadWorking }))).toEqual([
      "D",
      "X",
    ]);
  });

  it("keeps two working groups in place while one's turn ends and continues", () => {
    const x = thread("x1", 10, "working", "X");
    const listed = [thread("y1", 20, "working", "Y"), x];
    expect(groupIds(orderActiveTopLevel(listed, { isWorking: () => true }))).toEqual(["Y", "X"]);
    // x1's turn ends at :30 and the next one starts at :31; the list holds it working throughout.
    const ended = {
      ...x,
      runtime: { ...x.runtime!, status: "idle" as const, activeRunId: null },
      latestRun: { ...x.latestRun!, status: "completed" as const, completedAt: at(30) },
    };
    const continued = {
      ...x,
      latestRun: { ...x.latestRun!, runId: RunId.make("run-x1-next"), requestedAt: at(31) },
    };
    for (const next of [ended, continued]) {
      const ordered = orderActiveTopLevel([listed[0]!, next], { isWorking: () => true });
      expect(groupIds(ordered)).toEqual(["Y", "X"]);
    }
  });

  it("reads the list's working state once per thread", () => {
    const listed = [
      thread("q1", 50, "quiet", "Q"),
      thread("q2", 45, "quiet", "Q"),
      thread("u1", 40, "done-unseen"),
      thread("w1", 30, "working", "W"),
    ];
    const read: string[] = [];
    const isWorking = (member: Thread) => {
      read.push(member.id);
      return isThreadWorking(member);
    };
    orderActiveTopLevel(listed, { isWorking, groupsBeforeLoose: true });
    expect(read.toSorted()).toEqual(["q1", "q2", "u1", "w1"]);
  });

  it("lists every group above the ungrouped threads, each block by urgency then recency", () => {
    const listed = [
      thread("u-new", 59),
      thread("q1", 20, "quiet", "Q"),
      thread("u-unseen", 50, "done-unseen"),
      thread("r1", 30, "quiet", "R"),
      thread("u-old", 5),
      thread("d1", 10, "done-unseen", "D"),
    ];
    const ordered = orderActiveTopLevel(listed, {
      isWorking: isThreadWorking,
      groupsBeforeLoose: true,
    });
    expect(groupIds(ordered)).toEqual(["D", "R", "Q", "u-unseen", "u-new", "u-old"]);
    // Without it, groups and ungrouped threads share one order.
    expect(groupIds(orderActiveTopLevel(listed, { isWorking: isThreadWorking }))).toEqual([
      "u-unseen",
      "D",
      "u-new",
      "R",
      "Q",
      "u-old",
    ]);
  });
});

describe("listActiveTopLevel", () => {
  const listed = [
    thread("u-new", 59),
    thread("q1", 20, "quiet", "Q"),
    thread("d1", 10, "done-unseen", "D"),
  ];
  const list = (input: Partial<Parameters<typeof listActiveTopLevel<Thread>>[1]> = {}) =>
    listActiveTopLevel(listed, {
      folders: false,
      workingShelfEnabled: true,
      holdsDropIntoActive: false,
      isWorking: isThreadWorking,
      ...input,
    });

  it("orders Active with the Working shelf on, groups first", () => {
    const shown = list();
    expect(shown.activeAutoOrdered).toBe(true);
    expect(groupIds(shown.activeThreads)).toEqual(["D", "Q", "u-new"]);
  });

  it("keeps the order it was given with the Working shelf off or in project folders", () => {
    for (const shown of [list({ workingShelfEnabled: false }), list({ folders: true })]) {
      expect(shown.activeAutoOrdered).toBe(false);
      expect(shown.activeThreads).toBe(listed);
    }
  });

  it("holds the list as shown while a drop into Active saves", () => {
    const shown = list({ holdsDropIntoActive: true });
    expect(shown.activeAutoOrdered).toBe(true);
    expect(shown.activeThreads).toBe(listed);
  });
});

const key = (id: string) => scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(id)));
const row = (id: string, section: "pinned" | "active", inGroup?: string): SidebarListItem =>
  inGroup === undefined
    ? { kind: "thread", key: key(id), section }
    : { kind: "thread", key: key(id), section, group: inGroup };
const heading = (id: string, section: "pinned" | "active"): SidebarListItem => ({
  kind: "group",
  key: `group:${section}:${id}`,
  section,
  group: id,
});
// Pinned: group P and a pinned thread. Active: groups G and H precede the two ungrouped threads.
const items: SidebarListItem[] = [
  { kind: "marker", marker: "pinned-header" },
  heading("P", "pinned"),
  row("p1", "pinned", "P"),
  row("p2", "pinned", "P"),
  row("pin", "pinned"),
  { kind: "marker", marker: "pinned-divider" },
  { kind: "marker", marker: "active-placeholder" },
  heading("G", "active"),
  row("g1", "active", "G"),
  row("g2", "active", "G"),
  heading("H", "active"),
  row("h1", "active", "H"),
  row("h2", "active", "H"),
  row("u1", "active"),
  row("u2", "active"),
  { kind: "marker", marker: "settled-header" },
  { kind: "marker", marker: "settled-placeholder" },
];
// What the sidebar passes: the dragged heading or thread, and the section it lists in.
const drop = (dragged: string, over: string, autoOrdered = true) => {
  const target = resolveSidebarDropTarget(items, dragged, over);
  expect(target, `${dragged} over ${over}`).not.toBeNull();
  const source = items.find((item) => item.kind !== "marker" && item.key === dragged);
  if (source === undefined || source.kind === "marker") throw new Error(dragged);
  const own = source.group === undefined ? null : { id: source.group };
  return {
    target,
    guarded: guardActiveOrderDrop(target, { group: own }, source.section, autoOrdered),
  };
};
const OPEN = { before: null, after: null };

describe("guardActiveOrderDrop", () => {
  it("keeps the pinned group's reorder and every drag out of Active", () => {
    for (const [dragged, over] of [
      ["group:pinned:P", key("pin")],
      [key("pin"), key("p1")],
      [key("u1"), key("pin")],
      [key("u2"), "sidebar-marker-settled-placeholder"],
      [key("g1"), "sidebar-marker-settled-placeholder"],
    ] as const) {
      const { target, guarded } = drop(dragged, over);
      expect(guarded).toBe(target);
    }
  });

  it("refuses a reorder within Active, of a thread or a group, while Active orders itself", () => {
    for (const [dragged, over] of [
      [key("u2"), key("u1")],
      ["group:active:G", "group:active:H"],
      [key("g2"), key("g1")],
    ] as const) {
      expect(drop(dragged, over).guarded, `${dragged} over ${over}`).toBeNull();
    }
  });

  it("refuses crossing the active group boundary even with automatic ordering off", () => {
    expect(resolveSidebarDropTarget(items, key("u2"), "group:active:G")).toBeNull();
    expect(resolveSidebarDropTarget(items, "group:active:G", key("u2"))).toBeNull();
    expect(resolveSidebarDropTarget(items, key("p2"), key("g2"))).toBeNull();
  });

  it("lets a thread join, leave or change its group within Active, at Active's default place", () => {
    for (const [dragged, over, group] of [
      [key("u1"), key("g1"), "G"],
      [key("g2"), key("u2"), null],
      [key("g2"), key("h1"), "H"],
    ] as const) {
      const { target, guarded } = drop(dragged, over);
      expect(target?.group, `${dragged} over ${over}`).toBe(group);
      expect(guarded).toEqual({ ...target, bounds: OPEN });
    }
  });

  it("drops a pinned thread or a pinned group's unpinned member into Active at its default place", () => {
    for (const [dragged, over] of [
      [key("pin"), key("u2")],
      [key("p2"), key("h2")],
    ] as const) {
      const { target, guarded } = drop(dragged, over);
      expect(guarded).toEqual({ ...target, bounds: OPEN });
    }
  });

  it("changes nothing while Active keeps its saved order", () => {
    for (const [dragged, over] of [
      [key("u2"), key("u1")],
      [key("pin"), key("u2")],
    ] as const) {
      const { target, guarded } = drop(dragged, over, false);
      expect(guarded).toBe(target);
    }
    expect(guardActiveOrderDrop(null, undefined, "active", true)).toBeNull();
  });
});

// Real drop planning on an Active list shown by urgency, so its rows are out of saved order.
describe("drops into Active while it orders itself", () => {
  const NOW = Date.parse("2026-12-11T09:00:00.000Z");
  const keyAt = (minutesAgo: number) => activeOrderKeyAt(NOW - minutesAgo * 60_000);
  const plain = (id: string, section: SidebarSection, inGroup?: string): SidebarListItem =>
    inGroup === undefined
      ? { kind: "thread", key: id, section }
      : { kind: "thread", key: id, section, group: inGroup };
  const frame = (pinned: SidebarListItem[], active: SidebarListItem[]): SidebarListItem[] => [
    { kind: "marker", marker: "pinned-header" },
    ...pinned,
    { kind: "marker", marker: "pinned-divider" },
    { kind: "marker", marker: "active-placeholder" },
    ...active,
    { kind: "marker", marker: "snoozed-header" },
    plain("snoozed", "snoozed"),
    { kind: "marker", marker: "settled-header" },
    { kind: "marker", marker: "settled-placeholder" },
    plain("settled", "settled"),
  ];
  // Ten ungrouped threads, t0 newest; t9, the oldest, finished unread and leads.
  const loose = Array.from({ length: 10 }, (_, index) => `t${index}`);
  const shown = ["t9", ...loose.slice(0, 9)];
  const activeKeysById = new Map<string, string | null>([
    ...loose.map((id, index) => [id, keyAt((index + 1) * 10)] as const),
    ["pin", null],
    ["snoozed", keyAt(400)],
    ["settled", keyAt(500)],
  ]);

  const planInto = (dragged: "pin" | "snoozed" | "settled", writable: ReadonlySet<string>) => {
    const items = frame(
      [plain("pin", "pinned")],
      shown.map((id) => plain(id, "active")),
    );
    const target = guardActiveOrderDrop(
      resolveSidebarDropTarget(items, dragged, "t9"),
      { group: null },
      dragged === "pin" ? "pinned" : dragged,
      true,
      topActiveThreadKey(shown, activeKeysById, [dragged]),
    );
    expect(target?.section).toBe("active");
    return planSidebarThreadDrop({
      activeKey: dragged,
      activeSection: dragged === "pin" ? "pinned" : dragged,
      target: target!,
      pinnedOrder: ["pin"],
      pinnedKeysById: new Map([["pin", "a0"]]),
      reorderableKeys: writable,
      activeOrder: shown,
      activeKeysById,
    });
  };

  it("writes the dropped thread's key alone, from Pinned, Snoozed or Settled", () => {
    for (const dragged of ["pin", "snoozed", "settled"] as const) {
      const plan = planInto(dragged, new Set([dragged, ...loose]));
      expect(plan.kind, dragged).toBe("move-active");
      if (plan.kind !== "move-active") continue;
      expect(plan.assignments.map((assignment) => assignment.id)).toEqual([dragged]);
      // The saved key sorts above every Active row, so the thread also lists first elsewhere.
      const saved = plan.assignments[0]!.orderKey;
      for (const id of loose)
        expect(saved < activeKeysById.get(id)!, `${dragged} above ${id}`).toBe(true);
      expect([plan.unpin, plan.unsnooze, plan.unsettle]).toEqual([
        dragged === "pin",
        dragged === "snoozed",
        dragged === "settled",
      ]);
    }
  });

  it("finds the Active thread with the smallest saved key, leaving out the dragged rows", () => {
    expect(topActiveThreadKey(shown, activeKeysById, ["pin"])).toBe("t0");
    expect(topActiveThreadKey(shown, activeKeysById, ["t0", "t1"])).toBe("t2");
    expect(topActiveThreadKey(["pin"], activeKeysById, [])).toBeNull();
    expect(topActiveThreadKey([], activeKeysById, [])).toBeNull();
  });

  it("still takes the drop when a thread in Active is on a machine that is offline", () => {
    const plan = planInto("pin", new Set(["pin", ...loose.filter((id) => id !== "t7")]));
    expect(plan.kind).toBe("move-active");
    if (plan.kind === "move-active") expect(plan.assignments.map(({ id }) => id)).toEqual(["pin"]);
  });

  it("takes a pinned group's unpinned member dropped between an Active group and the thread below", () => {
    // Group G holds old keys and lists above u1, which holds a new one.
    const items = frame(
      [heading("P", "pinned"), plain("p1", "pinned", "P"), plain("p2", "pinned", "P")],
      [
        heading("G", "active"),
        plain("g1", "active", "G"),
        plain("g2", "active", "G"),
        plain("u1", "active"),
        plain("u2", "active"),
      ],
    );
    const target = guardActiveOrderDrop(
      resolveSidebarDropTarget(items, "p2", "g2"),
      { group: { id: "P" } },
      "pinned",
      true,
    );
    expect(target?.group).toBeNull();
    const plan = planSidebarThreadDrop({
      activeKey: "p2",
      activeSection: "active",
      activePinned: false,
      target: target!,
      pinnedOrder: ["p1", "p2"],
      pinnedKeysById: new Map([
        ["p1", "a0"],
        ["p2", null],
      ]),
      reorderableKeys: new Set(["p1", "p2", "g1", "g2", "u1", "u2"]),
      activeOrder: ["g1", "g2", "u1", "u2"],
      activeKeysById: new Map([
        ["g1", keyAt(500)],
        ["g2", `${keyAt(500)}n`],
        ["u1", keyAt(5)],
        ["u2", keyAt(50)],
        ["p2", null],
      ]),
    });
    expect(plan.kind).toBe("move-active");
    if (plan.kind === "move-active") expect(plan.assignments.map(({ id }) => id)).toEqual(["p2"]);
  });
});
