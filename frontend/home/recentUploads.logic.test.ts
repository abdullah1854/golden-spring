import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import { makeThreadFixture } from "../../test-fixtures";
import {
  classifyUpload,
  collectRecentUploads,
  decodeRecentUploadsView,
  extractThreadUploads,
  filterRecentUploads,
  matchesUploadSearch,
  pickRecentThreads,
  RECENT_UPLOADS_COLLAPSED_LIMIT,
  recentUploadThreads,
  resolveUploadsTab,
  threadNeedsUploads,
  uploadExtension,
  uploadThreadsKey,
  visibleRecentUploads,
  type RecentUpload,
  type ThreadUpload,
  type UploadThread,
} from "./recentUploads.logic";

const base = makeThreadFixture();
const at = (iso: string) => DateTime.makeUnsafe(iso);

function shell(id: string, patch: Partial<typeof base.source> = {}) {
  return presentThreadShell(base.environmentId, {
    ...base.source,
    id: ThreadId.make(id),
    latestUserMessageAt: at("2026-12-10T08:00:00Z"),
    ...patch,
  });
}

type Message = Parameters<typeof extractThreadUploads>[0][number];
function message(
  id: string,
  createdAt: string,
  attachments: OrchestrationV2ConversationMessage["attachments"],
  patch: Partial<Message> = {},
): Message {
  return {
    id: MessageId.make(id),
    role: "user",
    text: `Prompt for ${id}`,
    attachments,
    createdAt: at(createdAt),
    createdBy: "user",
    creationSource: "web",
    ...patch,
  };
}
const image = (id: string, name = `${id}.png`) =>
  ({ type: "image", id, name, mimeType: "image/png", sizeBytes: 10 }) as const;
const file = (id: string, name: string, mimeType: string) =>
  ({ type: "file", id, name, mimeType, sizeBytes: 10 }) as const;

function thread(key: string, patch: Partial<UploadThread> = {}): UploadThread {
  return {
    key,
    environmentId: EnvironmentId.make("local"),
    threadId: ThreadId.make(key),
    projectId: ProjectId.make("tools"),
    title: `Thread ${key}`,
    stamp: "2026-12-10T08:00:00.000Z",
    ...patch,
  };
}
function upload(key: string, patch: Partial<ThreadUpload> = {}): ThreadUpload {
  return {
    key,
    attachmentId: key,
    name: `${key}.png`,
    mimeType: "image/png",
    sizeBytes: 10,
    kind: "image",
    origin: "upload",
    createdAt: "2026-12-10T07:00:00.000Z",
    prompt: "",
    ...patch,
  };
}

describe("recentUploadThreads", () => {
  it("lists threads with a user message, newest first, without hidden, deleted or child threads", () => {
    const threads = recentUploadThreads([
      shell("older", { latestUserMessageAt: at("2026-12-09T08:00:00Z") }),
      shell("newer", { latestUserMessageAt: at("2026-12-10T09:00:00Z") }),
      shell("silent", { latestUserMessageAt: null }),
      shell("archived", { archivedAt: at("2026-12-10T09:00:00Z") }),
      shell("deleted", { deletedAt: at("2026-12-10T09:00:00Z") }),
      shell("child", {
        lineage: { ...base.lineage, parentThreadId: base.id, relationshipToParent: "subagent" },
      }),
      shell("remote task", {
        delegatedFrom: {
          environmentId: EnvironmentId.make("other"),
          threadId: base.id,
          title: "Parent",
        },
      }),
    ]);
    expect(threads.map((entry) => [entry.threadId, entry.stamp])).toEqual([
      ["newer", "2026-12-10T09:00:00.000Z"],
      ["older", "2026-12-09T08:00:00.000Z"],
    ]);
    expect(threads[0]?.key).toBe(`${base.environmentId}:newer`);
  });

  it("keys the list on what the gallery shows, so status changes reuse it", () => {
    const [first] = recentUploadThreads([shell("a")]);
    const key = uploadThreadsKey([first!]);
    expect(uploadThreadsKey([{ ...first! }])).toBe(key);
    expect(uploadThreadsKey([{ ...first!, title: "Renamed" }])).not.toBe(key);
    expect(uploadThreadsKey([{ ...first!, stamp: "2026-12-11T00:00:00.000Z" }])).not.toBe(key);
  });
});

describe("pickRecentThreads", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const tools = ProjectId.make("tools");
  const threads = [
    thread("a"),
    thread("b", { projectId: ProjectId.make("site") }),
    thread("c", { environmentId: remote }),
    thread("d"),
    thread("e"),
  ];

  it("scopes to the draft's project in its own environment and caps the reads", () => {
    const picked = pickRecentThreads(threads, {
      scope: "project",
      project: { environmentId: local, projectId: tools },
      limit: 2,
    });
    expect(picked.threads.map((entry) => entry.key)).toEqual(["a", "d"]);
    expect(picked.hasMore).toBe(true);
  });

  it("reads every project when asked to or when the draft has none", () => {
    expect(
      pickRecentThreads(threads, { scope: "all", project: null, limit: 10 }).threads,
    ).toHaveLength(5);
    const noProject = pickRecentThreads(threads, { scope: "project", project: null, limit: 5 });
    expect(noProject).toMatchObject({ hasMore: false });
    expect(noProject.threads).toHaveLength(5);
  });
});

