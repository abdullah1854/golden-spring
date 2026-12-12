import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import type { useThreadActions } from "../../hooks/useThreadActions";
import { useEnvironmentScopeDenied } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { AttentionRow } from "./homeLists";

export function HomeAttentionCard({
  row,
  label,
  now,
  supported,
  actions,
}: {
  row: AttentionRow;
  label: string;
  now: string;
  supported: boolean;
  actions: Pick<ReturnType<typeof useThreadActions>, "settleThread" | "snoozeThread">;
}) {
  const { thread } = row;
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const denied = useEnvironmentScopeDenied(thread.environmentId, AuthOrchestrationOperateScope);
  const [busy, setBusy] = useState(false);
  const gt = useGT();
  const messages = useMessages();
  const excerpt = thread.source.latestVisibleMessage?.text.trim().slice(0, 450);
  const act = async (kind: "settle" | "snooze") => {
    const reportError = (error: unknown) =>
      toastManager.add({
        type: "error",
        title: kind === "settle" ? gt`Failed to settle thread` : gt`Failed to snooze thread`,
        description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
      });
    setBusy(true);
    try {
      const choice = kind === "snooze" ? await requestCustomSnooze() : null;
      if (kind === "settle" || choice) {
        const result = choice
          ? await actions.snoozeThread(ref, choice.snoozedUntil)
          : await actions.settleThread(ref);
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result))
          reportError(squashAtomCommandFailure(result));
      }
    } catch (error) {
      reportError(error);
    }
    setBusy(false);
  };
  return (
    <article className="min-w-0 rounded-xl border bg-card px-5 py-4 text-card-foreground">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{row.project.title}</span>
        <span>{label}</span>
      </div>
      <h3 className="mt-2 text-lg leading-tight font-semibold tracking-tight wrap-anywhere">
        {thread.title}
      </h3>
      {excerpt && (
        <p className="mt-2 line-clamp-3 text-sm leading-relaxed whitespace-pre-line text-muted-foreground wrap-anywhere">
          {excerpt}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-1">
        <Button
          size="sm"
          variant="secondary"
          render={<Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} />}
        >
          <T>Open thread</T>
        </Button>
        {supported && !denied && (
          <>
            {canSnooze(thread, { now }) && (
              <Button
                size="sm"
                variant="ghost-muted"
                disabled={busy}
                onClick={() => void act("snooze")}
              >
                <T>Snooze</T>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => void act("settle")}
            >
              <T>Mark done</T>
            </Button>
          </>
        )}
      </div>
    </article>
  );
}
