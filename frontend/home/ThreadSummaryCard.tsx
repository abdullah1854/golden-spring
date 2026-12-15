import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ListChecksIcon,
  RefreshCwIcon,
} from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";
import "./threadSummary.css";
import { useQuietThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNowMinute } from "../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { threadRevision, type SummaryPage, type SavedBrief } from "./threadSummary.logic";
import { cancelBrief, clearBrief, generateBrief, useThreadBrief } from "./threadSummaryStore";

function SummaryContent({ saved, stale }: { saved: SavedBrief; stale: boolean }) {
  const { summary } = saved;
  const gt = useGT();
  const messages = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const stamp = new Date(saved.createdAt).toISOString();
  const status = {
    complete: gt`Complete`,
    waiting: gt`Waiting`,
    active: gt`In progress`,
    blocked: gt`Blocked`,
    unclear: gt`Review needed`,
  }[summary.status];
  return (
    <div
      data-brief-result
      className="flex min-w-0 flex-col gap-3 text-xs leading-relaxed wrap-anywhere"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs font-medium tabular-nums text-muted-foreground">
        <span
          className={cn(
            stale
              ? "text-warning-foreground"
              : summary.status === "complete"
                ? "text-success-foreground"
                : "text-primary",
          )}
        >
          {stale ? gt`New activity · refresh` : status}
        </span>
        <time dateTime={stamp}>{formatRelativeTimeLabel(stamp, now, messages)}</time>
      </div>
      <div className="rounded-lg border border-primary/25 bg-primary/8 px-2.5 py-2">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-primary">
          {summary.next ? (
            <ArrowRightIcon className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <CheckIcon className="size-3.5 shrink-0" aria-hidden />
          )}
          {stale ? gt`Earlier recommendation` : gt`What to do next`}
        </div>
        <p className="font-medium text-foreground">
          {summary.next ?? gt`No action needed from you right now.`}
        </p>
      </div>
      <p className="text-foreground">{summary.overview}</p>
      {summary.points.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-foreground">
            <T>Key points</T>
          </h4>
          <ul className="flex list-disc flex-col gap-1.5 ps-4 text-foreground/90 marker:text-primary">
            {summary.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      )}
      {summary.open.length > 0 && (
        <div className="border-t border-border/60 pt-2">
          <h4 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <CircleAlertIcon className="size-3.5 shrink-0 text-warning-foreground" aria-hidden />
            <T>Still open</T>
          </h4>
          <ul className="flex list-disc flex-col gap-1.5 ps-4 text-foreground/90 marker:text-warning-foreground">
            {summary.open.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="text-2xs text-muted-foreground">{gt`${{ count: saved.messages }} messages · Gemini 4 Neon`}</div>
    </div>
  );
}

function SummaryErrorText({ code }: { code: string }) {
  const gt = useGT();
  const message = () => {
    switch (code) {
      case "empty":
        return gt`There are no messages to summarize yet.`;
      case "incomplete":
        return gt`Couldn’t read the whole conversation. Reconnect to its machine and retry.`;
      case "busy":
        return gt`Another summary is being prepared. Try again when it finishes.`;
      case "large":
        return gt`This conversation exceeds the safe summary size. No partial summary was saved.`;
      case "auth":
      case "model":
        return gt`Gemini 4 Neon is unavailable. Check the Antigravity sign-in on this Mac.`;
      case "quota":
        return gt`Gemini 4 Neon has reached a usage limit. Try again after it resets.`;
      case "restore":
        return gt`The saved summary could not be opened. Generate a fresh one.`;
      case "clear":
        return gt`Couldn’t remove this summary from local storage.`;
      case "tools":
        return gt`Generation stopped because the model requested a tool. Summaries use text only.`;
      case "timeout":
        return gt`The summary timed out. You can retry.`;
      case "pairing":
        return gt`This build has no summary pairing. Rebuild with --summaries on this Mac.`;
      case "rejected":
        return gt`Check your system clock and use the summary build created on this Mac.`;
      case "desktop":
        return gt`Open this thread in the paired T3 desktop app to use summaries.`;
      case "offline":
        return gt`Start the local summary helper on this Mac, then try again.`;
      default:
        return gt`Gemini couldn’t finish this summary. Try again.`;
    }
  };
  return (
    <p role="alert" className="text-xs leading-relaxed text-warning-foreground">
      {message()}
    </p>
  );
}

export function ThreadSummaryCard({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  const shell = useQuietThreadShell(threadRef);
  const scope = scopedThreadKey(threadRef);
  const { stage, count, saved, error, memoryOnly } = useThreadBrief(scope);
  const busy = stage === "reading" || stage === "generating";
  const revision = shell ? threadRevision(shell) : null;
  const stale = !!saved && revision !== null && saved.revision !== revision;
  const load = useAtomCommand(orchestrationEnvironment.threadTranscript, {
    reportFailure: false,
    reportDefect: false,
  });
  const loadPage = useAtomCommand(orchestrationEnvironment.threadBriefPage, {
    reportFailure: false,
    reportDefect: false,
  });
  const generate = () => {
    if (!revision || busy) return;
    const { environmentId, threadId } = threadRef;
    const read = async (cursor: string | null, signal: AbortSignal): Promise<SummaryPage> => {
      if (cursor === null && (shell?.visibleItemCount ?? 0) < 1000) {
        const result = await load({ environmentId, input: { threadId } }, { signal });
        if (result._tag === "Success") {
          if (result.value.threadId !== threadId) throw new Error("incomplete");
          return { items: result.value.items, more: false, cursor: null };
        }
        const reason = squashAtomCommandFailure(result);
        if (
          !reason ||
          typeof reason !== "object" ||
          !("reason" in reason) ||
          reason.reason !== "thread_transcript_too_large"
        )
          throw new Error("incomplete");
      }
      const page = await loadPage({ environmentId, input: { threadId, cursor } }, { signal });
      if (page._tag !== "Success") throw new Error("incomplete");
      return page.value;
    };
    void generateBrief(scope, revision, read);
  };
  return (
    <section
      data-thread-summary
      data-brief-stage={stage}
      className="isolate min-w-0 overflow-hidden rounded-2xl border border-border bg-card text-foreground"
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
        className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3.5 py-3 text-left text-sm font-semibold hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ListChecksIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate">
          <T>Thread summary</T>
        </span>
        {!expanded && busy ? (
          <Spinner size="sm" />
        ) : !expanded && stale ? (
          <span className="text-2xs font-medium text-warning-foreground">
            <T>New activity</T>
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3.5 text-muted-foreground", !expanded && "-rotate-90")}
        />
      </button>
      <div id={id} hidden={!expanded}>
        {expanded && (
          <div className="flex min-w-0 flex-col gap-2.5 px-3.5 pb-3.5">
            {saved ? (
              <SummaryContent saved={saved} stale={stale} />
            ) : !busy && stage !== "restoring" ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Generate a summary with Gemini 4 Neon. This sends the thread’s text to Google.
                  Check for sensitive details first.
                </T>
              </p>
            ) : null}
            {error && <SummaryErrorText code={error} />}
            {memoryOnly && (
              <p className="text-2xs text-muted-foreground">
                <T>Available for this session only.</T>
              </p>
            )}
            {busy || stage === "restoring" ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner size="sm" />
                <span role="status" className="min-w-0 flex-1">
                  {stage === "restoring"
                    ? gt`Opening summary…`
                    : stage === "reading"
                      ? count
                        ? gt`Read ${{ count }} messages…`
                        : gt`Reading thread…`
                      : gt`Summarizing with Neon…`}
                </span>
                {busy && (
                  <Button size="xs" variant="ghost-muted" onClick={() => cancelBrief(scope)}>
                    <T>Cancel</T>
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <Button
                  data-generate-brief
                  size="sm"
                  variant={saved && !stale ? "outline" : "default"}
                  disabled={!revision}
                  className="flex-1"
                  onClick={generate}
                >
                  {saved && <RefreshCwIcon className="size-3.5" aria-hidden />}
                  {error ? gt`Try again` : saved ? gt`Refresh` : gt`Generate summary`}
                </Button>
                {(saved || error === "restore") && (
                  <Button size="xs" variant="ghost-muted" onClick={() => clearBrief(scope)}>
                    <T>Clear</T>
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
