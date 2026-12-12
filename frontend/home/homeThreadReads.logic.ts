import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { subagentCardDetail } from "@t3tools/client-runtime/state/subagent-display";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type {
  EnvironmentId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2LatestVisibleMessageSummary,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/** One thread Home reads once through the bounded snapshot, and again only when `stamp` moves. */
export interface ThreadReadTarget {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly stamp: string;
  /** An answer for an older stamp is enough; set while a run is open so it is not read mid-run. */
  readonly keepOlder?: boolean;
}

export type ThreadReadEntry<T> =
  | { readonly status: "ready"; readonly stamp: string; readonly value: T }
  | {
      readonly status: "failed";
      readonly stamp: string;
      readonly failedAt: number;
      /** The last answer this thread gave, still worth showing. */
      readonly previous: T | undefined;
    };

export function threadReadNeeded(
  entry: ThreadReadEntry<unknown> | undefined,
  target: Pick<ThreadReadTarget, "stamp" | "keepOlder">,
  nowMs: number,
  retryAfterMs: number,
): boolean {
  if (entry === undefined) return true;
  if (entry.stamp !== target.stamp) return !(target.keepOlder === true && entry.status === "ready");
  return entry.status === "failed" && nowMs - entry.failedAt >= retryAfterMs;
}

/** What a thread's entry shows: its answer, or after a failed read the answer before it. */
export function threadReadValue<T>(entry: ThreadReadEntry<T> | undefined): T | undefined {
  if (entry === undefined) return undefined;
  return entry.status === "ready" ? entry.value : entry.previous;
}

export function failedThreadRead<T>(
  entry: ThreadReadEntry<T> | undefined,
  stamp: string,
  failedAt: number,
): ThreadReadEntry<T> {
  return { status: "failed", stamp, failedAt, previous: threadReadValue(entry) };
}

/** The latest visible message as one quiet line: who sent it, and its text without markdown. */
export interface ThreadExcerpt {
  /** The owner typed it, as opposed to an agent, an automation, a guest or the assistant. */
  readonly fromOwner: boolean;
  readonly text: string;
}

// Enough for two lines at any width Home has; the row clamps the rest.
const EXCERPT_MAX_CHARS = 400;

/** The app's own preview cleanup (links to their labels, no bullets, headings or emphasis). */
export function excerptText(text: string): string | null {
  const cleaned = subagentCardDetail(text);
  if (cleaned === null) return null;
  const characters = Array.from(cleaned);
  return characters.length > EXCERPT_MAX_CHARS
    ? characters.slice(0, EXCERPT_MAX_CHARS).join("")
    : cleaned;
}

type ExcerptMessage = Pick<
  OrchestrationV2ConversationMessage,
  | "id"
  | "role"
  | "text"
  | "streaming"
  | "createdAt"
  | "createdBy"
  | "creationSource"
  | "scheduledTaskId"
  | "context"
  | "workflowScript"
  | "idleCompaction"
>;

/**
 * The newest finished user or assistant message with words in it. Streaming replies, workflow
 * scripts and the compactions T3 Code sends on its own are not what the owner left off at.
 */
export function latestVisibleExcerpt(messages: readonly ExcerptMessage[]): ThreadExcerpt | null {
  let latest: (ThreadExcerpt & { readonly at: number }) | null = null;
  for (const message of messages) {
    if (message.streaming || message.workflowScript || message.idleCompaction !== undefined) {
      continue;
    }
    let fromOwner = false;
    let raw: string;
    if (message.role === "assistant") {
      raw = message.text;
    } else if (message.role === "user") {
      const presentation = resolveUserMessagePresentation(message);
      raw = presentation.text;
      fromOwner = presentation.attribution === null;
    } else {
      continue;
    }
    const text = excerptText(raw);
    if (text === null) continue;
    const at = DateTime.toEpochMillis(message.createdAt);
    if (latest === null || at >= latest.at) latest = { fromOwner, text, at };
  }
  return latest === null ? null : { fromOwner: latest.fromOwner, text: latest.text };
}

/**
 * The thread summary's own latest message, which the attention cards read. Current servers leave it
 * out of thread summaries, so Home reads the thread when it is null. The summary does not say who
 * sent a user message, so one reads as the owner's.
 */
export function summaryExcerpt(
  summary: Pick<OrchestrationV2LatestVisibleMessageSummary, "role" | "text"> | null,
): ThreadExcerpt | null {
  if (summary === null || (summary.role !== "user" && summary.role !== "assistant")) return null;
  const text = excerptText(summary.text);
  return text === null ? null : { fromOwner: summary.role === "user", text };
}

type StampedThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "latestRun" | "latestUserMessageAt"
>;

/** Moves when the owner sends, a run starts, or a run finishes: each can change the last message. */
export function excerptReadTarget(thread: StampedThread): ThreadReadTarget {
  const run = thread.latestRun;
  return {
    key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    environmentId: thread.environmentId,
    threadId: thread.id,
    stamp: [thread.latestUserMessageAt ?? "", run?.runId ?? "", run?.completedAt ?? ""].join("|"),
  };
}

export function threadReadTargetsKey(targets: readonly ThreadReadTarget[]): string {
  return targets
    .map((target) => `${target.key}\u0000${target.stamp}\u0000${target.keepOlder ? 1 : 0}`)
    .join("\u0001");
}
