import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";
import { serverEnvironment } from "../../state/server";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatElapsedDurationLabel } from "../../timestampFormat";
import { InlineButton } from "../ui/button";
import type { buildHomeLists } from "./homeLists";
import { buildHomeTimeline, laneBar, type HomeLane } from "./homeTimeline.logic";

function Lane({
  lane,
  project,
  earliest,
  now,
}: {
  lane: HomeLane;
  project?: string;
  earliest: number;
  now: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { thread } = lane;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(thread.environmentId));
  const provider = providers?.find(
    (entry) => entry.instanceId === thread.modelSelection.instanceId,
  );
  const model = provider?.models.find((entry) => entry.slug === thread.modelSelection.model);
  const providerLabel = provider
    ? resolveProviderInstanceDisplayName(provider)
    : thread.modelSelection.instanceId;
  const modelLabel = model
    ? getTriggerDisplayModelName(model, provider?.driver)
    : formatModelSlugName(thread.modelSelection.model);
  const subagents = thread.runningSubagentCount ?? 0;
  const bar = laneBar(lane, earliest, now);
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
      className="block rounded-md px-2 py-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className={project === undefined ? "ml-4 border-l pl-2.5" : ""}>
        <div className="flex items-baseline gap-2">
          <span
            className={
              project === undefined
                ? "min-w-0 flex-1 truncate text-sm"
                : "min-w-0 flex-1 truncate font-medium"
            }
          >
            {thread.title}
          </span>
          {lane.place !== null && (
            <span
              className="rounded bg-muted px-1.5 text-xs tabular-nums"
              aria-label={gt`Finish order ${{ place: lane.place }}`}
            >
              #{lane.place}
            </span>
          )}
          <span className="text-xs tabular-nums text-muted-foreground">
            {lane.start === null
              ? gt`In progress`
              : formatElapsedDurationLabel(
                  new Date(lane.start).toISOString(),
                  lane.end ?? now,
                  messages,
                )}
          </span>
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {project && <>{project} · </>}
          {providerLabel} · {modelLabel}
          {project && subagents > 0 && (
            <>
              {" "}
              ·{" "}
              {subagents === 1
                ? gt`1 subagent running`
                : gt`${{ count: subagents }} subagents running`}
            </>
          )}
        </div>
      </div>
      <div
        aria-hidden
        className={
          project === undefined
            ? "relative mt-1.5 h-1 rounded-full bg-muted"
            : "relative mt-2 h-1.5 rounded-full bg-muted"
        }
      >
        {bar && (
          <div
            style={bar}
            className={
              lane.end === null
                ? "absolute h-full rounded-full bg-primary/75"
                : "absolute h-full rounded-full bg-muted-foreground/55"
            }
          />
        )}
      </div>
    </Link>
  );
}

export function HomeTimeline({
  moving,
  threads,
  now,
}: {
  moving: ReturnType<typeof buildHomeLists>["moving"];
  threads: readonly EnvironmentThreadShell[];
  now: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const groups = buildHomeTimeline(moving, threads);
  const visible = groups.map((group) => ({
    ...group,
    shown: expanded.has(group.parent.key) ? group.children : group.children.slice(0, 5),
  }));
  let earliest = now;
  for (const { parent, shown } of visible) {
    earliest = Math.min(earliest, parent.start ?? now);
    for (const child of shown) earliest = Math.min(earliest, child.start ?? now);
  }
  const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  if (!groups.length)
    return (
      <p className="border-t py-4 text-sm text-muted-foreground">
        <T>No threads are running.</T>
      </p>
    );
  return (
    <div className="border-y">
      <div className="flex justify-between px-2 pt-2 text-xs tabular-nums text-muted-foreground">
        <time>{clock.format(earliest)}</time>
        <span>
          <T>Now</T>
        </span>
      </div>
      <ul className="divide-y">
        {visible.map(({ parent, project, children, shown }) => (
          <li key={parent.key} className="py-1.5">
            <Lane lane={parent} project={project} earliest={earliest} now={now} />
            {shown.length > 0 && (
              <ul>
                {shown.map((child) => (
                  <li key={child.key}>
                    <Lane lane={child} earliest={earliest} now={now} />
                  </li>
                ))}
              </ul>
            )}
            {children.length > 5 && (
              <InlineButton
                tone="muted"
                className="ml-6"
                aria-expanded={expanded.has(parent.key)}
                onClick={() => {
                  const next = new Set(expanded);
                  if (next.has(parent.key)) next.delete(parent.key);
                  else next.add(parent.key);
                  setExpanded(next);
                }}
              >
                {expanded.has(parent.key)
                  ? gt`Show fewer`
                  : gt`Show ${{ count: children.length - 5 }} more`}
              </InlineButton>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
