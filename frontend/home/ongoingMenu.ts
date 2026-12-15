import type { ContextMenuItem } from "@t3tools/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import type { ThreadActionMenuState } from "../threadActionMenu.logic";
import { hasHomeBriefTag } from "./homeTags";
import { hasOngoingTag } from "./ongoingThreads";

/** The thread menu items Home adds, each a server-side thread tag. */
export type HomeTagMenuId = "toggle-ongoing" | "toggle-home-brief";

type TaggedThread = Parameters<typeof hasOngoingTag>[0];

/** What a thread menu passes for the items below. */
export function homeTagMenuState(thread: TaggedThread) {
  return { isOngoing: hasOngoingTag(thread), isHomeBrief: hasHomeBriefTag(thread) };
}

/**
 * Clear stays on any tagged thread, settled or not, so the mark is never a one-way door. Mark is
 * not offered on a settled thread, where it would not show. The brief shows on Home settled or
 * not, so both of its items are offered either way.
 */
export function buildHomeTagMenuItems(
  state: Pick<ThreadActionMenuState, "isOngoing" | "isHomeBrief" | "isSettled"> & {
    readonly supports: Pick<ThreadActionMenuState["supports"], "pinning">;
  },
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<HomeTagMenuId>> {
  // The server config gates pinning too: it says the environment is connected and answering.
  if (!state.supports.pinning) return [];
  const items: ContextMenuItem<HomeTagMenuId>[] = [];
  if (state.isOngoing === true) {
    items.push({ id: "toggle-ongoing", label: resolve(msg("Clear ongoing")), icon: "bookmark" });
  } else if (state.isOngoing === false && !state.isSettled) {
    items.push({ id: "toggle-ongoing", label: resolve(msg("Mark as ongoing")), icon: "bookmark" });
  }
  if (state.isHomeBrief !== undefined) {
    items.push({
      id: "toggle-home-brief",
      label: state.isHomeBrief
        ? resolve(msg("Stop showing on Home as brief"))
        : resolve(msg("Show on Home as brief")),
      icon: "message-square",
    });
  }
  return items;
}
