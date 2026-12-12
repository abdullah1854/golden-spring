import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { makeThreadFixture } from "../../test-fixtures";
import {
  AUTO_FILE_WINDOW_MS,
  autoFileThreadKey,
  DEFAULT_AUTOMATED_GROUP,
  isAutomatedThread,
  newlyGroupedKeys,
  planAutoFiling,
  projectHomeGroups,
  rememberedLooseKeys,
} from "./autoFileThreads.logic";
import { appendThreadKeys, decodeThreadKeys, refreshThreadKeys } from "./homePreferences";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const RECENT = "2026-12-10T11:00:00.000Z";
const OLD = new Date(NOW - AUTO_FILE_WINDOW_MS - 60_000).toISOString();
const web = { id: "g-web", name: "Web app" };
const docs = { id: "g-docs", name: "Docs" };
const mac = EnvironmentId.make("mac");
const studio = EnvironmentId.make("workstation");

function thread(
  id: string,
  options: {
    project?: string;
    environment?: EnvironmentId;
    group?: { id: string; name: string };
    createdAt?: string;
  } = {},
) {
  return {
    ...makeThreadFixture({
      id: ThreadId.make(id),
      environmentId: options.environment ?? mac,
      projectId: ProjectId.make(options.project ?? "web"),
    }),
    createdAt: options.createdAt ?? RECENT,
    ...(options.group ? { group: options.group } : {}),
  };
}

// Both machines' checkouts of "web" are one logical project; "scratch" is the No project space.
const projectKeyOf = (candidate: ReturnType<typeof thread>) =>
  candidate.projectId === "scratch" ? null : `repo:${candidate.projectId}`;

type Thread = ReturnType<typeof thread>;
const plan = (
  threads: ReadonlyArray<Thread>,
  overrides: Partial<Parameters<typeof planAutoFiling<Thread>>[0]> = {},
) =>
  planAutoFiling<Thread>({
    threads,
    projectKeyOf,
    handled: new Set(),
    canFile: () => true,
    createdAfterMs: NOW - AUTO_FILE_WINDOW_MS,
    includeSettled: false,
    ...overrides,
  });
// The palette's one-off run: any age, settled too, and only into the projects' own groups.
const BY_HAND = { createdAfterMs: null, includeSettled: true, projectGroupsOnly: true } as const;

describe("projectHomeGroups", () => {
  it("picks the group holding most of a project's threads, across both machines", () => {
    const homes = projectHomeGroups(
      [
        thread("a", { group: web }),
        thread("b", { group: web, environment: studio }),
        thread("c", { group: docs }),
      ],
      projectKeyOf,
    );
    expect(homes.get("repo:web")).toEqual(web);
  });

  it("needs at least two of the project's threads in the group", () => {
    expect(projectHomeGroups([thread("a", { group: web })], projectKeyOf).size).toBe(0);
  });

  it("needs strictly more than the runner-up", () => {
    const tied = [
      thread("a", { group: web }),
      thread("b", { group: web }),
      thread("c", { group: docs }),
      thread("d", { group: docs }),
    ];
    expect(projectHomeGroups(tied, projectKeyOf).size).toBe(0);
  });

  it("ignores deleted threads and threads outside a real project", () => {
    const homes = projectHomeGroups(
      [
        thread("a", { group: web }),
        { ...thread("b", { group: web }), deletedAt: RECENT },
        thread("c", { group: web, project: "scratch" }),
      ],
      projectKeyOf,
    );
    expect(homes.size).toBe(0);
  });
});

