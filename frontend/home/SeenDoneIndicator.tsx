import { CheckIcon } from "lucide-react";

import { useDeadlinePassed } from "../../hooks/useDeadline";

/**
 * A quiet check on a grouped row whose finished run was already opened, until a day after it
 * finished. A leaf, so only it re-renders when the day runs out; older runs arm no timer at all.
 * Decorative: it sits inside the row's own labelled button, so a role or label here would never be
 * announced, and the row's trailing slot hides while hovered, so it cannot carry a tooltip.
 */
export function SeenDoneIndicator(props: { readonly deadlineMs: number | null }) {
  const expired = useDeadlinePassed(props.deadlineMs);
  if (props.deadlineMs === null || expired) return null;
  return (
    <span
      aria-hidden
      data-home-seen-done
      className="inline-flex items-center text-success-foreground/60"
    >
      <CheckIcon className="size-3 shrink-0" />
    </span>
  );
}
