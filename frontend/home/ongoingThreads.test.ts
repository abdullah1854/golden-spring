import { describe, expect, it, vi } from "vite-plus/test";
import { ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { makeThreadFixture } from "../../test-fixtures";
import {
  hasOngoingTag,
  isThreadOngoing,
  ONGOING_THREAD_TAG,
  ongoingTagCommand,
  setThreadOngoing,
} from "./ongoingThreads";

const withTags = (tags: readonly string[] | undefined, settled = false) => {
  const thread = makeThreadFixture(settled ? { settledOverride: "settled" } : {});
  return { ...thread, source: { ...thread.source, tags } };
};

describe("ongoing tag", () => {
  it("reads the ongoing tag from the thread's stored tags", () => {
    expect(hasOngoingTag(withTags(["ongoing"]))).toBe(true);
    expect(hasOngoingTag(withTags(["review", "ongoing"]))).toBe(true);
    expect(hasOngoingTag(withTags(["review"]))).toBe(false);
    expect(hasOngoingTag(withTags(undefined))).toBe(false);
  });

  it("never reads a settled thread as ongoing, though it keeps the tag", () => {
    const settled = withTags(["ongoing"], true);
    expect(hasOngoingTag(settled)).toBe(true);
    expect(isThreadOngoing(settled)).toBe(false);
    expect(isThreadOngoing(withTags(["ongoing"]))).toBe(true);
  });

  it("builds the server's tag command", () => {
    expect(ongoingTagCommand(ThreadId.make("t1"), true, "cmd-1")).toEqual({
      type: "thread.tag.set",
      commandId: "cmd-1",
      threadId: "t1",
      tag: ONGOING_THREAD_TAG,
      tagged: true,
    });
  });
});

describe("setThreadOngoing", () => {
  const ok = () => Promise.resolve(AsyncResult.success(undefined));
  const failed = (error: Error) => () => Promise.resolve(AsyncResult.failure(Cause.fail(error)));
  const interrupted = () => Promise.resolve(AsyncResult.failure(Cause.interrupt()));
  const run = (
    overrides: Partial<Parameters<typeof setThreadOngoing>[0]> = {},
  ): ReturnType<typeof setThreadOngoing> =>
    setThreadOngoing({
      ongoing: true,
      autoSettleDisabled: false,
      supportsAutoSettleOptOut: true,
      setTag: ok,
      disableAutoSettle: ok,
      ...overrides,
    });

  it("tags the thread, then switches its auto-settle off", async () => {
    const calls: string[] = [];
    const outcome = await run({
      setTag: (ongoing) => {
        calls.push(`tag:${ongoing}`);
        return ok();
      },
      disableAutoSettle: () => {
        calls.push("auto-settle:off");
        return ok();
      },
    });
    expect(calls).toEqual(["tag:true", "auto-settle:off"]);
    expect(outcome).toEqual({ _tag: "Done", autoSettle: "turned-off" });
  });

  it("leaves auto-settle alone when it is already off", async () => {
    const disableAutoSettle = vi.fn(ok);
    expect(await run({ autoSettleDisabled: true, disableAutoSettle })).toEqual({
      _tag: "Done",
      autoSettle: "already-off",
    });
    expect(disableAutoSettle).not.toHaveBeenCalled();
  });

  it("still marks the thread where the environment cannot opt out of auto-settle", async () => {
    const disableAutoSettle = vi.fn(ok);
    expect(await run({ supportsAutoSettleOptOut: false, disableAutoSettle })).toEqual({
      _tag: "Done",
      autoSettle: "unsupported",
    });
    expect(disableAutoSettle).not.toHaveBeenCalled();
  });

  it("clears the tag and leaves auto-settle as it is", async () => {
    const setTag = vi.fn(ok);
    const disableAutoSettle = vi.fn(ok);
    expect(await run({ ongoing: false, setTag, disableAutoSettle })).toEqual({
      _tag: "Done",
      autoSettle: "unchanged",
    });
    expect(setTag).toHaveBeenCalledWith(false);
    expect(disableAutoSettle).not.toHaveBeenCalled();
  });

  it("does not touch auto-settle when the tag fails", async () => {
    const error = new Error("offline");
    const disableAutoSettle = vi.fn(ok);
    expect(await run({ setTag: failed(error), disableAutoSettle })).toEqual({
      _tag: "TagFailed",
      error,
    });
    expect(disableAutoSettle).not.toHaveBeenCalled();
  });

  it("does not call a lost reply a failure, and leaves auto-settle alone", async () => {
    const disableAutoSettle = vi.fn(ok);
    const lost = failed(new Error("socket closed"));
    expect(await run({ setTag: lost, disableAutoSettle, isOutcomeUnknown: () => true })).toEqual({
      _tag: "TagUnconfirmed",
      ongoing: true,
    });
    expect(
      await run({ ongoing: false, setTag: lost, disableAutoSettle, isOutcomeUnknown: () => true }),
    ).toEqual({ _tag: "TagUnconfirmed", ongoing: false });
    expect(disableAutoSettle).not.toHaveBeenCalled();
    expect(disableAutoSettle).not.toHaveBeenCalled();
  });

  it("treats a tag step cut short by a closing session as unconfirmed, with the real check", async () => {
    // No override here: a bare interrupt is how a dropped connection looks when the session
    // closes before the transport reports the error, and it must not pass in silence.
    const disableAutoSettle = vi.fn(ok);
    expect(await run({ setTag: interrupted, disableAutoSettle })).toEqual({
      _tag: "TagUnconfirmed",
      ongoing: true,
    });
    expect(await run({ ongoing: false, setTag: interrupted, disableAutoSettle })).toEqual({
      _tag: "TagUnconfirmed",
      ongoing: false,
    });
    expect(disableAutoSettle).not.toHaveBeenCalled();
    // A plain failure is still a failure, even when the override says nothing is unknown.
    expect(
      (await run({ setTag: failed(new Error("denied")), isOutcomeUnknown: () => false }))._tag,
    ).toBe("TagFailed");
  });

  it("reports a mark whose auto-settle step failed or was cut short", async () => {
    const error = new Error("denied");
    expect(await run({ disableAutoSettle: failed(error) })).toEqual({
      _tag: "AutoSettleFailed",
      error,
    });
    expect((await run({ disableAutoSettle: interrupted }))._tag).toBe("AutoSettleFailed");
  });
});
