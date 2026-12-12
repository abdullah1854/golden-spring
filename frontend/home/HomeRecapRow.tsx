import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { BookmarkIcon, CircleCheckIcon, CircleDashedIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { RecapRow, RecapStatus } from "./homeRecap.logic";

// The sidebar row's own words, contexts and tokens for these states.
const STATUS = {
  working: {
    label: msg({ context: "thread status" })`Working`,
    icon: CircleDashedIcon,
    className: "text-info-foreground",
  },
  "done-unseen": {
    label: msg({ context: "thread status" })`Done`,
    icon: CircleCheckIcon,
    className: "text-success-foreground",
  },
  ongoing: {
    label: msg({ context: "thread status: ongoing task" })`Ongoing`,
    icon: BookmarkIcon,
    className: "text-success-foreground",
  },
  settled: {
    label: msg({ context: "thread status" })`Settled`,
    icon: null,
    className: "text-muted-foreground",
  },
} satisfies Record<RecapStatus, unknown>;

/**
 * One Ongoing or Today row, laid out like the Needs you rows above it. `detail` goes under the
 * title, and the status and time then line up with the row's first line.
 */
export function HomeRecapRow({
  row,
  time,
  detail,
}: {
  row: RecapRow;
  time: string;
  detail?: ReactNode;
}) {
  const messages = useMessages();
  const { thread, status } = row;
  const Icon = status === null ? null : STATUS[status].icon;
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        className={cn(
          "flex min-w-0 flex-wrap gap-x-4 gap-y-1 rounded-md px-2 py-2.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
          detail ? "items-start" : "items-center",
        )}
      >
        <div className="min-w-32 flex-1">
          <span className="block truncate text-xs text-muted-foreground">{row.project.title}</span>
          <span className="block truncate font-medium">{thread.title}</span>
          {detail}
        </div>
        {status !== null && (
          <span className={cn("inline-flex items-center gap-1 text-xs", STATUS[status].className)}>
            {Icon && <Icon aria-hidden className="size-3 shrink-0" />}
            {messages(STATUS[status].label)}
          </span>
        )}
        <time dateTime={row.sentAt} className="text-xs tabular-nums text-muted-foreground">
          {time}
        </time>
      </Link>
    </li>
  );
}
