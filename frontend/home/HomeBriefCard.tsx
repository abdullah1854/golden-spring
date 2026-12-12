import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel, formatShortTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { Button, InlineButton } from "../ui/button";
import {
  BRIEF_DISMISSED_KEY,
  briefIdentity,
  briefReadTarget,
  isBriefStale,
  isRunOpen,
  pickHomeBriefThread,
  type HomeBrief,
} from "./homeBrief.logic";
import { readHomePreference, writeHomePreference } from "./homePreferences";
import { threadReadValue } from "./homeThreadReads.logic";
import { useHomeBriefEntry } from "./useHomeThreadReads";

type BriefProject = {
  readonly environmentId: string;
  readonly id: string;
  readonly workspaceRoot: string;
};

/**
 * The latest brief from the thread tagged as the Home brief, in full. Nothing renders without
 * such a thread, or until its first brief has been read.
 */
export function HomeBriefCard({
  threads,
  projects,
  nowMs,
}: {
  threads: readonly EnvironmentThreadShell[];
  projects: readonly BriefProject[];
  nowMs: number;
}) {
  const thread = pickHomeBriefThread(threads);
  if (thread === null) return null;
  const project = projects.find(
    (entry) => entry.environmentId === thread.environmentId && entry.id === thread.projectId,
  );
  return (
    <BriefCard
      key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
      thread={thread}
      cwd={thread.worktreePath ?? project?.workspaceRoot}
      nowMs={nowMs}
    />
  );
}

function BriefCard({
  thread,
  cwd,
  nowMs,
}: {
  thread: EnvironmentThreadShell;
  cwd: string | undefined;
  nowMs: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const target = briefReadTarget(thread);
  const entry = useHomeBriefEntry(target);
  const [dismissed, setDismissed] = useState(() => readHomePreference(BRIEF_DISMISSED_KEY));
  const brief = threadReadValue(entry) ?? null;
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const openThread = (
    <Button
      size="xs"
      variant="ghost-muted"
      render={<Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} />}
    >
      <T>Open thread</T>
    </Button>
  );
  if (brief === null) {
    // A read that failed before any brief arrived; a pending or empty one shows nothing.
    return entry?.status === "failed" ? (
      <section
        aria-label={gt`Brief`}
        className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card px-5 py-3 text-xs text-muted-foreground"
      >
        <h2 className="text-sm font-semibold text-foreground">
          <T>Brief</T>
        </h2>
        <span>
          <T>Couldn’t load the latest brief.</T>
        </span>
        <span className="ms-auto">{openThread}</span>
      </section>
    ) : null;
  }
  const identity = briefIdentity(target.key, brief);
  if (dismissed === identity) return null;
  const stale = isBriefStale(brief.writtenAt, nowMs);
  return (
    <section
      aria-label={gt`Brief`}
      data-home-brief={brief.runId ?? brief.messageId}
      data-stale={stale}
      className="mb-5 rounded-xl border bg-card px-5 py-4 text-card-foreground"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <h2 className="text-sm font-semibold text-foreground">
          <T>Brief</T>
        </h2>
        <time dateTime={brief.writtenAt} className="tabular-nums">
          {formatRelativeTimeLabel(brief.writtenAt, nowMs, messages)} ·{" "}
          {formatShortTimestamp(brief.writtenAt, timestampFormat)}
        </time>
        {stale && (
          <span data-home-brief-stale className="font-medium text-warning-foreground">
            <T>Stale: written more than 36 hours ago</T>
          </span>
        )}
        {isRunOpen(thread.latestRun) && (
          <span data-home-brief-updating>
            <T>Updating…</T>
          </span>
        )}
        <span className="ms-auto flex items-center gap-1">
          {openThread}
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              writeHomePreference(BRIEF_DISMISSED_KEY, identity);
              setDismissed(identity);
            }}
          >
            <T>Dismiss for today</T>
          </Button>
        </span>
      </div>
      <BriefBody key={identity} brief={brief} thread={thread} cwd={cwd} />
    </section>
  );
}

/** Long briefs fold to a fixed height; "Show more" opens the rest. */
function BriefBody({
  brief,
  thread,
  cwd,
}: {
  brief: HomeBrief;
  thread: EnvironmentThreadShell;
  cwd: string | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  // Watches the fold and its content: either one changing size can change whether it overflows.
  const measure = (fold: HTMLDivElement) => {
    const content = fold.firstElementChild;
    const update = () => setOverflowing(fold.scrollHeight > fold.clientHeight + 1);
    const stopFold = observeResize(fold, update);
    const stopContent = content === null ? null : observeResize(content, update);
    return () => {
      stopFold();
      stopContent?.();
    };
  };
  return (
    <>
      <div ref={measure} className={cn("relative mt-2", !expanded && "max-h-64 overflow-hidden")}>
        <div>
          <ChatMarkdown
            text={brief.text}
            cwd={cwd}
            environmentId={thread.environmentId}
            threadRef={scopeThreadRef(thread.environmentId, thread.id)}
            isStreaming={false}
            headingLevelOffset={2}
          />
        </div>
        {!expanded && overflowing && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-t from-card to-transparent"
          />
        )}
      </div>
      {(expanded || overflowing) && (
        <InlineButton
          tone="muted"
          className="mt-2"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? gt`Show less` : gt`Show more`}
        </InlineButton>
      )}
    </>
  );
}
