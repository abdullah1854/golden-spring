import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2ConversationMessage, OrchestrationV2Run } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { listedHomeThreads } from "./homeLists";
import { hasHomeBriefTag } from "./homeTags";
import type { ThreadReadTarget } from "./homeThreadReads.logic";

/** Older than this, the card says the brief is stale: a daily brief has missed at least one run. */
export const BRIEF_STALE_AFTER_MS = 36 * 60 * 60 * 1000;

const OPEN_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

type RunSummary = EnvironmentThreadShell["latestRun"];

export function isRunOpen(run: RunSummary): boolean {
  return run !== null && OPEN_RUN_STATUSES.has(run.status);
}

const millis = (iso: string | null | undefined) => {
  const at = Date.parse(iso ?? "");
  return Number.isFinite(at) ? at : null;
};

/**
 * When the thread's latest brief was written, as far as its summary tells: the latest run's end,
 * or while a run is open, its start, which no earlier run can finish after.
 */
export function briefRecencyMs(thread: Pick<EnvironmentThreadShell, "latestRun" | "createdAt">) {
  const run = thread.latestRun;
  return (
    (isRunOpen(run) ? null : millis(run?.completedAt)) ??
    millis(run?.requestedAt) ??
    millis(thread.createdAt) ??
    0
  );
}

/** The listed thread tagged as the brief; with several, the one whose brief is newest. */
export function pickHomeBriefThread(
  threads: readonly EnvironmentThreadShell[],
): EnvironmentThreadShell | null {
  let picked: {
    readonly thread: EnvironmentThreadShell;
    readonly at: number;
    readonly key: string;
  } | null = null;
  for (const thread of listedHomeThreads(threads)) {
    if (!hasHomeBriefTag(thread)) continue;
    const at = briefRecencyMs(thread);
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (picked === null || at > picked.at || (at === picked.at && key < picked.key)) {
      picked = { thread, at, key };
    }
  }
  return picked?.thread ?? null;
}

/**
 * Read once per finished run. While a run is open the last brief stays as it is; a card that has
 * none yet reads once for the one before the open run.
 */
export function briefReadTarget(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "latestRun">,
): ThreadReadTarget {
  const run = thread.latestRun;
  const open = isRunOpen(run);
  return {
    key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    environmentId: thread.environmentId,
    threadId: thread.id,
    stamp:
      run === null ? "none" : `${open ? "open" : "done"}:${run.runId}:${run.completedAt ?? ""}`,
    keepOlder: open,
  };
}

export interface HomeBrief {
  readonly messageId: string;
  readonly runId: string | null;
  /** The message in full, as markdown. */
  readonly text: string;
  readonly writtenAt: string;
}

type BriefMessage = Pick<
  OrchestrationV2ConversationMessage,
  "id" | "role" | "text" | "runId" | "streaming" | "createdAt" | "updatedAt"
>;
type BriefRun = Pick<OrchestrationV2Run, "id" | "status" | "requestedAt" | "completedAt">;

const iso = (value: DateTime.Utc) => DateTime.formatIso(value);
const ms = (value: DateTime.Utc) => DateTime.toEpochMillis(value);

function lastAssistantMessage(messages: readonly BriefMessage[]): BriefMessage | null {
  let last: BriefMessage | null = null;
  for (const message of messages) {
    if (message.role !== "assistant" || message.streaming || message.text.trim() === "") continue;
    if (last === null || ms(message.createdAt) >= ms(last.createdAt)) last = message;
  }
  return last;
}

/**
 * The final assistant message of the latest completed run that has one. Without run records (an
 * older server's window), the latest finished assistant message.
 */
export function latestBrief(
  messages: readonly BriefMessage[],
  runs: readonly BriefRun[],
): HomeBrief | null {
  if (runs.length === 0) {
    const message = lastAssistantMessage(messages);
    return message === null
      ? null
      : {
          messageId: message.id,
          runId: message.runId,
          text: message.text,
          writtenAt: iso(message.updatedAt),
        };
  }
  const completed = runs
    .filter((run) => run.status === "completed")
    .toSorted(
      (left, right) =>
        ms(right.completedAt ?? right.requestedAt) - ms(left.completedAt ?? left.requestedAt),
    );
  for (const run of completed) {
    const message = lastAssistantMessage(messages.filter((entry) => entry.runId === run.id));
    if (message === null) continue;
    return {
      messageId: message.id,
      runId: run.id,
      text: message.text,
      writtenAt: iso(run.completedAt ?? message.updatedAt),
    };
  }
  return null;
}

export function isBriefStale(writtenAt: string, nowMs: number): boolean {
  const at = millis(writtenAt);
  return at !== null && nowMs - at > BRIEF_STALE_AFTER_MS;
}

/** What "Dismiss for today" remembers: this thread's brief from this run, so a new run shows again. */
export function briefIdentity(threadKey: string, brief: Pick<HomeBrief, "runId" | "messageId">) {
  return `${threadKey}\u0000${brief.runId ?? brief.messageId}`;
}

export const BRIEF_DISMISSED_KEY = "t3code:home:brief-dismissed:v1";