describe("planAutoFiling", () => {
  const home = [thread("a", { group: web }), thread("b", { group: web, environment: studio })];

  it("files a new ungrouped thread into its project's group, from either machine", () => {
    const fresh = thread("new", { environment: studio });
    expect(plan([...home, fresh]).plans).toEqual([{ thread: fresh, group: web }]);
  });

  it("never moves a grouped thread or files one it handled before", () => {
    const grouped = thread("grouped", { group: docs });
    const undone = thread("undone");
    const { plans, considered } = plan([...home, grouped, undone], {
      handled: new Set([autoFileThreadKey(undone)]),
    });
    expect(plans).toEqual([]);
    expect(considered).toBe(1);
  });

  it("leaves the No project space, other projects without a group, and blocked machines alone", () => {
    const scratch = thread("scratch", { project: "scratch" });
    const other = thread("other", { project: "api" });
    const blocked = thread("blocked", { environment: studio });
    const { plans } = plan([...home, scratch, other, blocked], {
      canFile: (candidate) => candidate.environmentId !== studio,
    });
    expect(plans).toEqual([]);
  });

  it("files only threads from the last two days that are not settled, unless run by hand", () => {
    const old = thread("old", { createdAt: OLD });
    const settled = { ...thread("settled"), settledOverride: "settled" as const };
    expect(plan([...home, old, settled]).plans).toEqual([]);
    const byHand = plan([...home, old, settled], BY_HAND);
    expect(byHand.plans.map((entry) => entry.thread)).toEqual([old, settled]);
    expect(byHand.considered).toBe(2);
  });

  it("skips deleted threads", () => {
    expect(plan([...home, { ...thread("gone"), deletedAt: RECENT }]).considered).toBe(0);
  });
});

// A scheduled task's thread: started by an agent over MCP, or by the owner with no typed message.
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const ranAt = (minutes: number) => ({
  runId: RunId.make(`run-${minutes}`),
  status: "completed" as const,
  requestedAt: minutesAgo(minutes + 1),
  startedAt: minutesAgo(minutes + 1),
  completedAt: minutesAgo(minutes),
  assistantMessageId: null,
});
function automated(
  id: string,
  options: Parameters<typeof thread>[1] & {
    by?: "agent" | "user";
    lastRunMinutesAgo?: number;
  } = {},
): Thread {
  const base = thread(id, options);
  const minutes = options.lastRunMinutesAgo ?? 30;
  return {
    ...base,
    source: { ...base.source, createdBy: options.by ?? "agent", creationSource: "mcp" },
    latestRun: ranAt(minutes),
    latestUserMessageAt: minutesAgo(minutes + 1),
    latestUserAuthoredMessageAt: null,
  };
}
const FIVE_DAYS_AGO = minutesAgo(5 * 24 * 60);

