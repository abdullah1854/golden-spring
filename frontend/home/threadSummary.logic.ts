import type { OrchestrationV2ProjectedTurnItem, OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

export const SUMMARY_MODEL = "gemini-4-neon";
export interface SummaryRecord {
  readonly role: "user" | "assistant" | "other" | "plan" | "activity";
  readonly text: string;
}
export interface SummaryPage {
  readonly items: readonly OrchestrationV2ProjectedTurnItem[];
  readonly cursor: string | null;
  readonly more: boolean;
}
export interface ThreadBrief {
  readonly overview: string;
  readonly next: string | null;
  readonly points: readonly string[];
  readonly open: readonly string[];
  readonly status: "waiting" | "active" | "complete" | "blocked" | "unclear";
}
export interface SavedBrief {
  readonly summary: ThreadBrief;
  readonly createdAt: number;
  readonly messages: number;
  readonly sections: number;
  readonly revision: string;
}
export function validBrief(value: unknown): value is ThreadBrief {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ThreadBrief>;
  const line = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.length <= 750;
  return (
    ["waiting", "active", "complete", "blocked", "unclear"].includes(item.status ?? "") &&
    line(item.overview) &&
    (item.next === null || line(item.next)) &&
    Array.isArray(item.points) &&
    item.points.length <= 5 &&
    item.points.every(line) &&
    Array.isArray(item.open) &&
    item.open.length <= 3 &&
    item.open.every(line)
  );
}
export function validSavedBrief(value: unknown): value is SavedBrief {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<SavedBrief>;
  return (
    validBrief(record.summary) &&
    typeof record.revision === "string" &&
    typeof record.createdAt === "number" &&
    Number.isFinite(record.createdAt) &&
    Number.isInteger(record.messages) &&
    Number.isInteger(record.sections)
  );
}
export function threadRevision(thread: EnvironmentThreadShell): string {
  return JSON.stringify([
    thread.latestRun?.runId,
    thread.latestRun?.status,
    thread.latestRun?.completedAt,
    thread.latestUserMessageAt,
    thread.visibleItemCount,
    thread.source?.pendingRuntimeRequest?.id,
    thread.hasPendingApprovals,
    thread.hasPendingUserInput,
    thread.pendingSubagentRequest,
  ]);
}

// Text only. Neither an attachment nor a credential, command output or hidden reasoning
// record belongs in a handoff. Also mask recognizable secrets pasted into prose.
export function redactSummaryText(value: string): string {
  return value
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
      "[private key removed]",
    )
    .replace(/\b(?:data:[^\s,]+;base64,)[\w+/=]+/gi, "[attachment removed]")
    .replace(/\b(?:Bearer|Basic)\s+[\w.+/=_:-]{6,}/gi, "[credential removed]")
    .replace(
      /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{14,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[\w-]{16,}|xox[baprs]-[\w-]{12,}|AIza[\w-]{25,}|AKIA[A-Z0-9]{16}|eyJ[\w-]{8,}\.[\w-]+\.[\w-]+)\b/g,
      "[credential removed]",
    )
    .replace(
      /(["']?\b(?:password|passwd|pwd|api[-_ ]?key|secret|access[-_ ]?token|authorization|client[-_ ]?secret|refresh[-_ ]?token|private[-_ ]?key|token|otp|passcode|cookie|set-cookie)\b["']?\s*(?:[:=]|is\b)\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
      "$1[redacted]",
    )
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(
      /([?&](?:sig|signature|key|code|token|auth|x-amz-signature)=)[^&#\s]+/gi,
      "$1[redacted]",
    )
    .replace(/\/Users\/[^/\s]+\//g, "~/")
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, "[email removed]")
    .trim();
}

function textRecord(role: SummaryRecord["role"], value: string): SummaryRecord | null {
  const text = redactSummaryText(value);
  return text ? { role, text } : null;
}
function messageFor(item: OrchestrationV2TurnItem): SummaryRecord | null {
  switch (item.type) {
    case "user_message": {
      if (item.workflowScript || item.idleCompaction) return null;
      if (item.textOmitted) throw new Error("incomplete");
      const visible = resolveUserMessagePresentation({ ...item, id: item.messageId, role: "user" });
      return textRecord(visible.attribution === null ? "user" : "other", visible.text);
    }
    case "assistant_message":
      if (item.textOmitted) throw new Error("incomplete");
      return textRecord(
        "assistant",
        item.streaming ? "[Draft in progress] " + item.text : item.text,
      );
    case "proposed_plan":
      return textRecord("plan", "Proposed, not evidence of completion: " + item.markdown);
    case "todo_list":
      return textRecord(
        "plan",
        item.steps.map((step) => step.status + " · " + step.text).join("\n"),
      );
    case "user_input_request": {
      const questions = item.questions.map((q) => q.question).join(" ");
      const answers = Object.values(item.questionAnswer?.answers ?? {}).flatMap((value) =>
        typeof value === "string"
          ? [value]
          : Array.isArray(value)
            ? value.filter((v) => typeof v === "string")
            : [],
      );
      return textRecord(
        "activity",
        `Question (${item.status}): ${questions}${answers.length ? "\nResponse: " + answers.join(" / ") : ""}`,
      );
    }
    case "approval_request":
      return textRecord("activity", `Approval request (${item.requestKind}, ${item.status}).`);
    case "notification":
      return textRecord("activity", item.outcome + " · " + item.summary);
    case "error":
      return { role: "activity", text: item.type };
    case "run_interrupt_result":
      return { role: "activity", text: item.type };
    default:
      return null;
  }
}
export function summaryRecords(items: readonly OrchestrationV2ProjectedTurnItem[]) {
  const records: SummaryRecord[] = [];
  const events = new Map<string, number>();
  const flush = () => {
    if (events.size > 0) {
      records.push({
        role: "activity",
        text: Array.from(events, ([kind, n]) => n + " " + kind).join(", "),
      });
      events.clear();
    }
  };
  for (const row of items) {
    const { item } = row;
    if (item.deferredWork) throw new Error("incomplete");
    if (
      item.type === "command_execution" ||
      item.type === "file_change" ||
      item.type === "dynamic_tool" ||
      item.type === "web_search" ||
      item.type === "subagent"
    ) {
      const kind =
        item.type.replaceAll("_", " ") +
        " (" +
        (item.type === "command_execution" && item.exitCode != null && item.exitCode !== 0
          ? "failed"
          : item.status) +
        ")";
      events.set(kind, (events.get(kind) ?? 0) + 1);
      continue;
    }
    const record = messageFor(item);
    if (record) {
      flush();
      records.push(record);
    }
  }
  flush();
  return records;
}

// Pages arrive newest first. Only retain safe text from prior pages, never the tool payloads.
export async function readSummaryHistory(
  read: (cursor: string | null) => Promise<SummaryPage>,
  signal: AbortSignal,
  onProgress: (n: number) => void,
) {
  const pages: SummaryRecord[][] = [];
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  let total = 0;
  let messages = 0;
  for (;;) {
    signal.throwIfAborted();
    const page: SummaryPage = await read(cursor);
    signal.throwIfAborted();
    const records = summaryRecords(
      page.items.filter((row) => {
        const key = JSON.stringify([row.sourceThreadId, row.sourceItemId]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
    for (const row of records) {
      if (row.role === "user" || row.role === "assistant" || row.role === "other") messages++;
      total += row.text.length;
      if (total > 3500000) throw new Error("large");
    }
    pages.push(records);
    onProgress(messages);
    if (!page.more) break;
    if (!page.cursor || cursors.has(page.cursor)) throw new Error("incomplete");
    cursor = page.cursor;
    cursors.add(cursor);
  }
  if (!messages) throw new Error("empty");
  return { records: pages.reverse().flat(), messages };
}
