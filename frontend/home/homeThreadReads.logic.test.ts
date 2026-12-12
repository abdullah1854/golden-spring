import { MessageId, RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import {
  excerptReadTarget,
  excerptText,
  failedThreadRead,
  latestVisibleExcerpt,
  summaryExcerpt,
  threadReadNeeded,
  threadReadTargetsKey,
  threadReadValue,
  type ThreadReadEntry,
} from "./homeThreadReads.logic";

type Message = Parameters<typeof latestVisibleExcerpt>[0][number];

function message(id: string, at: string, patch: Partial<Message> = {}): Message {
  return {
    id: MessageId.make(id),
    role: "assistant",
    text: `Text of ${id}`,
    streaming: false,
    createdAt: DateTime.makeUnsafe(at),
    createdBy: "agent",
    creationSource: "provider",
    ...patch,
  };
}

const ownerMessage = (id: string, at: string, text: string) =>
  message(id, at, { role: "user", text, createdBy: "user", creationSource: "web" });

describe("latestVisibleExcerpt", () => {
  it("takes the newest finished message and says when the owner sent it", () => {
    const messages = [
      message("a1", "2026-12-10T08:00:00Z"),
      ownerMessage("u1", "2026-12-10T09:00:00Z", "Re-run the credit check after the sync"),
    ];
    expect(latestVisibleExcerpt(messages)).toEqual({
      fromOwner: true,
      text: "Re-run the credit check after the sync",
    });
    expect(latestVisibleExcerpt(messages.toReversed())?.fromOwner).toBe(true);
  });

  it("strips markdown the way the app's previews do", () => {
    const excerpt = latestVisibleExcerpt([
      message("a1", "2026-12-10T08:00:00Z", {
        text: "## Status\n\n- **Reviewed** 12 pages\n- See [the log](https://example.com/log)",
      }),
    ]);
    expect(excerpt).toEqual({
      fromOwner: false,
      text: "Status Reviewed 12 pages See the log",
    });
  });

  it("skips streaming replies, workflow scripts, compactions, system and empty messages", () => {
    const settled = message("a1", "2026-12-10T08:00:00Z", { text: "Done for today." });
    expect(
      latestVisibleExcerpt([
        settled,
        message("a2", "2026-12-10T09:00:00Z", { streaming: true }),
        message("u2", "2026-12-10T09:01:00Z", {
          role: "user",
          createdBy: "system",
          creationSource: "server",
          idleCompaction: "onReturn",
        }),
        message("u3", "2026-12-10T09:02:00Z", { role: "user", workflowScript: true }),
        message("s1", "2026-12-10T09:03:00Z", { role: "system" }),
        message("a3", "2026-12-10T09:04:00Z", { text: "   " }),
      ]),
    ).toEqual({ fromOwner: false, text: "Done for today." });
    expect(latestVisibleExcerpt([])).toBeNull();
  });

  it("does not credit the owner with an agent's or a scheduled task's message", () => {
    expect(
      latestVisibleExcerpt([
        message("u1", "2026-12-10T08:00:00Z", { role: "user", createdBy: "agent" }),
      ])?.fromOwner,
    ).toBe(false);
    expect(
      latestVisibleExcerpt([
        message("u1", "2026-12-10T08:00:00Z", {
          role: "user",
          createdBy: "user",
          scheduledTaskId: ScheduledTaskId.make("morning"),
        }),
      ])?.fromOwner,
    ).toBe(false);
  });

  it("caps a long message; the row clamps it to two lines", () => {
    const text = excerptText("word ".repeat(200));
    expect(text).not.toBeNull();
    expect(Array.from(text!).length).toBe(400);
  });
});

describe("summaryExcerpt", () => {
  it("reads the summary's latest message when a server sends one", () => {
    expect(summaryExcerpt(null)).toBeNull();
    expect(summaryExcerpt({ role: "assistant", text: "**All** posted" })).toEqual({
      fromOwner: false,
      text: "All posted",
    });
    expect(summaryExcerpt({ role: "user", text: "Check again" })?.fromOwner).toBe(true);
    expect(summaryExcerpt({ role: "system", text: "Compacted" })).toBeNull();
  });
});

describe("thread reads", () => {
  const ready: ThreadReadEntry<string> = { status: "ready", stamp: "a", value: "v1" };

  it("reads a thread once per stamp, retrying a failure after a while", () => {
    expect(threadReadNeeded(undefined, { stamp: "a" }, 0, 60_000)).toBe(true);
    expect(threadReadNeeded(ready, { stamp: "a" }, 0, 60_000)).toBe(false);
    expect(threadReadNeeded(ready, { stamp: "b" }, 0, 60_000)).toBe(true);
    const failed = failedThreadRead(ready, "b", 1_000);
    expect(threadReadNeeded(failed, { stamp: "b" }, 30_000, 60_000)).toBe(false);
    expect(threadReadNeeded(failed, { stamp: "b" }, 61_000, 60_000)).toBe(true);
  });

  it("keeps an older answer while the target says one is enough", () => {
    expect(threadReadNeeded(ready, { stamp: "b", keepOlder: true }, 0, 60_000)).toBe(false);
    expect(threadReadNeeded(undefined, { stamp: "b", keepOlder: true }, 0, 60_000)).toBe(true);
    const failed = failedThreadRead(undefined, "a", 0);
    expect(threadReadNeeded(failed, { stamp: "b", keepOlder: true }, 0, 60_000)).toBe(true);
  });

  it("still shows the last answer after a failed read", () => {
    expect(threadReadValue(failedThreadRead(ready, "b", 0))).toBe("v1");
    expect(threadReadValue(failedThreadRead(undefined, "b", 0))).toBeUndefined();
    expect(threadReadValue(ready)).toBe("v1");
  });

  it("stamps an ongoing thread by its sends and runs", () => {
    const thread = makeThreadFixture({
      id: ThreadId.make("t1"),
      latestUserMessageAt: "2026-12-10T08:00:00.000Z",
      latestRun: {
        runId: RunId.make("run-1"),
        status: "running",
        requestedAt: "2026-12-10T08:00:00.000Z",
        startedAt: "2026-12-10T08:00:01.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
    });
    const started = excerptReadTarget(thread);
    const finished = excerptReadTarget({
      ...thread,
      latestRun: { ...thread.latestRun!, status: "completed", completedAt: "2026-12-10T08:05:00Z" },
    });
    expect(started.threadId).toBe("t1");
    expect(started.stamp).not.toBe(finished.stamp);
    expect(started.keepOlder).toBeUndefined();
    expect(threadReadTargetsKey([started])).not.toBe(threadReadTargetsKey([finished]));
  });
});