describe("classifyUpload", () => {
  it("sorts attachments the way the timeline renders them", () => {
    expect(classifyUpload(image("a"))).toBe("image");
    expect(classifyUpload(file("b", "photo.JPG", "application/octet-stream"))).toBe("image");
    expect(classifyUpload(file("c", "clip.mov", "video/quicktime"))).toBe("video");
    expect(classifyUpload(file("d", "clip.mp4", ""))).toBe("video");
    expect(classifyUpload(file("e", "memo.m4a", "audio/mp4"))).toBe("audio");
    expect(classifyUpload(file("f", "memo.mp3", "application/octet-stream"))).toBe("audio");
    expect(classifyUpload(file("g", "spec.pdf", "application/pdf"))).toBe("file");
    expect(classifyUpload({ type: "sticker", name: "x", mimeType: "image/png" })).toBeNull();
  });
});

describe("extractThreadUploads", () => {
  it("attributes uploads and agent files, keeps exact send times and skips pastes and repeats", () => {
    const uploads = extractThreadUploads([
      message(
        "m1",
        "2026-12-10T01:00:00Z",
        [image("shot"), file("doc", "spec.pdf", "application/pdf")],
        {
          text: "  Look   at\nthis ",
        },
      ),
      message("m2", "2026-12-10T02:00:00Z", []),
      message("m3", "2026-12-10T03:00:00Z", [
        { ...file("paste", "Pasted text.txt", "text/plain"), source: { _tag: "pasted-text" } },
      ]),
      message("m4", "2026-12-10T04:00:00Z", [image("render")], {
        createdBy: "agent",
        creationSource: "mcp",
        text: "Here is the render",
      }),
      message("m5", "2026-12-10T05:00:00Z", [image("shot")]),
      message("m6", "2026-12-10T06:00:00Z", [image("nightly")], {
        createdBy: "agent",
        scheduledTaskId: ScheduledTaskId.make("task"),
      }),
      message("m7", "2026-12-10T07:00:00Z", [image("wake")], {
        createdBy: "agent",
        creationSource: "server",
      }),
      message("m8", "2026-12-10T08:00:00Z", [image("plot")], { role: "assistant" }),
      message("m9", "2026-12-10T09:00:00Z", [image("bare")], {
        text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      }),
    ]);
    expect(
      uploads.map((entry) => [entry.attachmentId, entry.kind, entry.origin, entry.createdAt]),
    ).toEqual([
      ["shot", "image", "upload", "2026-12-10T01:00:00.000Z"],
      ["doc", "file", "upload", "2026-12-10T01:00:00.000Z"],
      ["render", "image", "agent", "2026-12-10T04:00:00.000Z"],
      ["plot", "image", "agent", "2026-12-10T08:00:00.000Z"],
      ["bare", "image", "upload", "2026-12-10T09:00:00.000Z"],
    ]);
    expect(uploads[0]).toMatchObject({ key: "m1:shot", prompt: "Look at this", name: "shot.png" });
    expect(uploads.at(-1)?.prompt).toBe("");
  });
});

describe("threadNeedsUploads", () => {
  it("reads missing and outdated threads, and failed ones only after a pause", () => {
    const current = { stamp: "s1" };
    expect(threadNeedsUploads(undefined, current, 0, 1_000)).toBe(true);
    expect(
      threadNeedsUploads({ status: "ready", stamp: "s0", uploads: [] }, current, 0, 1_000),
    ).toBe(true);
    expect(
      threadNeedsUploads({ status: "ready", stamp: "s1", uploads: [] }, current, 0, 1_000),
    ).toBe(false);
    const failed = { status: "failed", stamp: "s1", failedAt: 5_000 } as const;
    expect(threadNeedsUploads(failed, current, 5_500, 1_000)).toBe(false);
    expect(threadNeedsUploads(failed, current, 6_000, 1_000)).toBe(true);
  });
});

