import { useAtomValue } from "@effect/atom-react";
import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { ORCHESTRATION_V2_WS_METHODS, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import { msg, useGT, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentIdentities } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { formatElapsedDurationLabel } from "../../timestampFormat";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { WorkingDuration } from "../sidebar/WorkingDuration";
import type { NowShelfEntry } from "./nowShelf.logic";

// This query is mounted only by the shared tooltip. A hover never marks the thread read.
const activityQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "home:now:activity",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 5_000,
});

const activities: Partial<Record<OrchestrationV2TurnItem["type"], string>> = {
  command_execution: msg("Command"),
  file_change: msg("File changes"),
  file_search: msg("File search"),
  web_search: msg("Web search"),
  dynamic_tool: msg("Tool call"),
  assistant_message: msg("Agent reply"),
  proposed_plan: msg("Proposed plan"),
  todo_list: msg("Task list"),
  subagent: msg("Subagent"),
  approval_request: msg("Approval requested"),
  user_input_request: msg("Input requested"),
  checkpoint: msg("Checkpoint"),
  compaction: msg("Compaction"),
  error: msg("Error"),
  handoff: msg("Handoff"),
};

export function NowActivityCard({ entry, word }: { entry: NowShelfEntry; word: string }) {
  const gt = useGT();
  const messages = useMessages();
  const ref = scopeThreadRef(entry.environmentId, entry.threadId);
  const thread = useThreadShell(ref);
  const machine = useEnvironmentIdentities().find(
    (item) => item.environmentId === entry.environmentId,
  )?.label;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(entry.environmentId));
  const selection = thread?.modelSelection;
  const provider = providers?.find((item) => item.instanceId === selection?.instanceId);
  const model = provider?.models.find((item) => item.slug === selection?.model);
  const modelName = model
    ? getTriggerDisplayModelName(model, provider?.driver)
    : selection
      ? formatModelSlugName(selection.model)
      : null;
  const runId = thread?.runtime?.activeRunId;
  const query = useEnvironmentQuery(
    runId && entry.startedAt !== null
      ? activityQuery({
          environmentId: entry.environmentId,
          input: {
            threadId: entry.threadId,
            fields: ["turnItems"],
            acceptPrunedOffWindowMessages: true,
          },
        })
      : null,
    messages,
  );
  // Ignore previous turns and internal text. Never place raw commands or tool output in a hover.
  let latest: OrchestrationV2TurnItem | null = null;
  for (const item of query.data?.turnItems ?? []) {
    if (item.runId !== runId || !activities[item.type]) continue;
    if (
      latest === null ||
      DateTime.toEpochMillis(item.updatedAt) >= DateTime.toEpochMillis(latest.updatedAt)
    )
      latest = item;
  }
  const activity = latest && activities[latest.type];
  const now = toServerClock(
    entry.environmentId,
    useSyncExternalStore(secondTick.subscribe, secondTick.getSnapshot, secondTick.getSnapshot),
  );
  const reference =
    entry.waitingSince ?? (latest ? DateTime.formatIso(latest.updatedAt) : thread?.updatedAt);
  const justNow = reference !== undefined && now - Date.parse(reference) < 5000;
  const age = reference ? formatElapsedDurationLabel(reference, now, messages) : "";
  const since = entry.waitingSince ?? entry.startedAt;
  const state =
    latest?.status === "running"
      ? gt`In progress`
      : latest?.status === "completed"
        ? gt`Completed`
        : latest?.status === "failed"
          ? gt`Failed`
          : null;
  return (
    <div data-now-activity className="flex max-w-72 min-w-52 flex-col gap-2 px-1 py-1.5 text-xs">
      <span className="line-clamp-2 font-semibold wrap-anywhere text-foreground">
        {entry.title}
      </span>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          {word}
          {since && (
            <>
              {" "}
              · <WorkingDuration startedAt={since} environmentId={entry.environmentId} />
            </>
          )}
        </span>
        {machine && <span className="max-w-full truncate text-muted-foreground">{machine}</span>}
      </div>
      {modelName && <span className="truncate text-muted-foreground">{modelName}</span>}
      {thread?.group && thread.group.name !== entry.place && (
        <span className="truncate text-muted-foreground">{thread.group.name}</span>
      )}
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
        <span className="text-foreground">
          {entry.waitingSince
            ? gt`Waiting for you`
            : activity
              ? [messages(activity), state].filter(Boolean).join(" · ")
              : query.isPending
                ? gt`Checking activity…`
                : gt`Last thread update`}
        </span>
        {age && (
          <span className="text-muted-foreground tabular-nums">
            {entry.waitingSince
              ? justNow
                ? gt`Requested just now`
                : gt`Requested ${{ duration: age }} ago`
              : justNow
                ? gt`Updated just now`
                : gt`Updated ${{ duration: age }} ago`}
          </span>
        )}
      </div>
    </div>
  );
}
