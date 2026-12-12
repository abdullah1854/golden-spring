import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { readEnvironmentSupportsAutoSettleOptOut } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  ongoingTagCommand,
  setThreadOngoing,
  type SetThreadOngoingOutcome,
} from "./ongoingThreads";

function reportOutcome(outcome: SetThreadOngoingOutcome) {
  if (outcome._tag === "TagFailed") {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Failed to update ongoing state")),
        description: thrownErrorMessage(outcome.error, m) ?? m(msg("An error occurred.")),
      }),
    );
  } else if (outcome._tag === "TagUnconfirmed") {
    toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: m(msg("Could not confirm the ongoing change")),
        description: outcome.ongoing
          ? m(
              msg(
                "The connection dropped before the server replied. If the thread shows as ongoing, set Auto-settle behavior to Never from the thread menu where it is offered. If it does not, mark it again.",
              ),
            )
          : m(
              msg(
                "The connection dropped before the server replied. If the thread still shows as ongoing, clear it again.",
              ),
            ),
      }),
    );
  } else if (outcome._tag === "AutoSettleFailed") {
    const reason = thrownErrorMessage(outcome.error, m);
    const advice = m(
      msg(
        "It can still settle after days without activity. Set Auto-settle behavior to Never from the thread menu.",
      ),
    );
    toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: m(msg("Marked as ongoing, but auto-settle is still on")),
        description: reason === null ? advice : `${reason} ${advice}`,
      }),
    );
  }
}

/** Marks or clears Ongoing, and tells the owner when only part of a mark went through. */
export function useSetThreadOngoing(
  setThreadAutoSettle: (
    target: ScopedThreadRef,
    enabled: boolean,
  ) => Promise<AtomCommandResult<unknown, unknown>>,
) {
  const dispatch = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  return async (
    thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "autoSettleDisabledAt">,
    ongoing: boolean,
  ) => {
    const outcome = await setThreadOngoing({
      ongoing,
      autoSettleDisabled: thread.autoSettleDisabledAt != null,
      supportsAutoSettleOptOut: readEnvironmentSupportsAutoSettleOptOut(thread.environmentId),
      setTag: (tagged) =>
        dispatch({
          environmentId: thread.environmentId,
          input: ongoingTagCommand(thread.id, tagged, randomUUID()),
        }),
      disableAutoSettle: () =>
        setThreadAutoSettle(scopeThreadRef(thread.environmentId, thread.id), false),
    });
    reportOutcome(outcome);
    return outcome;
  };
}
