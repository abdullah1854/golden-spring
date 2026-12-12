import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "../threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isOngoing: false,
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

const ongoingItem = (state: Partial<ThreadActionMenuState>) =>
  buildThreadActionMenuItems({ ...baseState, ...state }).find(
    (item) => item.id === "toggle-ongoing",
  );

describe("Ongoing thread menu item", () => {
  it("offers Mark as ongoing right after the pin item", () => {
    const ids = buildThreadActionMenuItems(baseState).map((item) => item.id);
    expect(ids.slice(0, 3)).toEqual(["pin", "toggle-ongoing", "settle"]);
    expect(ongoingItem({})).toMatchObject({ label: "Mark as ongoing", icon: "bookmark" });
  });

  it("offers Clear ongoing on a tagged thread, settled or not", () => {
    expect(ongoingItem({ isOngoing: true })?.label).toBe("Clear ongoing");
    expect(ongoingItem({ isOngoing: true, isSettled: true })?.label).toBe("Clear ongoing");
  });

  it("does not offer a mark that a settled thread would not show", () => {
    expect(ongoingItem({ isSettled: true })).toBeUndefined();
  });

  it("waits for the server config, and stays off menus that do not pass the tag", () => {
    expect(ongoingItem({ supports: { ...baseState.supports, pinning: false } })).toBeUndefined();
    const { isOngoing: _omitted, ...withoutOngoing } = baseState;
    expect(
      buildThreadActionMenuItems(withoutOngoing).some((item) => item.id === "toggle-ongoing"),
    ).toBe(false);
  });

  it("is disabled for a connection that cannot change threads", () => {
    expect(ongoingItem({ canOperate: false })?.disabled).toBe(true);
    expect(ongoingItem({ canOperate: false, canTriage: true })?.disabled).toBe(true);
  });
});