describe("planAutoFiling for automated threads", () => {
  const home = [thread("a", { group: web }), thread("b", { group: web, environment: studio })];

  it("files an agent's thread in a project with no group into Automated", () => {
    // Matched by who started it, with no user message yet.
    const task = { ...automated("task", { project: "p1" }), latestUserMessageAt: null };
    expect(plan([...home, task]).plans).toEqual([{ thread: task, group: DEFAULT_AUTOMATED_GROUP }]);
  });

  it("files a recurring task's old No project thread by its latest run", () => {
    const task = automated("digest", {
      project: "scratch",
      createdAt: FIVE_DAYS_AGO,
      lastRunMinutesAgo: 45,
    });
    expect(plan([...home, task]).plans).toEqual([{ thread: task, group: DEFAULT_AUTOMATED_GROUP }]);
    // A task that has not run in the window is old, like any other thread.
    const stale = automated("stale", {
      project: "scratch",
      createdAt: FIVE_DAYS_AGO,
      lastRunMinutesAgo: 3 * 24 * 60,
    });
    expect(plan([...home, stale]).plans).toEqual([]);
  });

  it("files the owner's own scheduled task, whose messages the owner never typed", () => {
    const task = automated("mine", { project: "scratch", by: "user" });
    expect(plan([...home, task]).plans).toEqual([{ thread: task, group: DEFAULT_AUTOMATED_GROUP }]);
  });

  it("leaves the owner's chats alone, typed, empty, or from a server that cannot tell", () => {
    const typed = {
      ...thread("typed", { project: "scratch" }),
      latestRun: ranAt(10),
      latestUserMessageAt: minutesAgo(11),
      latestUserAuthoredMessageAt: minutesAgo(11),
    };
    const empty = thread("empty", { project: "p1" });
    const unknown = {
      ...thread("unknown", { project: "p1" }),
      latestUserMessageAt: minutesAgo(11),
    };
    expect("latestUserAuthoredMessageAt" in unknown).toBe(false);
    expect(plan([...home, typed, empty, unknown]).plans).toEqual([]);
  });

  it("leaves an agent's thread alone once the owner has typed in it", () => {
    const joined = {
      ...automated("joined", { project: "p1" }),
      latestUserAuthoredMessageAt: minutesAgo(5),
    };
    expect(plan([...home, joined]).plans).toEqual([]);
  });

  it("prefers the project's own group to Automated", () => {
    const task = automated("task", { environment: studio });
    expect(plan([...home, task]).plans).toEqual([{ thread: task, group: web }]);
  });

  it("files into Automated under the name the owner gave it", () => {
    const renamed = { id: DEFAULT_AUTOMATED_GROUP.id, name: "Robots" };
    const filed = automated("filed", { project: "p1", group: renamed });
    const task = automated("task", { project: "p2" });
    expect(plan([...home, filed, task]).plans).toEqual([{ thread: task, group: renamed }]);
  });

  it("never files an automated thread it handled before, or one already in a group", () => {
    const undone = automated("undone", { project: "scratch" });
    const grouped = automated("grouped", { project: "scratch", group: docs });
    const { plans, considered } = plan([...home, undone, grouped], {
      handled: new Set([autoFileThreadKey(undone)]),
    });
    expect(plans).toEqual([]);
    expect(considered).toBe(1);
    // The palette's run by hand respects the same list.
    const byHand = plan([...home, undone], {
      handled: new Set([autoFileThreadKey(undone)]),
      ...BY_HAND,
    });
    expect(byHand.plans).toEqual([]);
  });

  it("files by hand only into the projects' own groups, never into Automated", () => {
    const loose = automated("loose", { project: "p1", createdAt: FIVE_DAYS_AGO });
    const scratch = automated("scratch", { project: "scratch" });
    const homed = automated("homed", { environment: studio, createdAt: FIVE_DAYS_AGO });
    const byHand = plan([...home, loose, scratch, homed], BY_HAND);
    expect(byHand.plans).toEqual([{ thread: homed, group: web }]);
    expect(byHand.considered).toBe(3);
    // The automatic filer, which offers Undo, files the other two into Automated.
    expect(plan([...home, loose, scratch]).plans.map((entry) => entry.group)).toEqual([
      DEFAULT_AUTOMATED_GROUP,
      DEFAULT_AUTOMATED_GROUP,
    ]);
  });

  it("leaves an agent's thread with user messages to the owner when the server cannot tell who typed", () => {
    const { latestUserAuthoredMessageAt: _typedBy, ...older } = automated("older", {
      project: "scratch",
    });
    expect("latestUserAuthoredMessageAt" in older).toBe(false);
    expect(older.latestUserMessageAt).not.toBeNull();
    expect(plan([...home, older]).plans).toEqual([]);
    // A current server says no one typed in it, so it is automated.
    const current = automated("current", { project: "scratch" });
    expect(plan([...home, current]).plans).toEqual([
      { thread: current, group: DEFAULT_AUTOMATED_GROUP },
    ]);
  });

  it("leaves a thread that has never run alone, so an empty thread an agent opened stays put", () => {
    const opened = {
      ...automated("opened", { project: "scratch" }),
      latestRun: null,
      latestUserMessageAt: null,
    };
    expect(plan([...home, opened]).plans).toEqual([]);
    expect(isAutomatedThread({ ...opened, latestRun: undefined })).toBe(false);
    expect(isAutomatedThread({ ...opened, latestRun: ranAt(5) })).toBe(true);
  });
});

