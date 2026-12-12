import { useMessages } from "gt-react";
import {
  BookmarkIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  describeGroupStatus,
  visibleGroupStatusChips,
  type GroupStatusSummary,
  type GroupStatusTone,
} from "./groupStatusSummary";

/** Each state's icon and text colour, shared by the heading chips and the Now shelf. */
export const STATUS_GLYPH: Record<
  GroupStatusTone,
  { readonly icon: LucideIcon; readonly className: string }
> = {
  attention: { icon: CircleAlertIcon, className: "text-warning-foreground" },
  failed: { icon: CircleAlertIcon, className: "text-error-foreground" },
  working: { icon: CircleDashedIcon, className: "text-info-foreground" },
  "done-unseen": { icon: CircleCheckIcon, className: "text-success-foreground" },
  ongoing: { icon: BookmarkIcon, className: "text-success-foreground" },
};

const CHIP_SURFACE: Record<GroupStatusTone, string> = {
  attention: "bg-warning/15",
  failed: "bg-error/15",
  working: "bg-info/15",
  "done-unseen": "bg-success/15",
  ongoing: "bg-success/10",
};

const EDGE: Record<GroupStatusTone, string> = {
  attention: "bg-warning",
  failed: "bg-error",
  working: "bg-info",
  "done-unseen": "bg-success",
  ongoing: "bg-success/60",
};

/**
 * A collapsed group heading's live states as count chips, plus an inset bar in the most urgent
 * one. The heading button must be `relative` for the bar. Renders nothing for a quiet group.
 */
export function GroupStatusBadges(props: { readonly summary: GroupStatusSummary | null }) {
  const messages = useMessages();
  const summary = props.summary;
  if (summary === null || summary.leadTone === null) return null;
  const description = describeGroupStatus(summary, messages);
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-1.5 start-0 w-0.5 rounded-full",
          EDGE[summary.leadTone],
        )}
      />
      <SharedTooltipTrigger
        render={
          <span
            data-home-group-status={summary.leadTone}
            data-working={summary.working || undefined}
            data-done-unseen={summary["done-unseen"] || undefined}
            data-ongoing={summary.ongoing || undefined}
            className="flex shrink-0 items-center gap-0.5"
          />
        }
        label={description}
      >
        {visibleGroupStatusChips(summary).map(({ tone, count }) => {
          const Icon = STATUS_GLYPH[tone].icon;
          return (
            <span
              key={tone}
              aria-hidden
              className={cn(
                "inline-flex h-4.5 shrink-0 items-center gap-0.5 rounded-full px-1 text-2xs font-medium tabular-nums",
                CHIP_SURFACE[tone],
                STATUS_GLYPH[tone].className,
              )}
            >
              <Icon className="size-2.5 shrink-0" />
              {count}
            </span>
          );
        })}
        <span className="sr-only">{description}</span>
      </SharedTooltipTrigger>
    </>
  );
}
