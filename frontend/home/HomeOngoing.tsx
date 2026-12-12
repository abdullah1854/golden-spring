import { T, useMessages } from "gt-react";
import { BookmarkIcon } from "lucide-react";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { HomeRecapRow } from "./HomeRecapRow";
import type { RecapRow } from "./homeRecap.logic";
import {
  excerptReadTarget,
  summaryExcerpt,
  threadReadValue,
  type ThreadExcerpt,
} from "./homeThreadReads.logic";
import { useOngoingExcerpts } from "./useHomeThreadReads";

/** Where the owner left off: the latest message, two quiet lines at most. */
function OngoingExcerpt({ excerpt }: { excerpt: ThreadExcerpt }) {
  return (
    <span
      data-home-ongoing-excerpt
      className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere"
    >
      {excerpt.fromOwner && (
        <>
          <span className="font-medium text-foreground">
            <T context="the owner wrote the message that follows">You:</T>
          </span>{" "}
        </>
      )}
      {excerpt.text}
    </span>
  );
}

export function HomeOngoing({ rows, nowMs }: { rows: readonly RecapRow[]; nowMs: number }) {
  const messages = useMessages();
  // The attention cards' source first; current servers leave it out, so those rows are read once.
  const summaries = new Map(
    rows.map((row) => [row.key, summaryExcerpt(row.thread.source.latestVisibleMessage)]),
  );
  const entries = useOngoingExcerpts(
    rows.flatMap((row) => (summaries.get(row.key) ? [] : [excerptReadTarget(row.thread)])),
  );
  if (rows.length === 0)
    return (
      <p className="flex items-center gap-2 border-t py-4 text-sm text-muted-foreground">
        <BookmarkIcon aria-hidden className="size-4 shrink-0" />
        <T>
          Nothing is marked ongoing. Right-click a thread in the sidebar and choose “Mark as
          ongoing”.
        </T>
      </p>
    );
  return (
    <ul className="divide-y border-y">
      {rows.map((row) => {
        const excerpt = summaries.get(row.key) ?? threadReadValue(entries.get(row.key)) ?? null;
        return (
          <HomeRecapRow
            key={row.key}
            row={row}
            time={formatRelativeTimeLabel(row.sentAt, nowMs, messages)}
            detail={excerpt && <OngoingExcerpt excerpt={excerpt} />}
          />
        );
      })}
    </ul>
  );
}
