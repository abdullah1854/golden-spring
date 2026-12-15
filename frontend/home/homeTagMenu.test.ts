import { ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "../threadActionMenu.logic";
import { HOME_BRIEF_TAG, hasHomeBriefTag, setThreadTag, threadTagCommand } from "./homeTags";
import { homeTagMenuState } from "./ongoingMenu";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isOngoing: false,
  isHomeBrief: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [],
};

const briefItem = (state: Partial<ThreadActionMenuState>) =>
  buildThreadActionMenuItems({ ...baseState, ...state }).find(
    (item) => item.id === "toggle-home-brief",
  );

const withTags = (tags: readonly string[] | undefined) => {
  const thread = makeThreadFixture();
  return { ...thread, source: { ...thread.source, tags } };
};

describe("Home brief thread menu item", () => {
  it("sits right after the ongoing item", () => {
    const ids = buildThreadActionMenuItems(baseState).map((item) => item.id);
    expect(ids.slice(0, 4)).toEqual(["pin", "toggle-ongoing", "toggle-home-brief", "settle"]);
    expect(briefItem({})).toMatchObject({ label: "Show on Home as brief" });
  });

  it("offers Stop on a tagged thread, settled or not", () => {
    expect(briefItem({ isHomeBrief: true })?.label).toBe("Stop showing on Home as brief");
    expect(briefItem({ isHomeBrief: true, isSettled: true })?.label).toBe(
      "Stop showing on Home as brief",
    );
    expect(briefItem({ isSettled: true })?.label).toBe("Show on Home as brief");
  });

  it("is gated like the ongoing item", () => {
    expect(briefItem({ supports: { ...baseState.supports, pinning: false } })).toBeUndefined();
    const { isHomeBrief: _omitted, ...withoutBrief } = baseState;
    expect(
      buildThreadActionMenuItems(withoutBrief).some((item) => item.id === "toggle-home-brief"),
    ).toBe(false);
    expect(briefItem({ canOperate: false })?.disabled).toBe(true);
    expect(briefItem({ canOperate: false, canTriage: true })?.disabled).toBe(true);
  });

  it("keeps Home actions in the separate sidebar menu and locks them for read-only access", () => {
    for (const canOperate of [true, false]) {
      const menu = buildSidebarThreadMenuItems({
        ...baseState,
        canOperate,
        canTriage: true,
        confirmsDelete: true,
      });
      for (const id of ["toggle-ongoing", "toggle-home-brief"]) {
        const item = menu.find((entry) => entry.id === id);
        expect(item).toBeDefined();
        expect(Boolean(item?.disabled)).toBe(!canOperate);
      }
    }
  });

  it("reads both tags for the menu", () => {
    expect(homeTagMenuState(withTags([HOME_BRIEF_TAG]))).toEqual({
      isOngoing: false,
      isHomeBrief: true,
    });
    expect(homeTagMenuState(withTags(["ongoing", HOME_BRIEF_TAG]))).toEqual({
      isOngoing: true,
      isHomeBrief: true,
    });
    expect(homeTagMenuState(withTags(undefined))).toEqual({ isOngoing: false, isHomeBrief: false });
    expect(hasHomeBriefTag({})).toBe(false);
  });
});

describe("setThreadTag", () => {
  const command = (tagged: boolean) =>
    threadTagCommand(ThreadId.make("t1"), HOME_BRIEF_TAG, tagged, "cmd-1");

  it("builds the server's tag command for the brief tag", () => {
    expect(command(true)).toEqual({
      type: "thread.tag.set",
      commandId: "cmd-1",
      threadId: "t1",
      tag: "home-brief",
      tagged: true,
    });
  });

  it("sends only the tag", async () => {
    const sent: boolean[] = [];
    const outcome = await setThreadTag({
      tagged: false,
      setTag: async (tagged) => {
        sent.push(tagged);
        return AsyncResult.success(undefined);
      },
    });
    expect(outcome).toEqual({ _tag: "Done" });
    expect(sent).toEqual([false]);
  });

  it("tells a refused change from one whose reply was lost", async () => {
    const error = new Error("refused");
    expect(
      await setThreadTag({
        tagged: true,
        setTag: async () => AsyncResult.failure(Cause.fail(error)),
      }),
    ).toEqual({ _tag: "TagFailed", error });
    expect(
      await setThreadTag({
        tagged: true,
        setTag: async () => AsyncResult.failure(Cause.interrupt()),
      }),
    ).toEqual({ _tag: "TagUnconfirmed", tagged: true });
    expect(
      await setThreadTag({
        tagged: false,
        setTag: async () => AsyncResult.failure(Cause.fail(error)),
        isOutcomeUnknown: () => true,
      }),
    ).toEqual({ _tag: "TagUnconfirmed", tagged: false });
  });
});