describe("newlyGroupedKeys", () => {
  it("records a recurring task's old thread seen in a group, so taking it out keeps it out", () => {
    const recurring = automated("recurring", {
      project: "scratch",
      group: DEFAULT_AUTOMATED_GROUP,
      createdAt: FIVE_DAYS_AGO,
    });
    const handled = new Set(newlyGroupedKeys([recurring], new Set(), NOW - AUTO_FILE_WINDOW_MS));
    expect(handled).toEqual(new Set([autoFileThreadKey(recurring)]));
    const takenOut = { ...recurring, group: null };
    expect(plan([takenOut], { handled }).plans).toEqual([]);
    expect(plan([takenOut]).plans).toHaveLength(1);
  });

  it("names recent grouped threads it has not recorded yet", () => {
    const recorded = thread("recorded", { group: web });
    const fresh = thread("fresh", { group: web });
    const old = thread("old", { group: web, createdAt: OLD });
    const loose = thread("loose");
    expect(
      newlyGroupedKeys(
        [recorded, fresh, old, loose],
        new Set([autoFileThreadKey(recorded)]),
        NOW - AUTO_FILE_WINDOW_MS,
      ),
    ).toEqual([autoFileThreadKey(fresh)]);
  });
});

describe("rememberedLooseKeys", () => {
  it("names remembered threads seen loose in the window, by a recurring task's latest run", () => {
    const createdAfterMs = NOW - AUTO_FILE_WINDOW_MS;
    const recurring = automated("recurring", { project: "scratch", createdAt: FIVE_DAYS_AGO });
    const grouped = thread("grouped", { group: web });
    const old = thread("old", { createdAt: OLD });
    const deleted = { ...thread("deleted"), deletedAt: RECENT };
    const unknown = thread("unknown");
    const remembered = new Set([recurring, grouped, old, deleted].map(autoFileThreadKey));
    expect(
      rememberedLooseKeys([recurring, grouped, old, deleted, unknown], remembered, createdAfterMs),
    ).toEqual([autoFileThreadKey(recurring)]);
  });

  it("keeps a thread the owner took out of a group past the list's cap", () => {
    const createdAfterMs = NOW - AUTO_FILE_WINDOW_MS;
    const takenOut = automated("taken-out", { project: "scratch", createdAt: FIVE_DAYS_AGO });
    const removed = autoFileThreadKey(takenOut);
    let stored = [removed, "older-1", "older-2"];
    // Each pass refreshes what it sees loose; then newer threads are filed or seen grouped.
    for (const newer of ["new-1", "new-2", "new-3"]) {
      const loose = rememberedLooseKeys([takenOut], new Set(stored), createdAfterMs);
      stored = refreshThreadKeys(stored, loose, 3) ?? stored;
      stored = appendThreadKeys(stored, [newer], 3);
    }
    expect(stored).toContain(removed);
    expect(plan([takenOut], { handled: new Set(stored) }).plans).toEqual([]);
  });
});

describe("filed thread keys", () => {
  it("moves refreshed keys to the newest end, and writes nothing when they already end it", () => {
    expect(refreshThreadKeys(["a", "b", "c"], ["a"])).toEqual(["b", "c", "a"]);
    expect(refreshThreadKeys(["a", "b", "c"], ["a", "d"], 3)).toEqual(["c", "a", "d"]);
    expect(refreshThreadKeys(["a", "b", "c"], ["c", "b"])).toBeNull();
    expect(refreshThreadKeys(["a", "b", "c"], [])).toBeNull();
  });

  it("appends without repeats and keeps only the newest", () => {
    expect(appendThreadKeys(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(appendThreadKeys(["a", "b", "c"], ["d"], 3)).toEqual(["b", "c", "d"]);
  });

  it("reads a missing or malformed list as empty", () => {
    expect(decodeThreadKeys(null)).toEqual([]);
    expect(decodeThreadKeys("{")).toEqual([]);
    expect(decodeThreadKeys('{"a":1}')).toEqual([]);
    expect(decodeThreadKeys('["a",2,"b"]')).toEqual(["a", "b"]);
  });
});