describe("collectRecentUploads", () => {
  it("merges threads newest first, keeps an outdated answer while it reloads and counts each state", () => {
    const a = thread("a");
    const b = thread("b", { stamp: "2026-12-10T09:00:00.000Z" });
    const c = thread("c");
    const d = thread("d");
    const result = collectRecentUploads(
      [a, b, c, d],
      new Map([
        [
          "a",
          {
            status: "ready",
            stamp: a.stamp,
            uploads: [
              upload("a2", { createdAt: "2026-12-10T01:00:00.000Z" }),
              upload("a1", { createdAt: "2026-12-10T01:00:00.000Z" }),
            ],
          },
        ],
        [
          "b",
          {
            status: "ready",
            stamp: "2026-12-10T08:00:00.000Z",
            uploads: [upload("b1", { createdAt: "2026-12-10T03:00:00.000Z" })],
          },
        ],
        ["c", { status: "failed", stamp: c.stamp, failedAt: 0 }],
      ]),
    );
    // Files sent together keep their attachment order.
    expect(result.uploads.map((entry) => [entry.key, entry.thread.key])).toEqual([
      ["b1", "b"],
      ["a2", "a"],
      ["a1", "a"],
    ]);
    expect(result).toMatchObject({ loadedThreads: 1, pendingThreads: 2, failedThreads: 1 });
    expect(result.uploads[0]?.thread).toBe(b);
  });

  it("shows a file a fork carried over once, in the thread that used it last", () => {
    const source = thread("source");
    const fork = thread("fork");
    const shared = upload("shared", { createdAt: "2026-12-10T01:00:00.000Z" });
    const result = collectRecentUploads(
      [source, fork],
      new Map([
        ["source", { status: "ready", stamp: source.stamp, uploads: [shared] }],
        [
          "fork",
          {
            status: "ready",
            stamp: fork.stamp,
            uploads: [{ ...shared, key: "copy", createdAt: "2026-12-10T02:00:00.000Z" }],
          },
        ],
      ]),
    );
    expect(result.uploads.map((entry) => [entry.key, entry.thread.key])).toEqual([
      ["copy", "fork"],
    ]);
  });
});

describe("filters", () => {
  const recent = (key: string, patch: Partial<RecentUpload> = {}): RecentUpload => ({
    ...upload(key),
    thread: thread("t", { title: "Fix login page" }),
    ...patch,
  });
  const uploads = [
    recent("shot", { name: "Screenshot.png", prompt: "the header overlaps" }),
    recent("clip", { name: "repro.mov", kind: "video" }),
    recent("render", { origin: "agent" }),
  ];

  it("splits uploads from agent files and falls back when no agent files exist", () => {
    expect(resolveUploadsTab("agent", uploads)).toBe("agent");
    expect(resolveUploadsTab("agent", uploads.slice(0, 2))).toBe("uploads");
    expect(
      filterRecentUploads(uploads, { tab: "agent", type: "all", query: "" }).map((u) => u.key),
    ).toEqual(["render"]);
    expect(
      filterRecentUploads(uploads, { tab: "uploads", type: "video", query: "" }).map((u) => u.key),
    ).toEqual(["clip"]);
  });

  it("matches every term against the file name, the prompt or the thread title", () => {
    const [shot] = uploads;
    expect(matchesUploadSearch(shot!, "  ")).toBe(true);
    expect(matchesUploadSearch(shot!, "SCREENSHOT header")).toBe(true);
    expect(matchesUploadSearch(shot!, "login overlaps")).toBe(true);
    expect(matchesUploadSearch(shot!, "login footer")).toBe(false);
    expect(
      filterRecentUploads(uploads, { tab: "uploads", type: "all", query: "repro" }).map(
        (u) => u.key,
      ),
    ).toEqual(["clip"]);
  });

  it("shows two rows until View all", () => {
    const many = Array.from({ length: 11 }, (_, index) => recent(`u${index}`));
    expect(visibleRecentUploads(many, false)).toHaveLength(RECENT_UPLOADS_COLLAPSED_LIMIT);
    expect(visibleRecentUploads(many, true)).toHaveLength(11);
  });
});

describe("decodeRecentUploadsView", () => {
  it("restores a saved view and falls back field by field", () => {
    const defaults = { tab: "uploads", type: "all", scope: "project" };
    expect(decodeRecentUploadsView(null)).toEqual(defaults);
    expect(decodeRecentUploadsView("{")).toEqual(defaults);
    expect(decodeRecentUploadsView("[]")).toEqual(defaults);
    expect(
      decodeRecentUploadsView(JSON.stringify({ tab: "agent", type: "video", scope: "all" })),
    ).toEqual({ tab: "agent", type: "video", scope: "all" });
    expect(decodeRecentUploadsView(JSON.stringify({ tab: "x", type: "audio", scope: 3 }))).toEqual({
      ...defaults,
      type: "audio",
    });
  });
});

describe("uploadExtension", () => {
  it("labels short extensions only", () => {
    expect(uploadExtension("report.final.pdf")).toBe("PDF");
    expect(uploadExtension("archive.tar.gz")).toBe("GZ");
    expect(uploadExtension("Makefile")).toBeNull();
    expect(uploadExtension(".env")).toBeNull();
    expect(uploadExtension("notes.markdown")).toBeNull();
    expect(uploadExtension("trailing.")).toBeNull();
  });
});
