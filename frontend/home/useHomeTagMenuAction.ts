import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { HOME_BRIEF_TAG, hasHomeBriefTag, setThreadTag, threadTagCommand } from "./homeTags";
import type { HomeTagMenuId } from "./ongoingMenu";
import { hasOngoingTag } from "./ongoingThreads";
import { useSetThreadOngoing } from "./useSetThreadOngoing";

type MenuThread = Parameters<ReturnType<typeof useSetThreadOngoing>>[0] &
  Pick<EnvironmentThreadShell, "source">;

/** Runs the thread menu items Home adds. The brief only sets its tag; it never touches auto-settle. */
export function useHomeTagMenuAction(
  setThreadAutoSettle: Parameters<typeof useSetThreadOngoing>[0],
) {
  const setThreadOngoing = useSetThreadOngoing(setThreadAutoSettle);
  const dispatch = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const setHomeBrief = async (thread: MenuThread, tagged: boolean) => {
    const outcome = await setThreadTag({
      tagged,
      setTag: (next) =>
        dispatch({
          environmentId: thread.environmentId,
          input: threadTagCommand(thread.id, HOME_BRIEF_TAG, next, randomUUID()),
        }),
    });
    if (outcome._tag === "TagFailed") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to update the Home brief")),
          description: thrownErrorMessage(outcome.error, m) ?? m(msg("An error occurred.")),
        }),
      );
    } else if (outcome._tag === "TagUnconfirmed") {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Could not confirm the Home brief change")),
          description: m(
            msg(
              "The connection dropped before the server replied. Open the thread menu to see whether it changed.",
            ),
          ),
        }),
      );
    }
    return outcome;
  };
  return async (thread: MenuThread, action: HomeTagMenuId) => {
    if (action === "toggle-ongoing") await setThreadOngoing(thread, !hasOngoingTag(thread));
    else await setHomeBrief(thread, !hasHomeBriefTag(thread));
  };
}
