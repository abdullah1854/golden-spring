import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { GitBranchIcon, GitCommitHorizontalIcon, HistoryIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useQuietThreadShells } from "../../state/entities";
import { useFilesystemReadAccess } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { reviewEnvironment } from "../../state/review";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { recentProjectThreads } from "./homeRecap.logic";

function CheckoutLine({
  project,
  cwd,
  branch,
}: {
  project: ScopedProjectRef;
  cwd: string;
  branch: string | null;
}) {
  const messages = useMessages();
  const { canReadFiles } = useFilesystemReadAccess(project.environmentId, messages);
  // The default comparison omits HEAD on a clean main branch. Compare with the first parent
  // so the first result is the current checkout's tip, including after a merge.
  const result = useEnvironmentQuery(
    canReadFiles
      ? reviewEnvironment.branchCommits({
          environmentId: project.environmentId,
          input: { cwd, baseRef: "HEAD~1" },
        })
      : null,
    messages,
  );
  const commit = result.data?.commits[0];
  if (!canReadFiles || (!branch && !commit)) return null;
  return (
    <div
      data-draft-checkout
      className="flex min-w-0 flex-1 items-center justify-end gap-2 text-xs text-muted-foreground"
    >
      <span className="flex min-w-0 max-w-[45%] items-center gap-1">
        <GitBranchIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{branch || <T>Detached HEAD</T>}</span>
      </span>
      {commit && (
        <SharedTooltipTrigger
          label={
            <div className="max-w-80 text-xs wrap-anywhere">
              <div>{commit.subject}</div>
              <div className="mt-1 font-mono text-muted-foreground">{commit.sha.slice(0, 12)}</div>
            </div>
          }
          render={<span className="flex min-w-0 items-center gap-1" />}
        >
          <GitCommitHorizontalIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="shrink-0 font-mono text-2xs">{commit.sha.slice(0, 7)}</span>
          <span className="hidden min-w-0 truncate @lg/recents:inline">{commit.subject}</span>
        </SharedTooltipTrigger>
      )}
    </div>
  );
}

export function DraftRecents({
  project,
  cwd,
  branch,
}: {
  project: ScopedProjectRef;
  cwd: string | null;
  branch: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const now = toServerClock(project.environmentId, Date.parse(`${useNowMinute()}:00Z`));
  const threads = useQuietThreadShells();
  const recent = recentProjectThreads(threads, project);
  if (recent.length === 0 && cwd === null) return null;
  return (
    <section
      data-draft-recents
      aria-label={gt`Recent conversations in this project`}
      className="chat-composer-lane pointer-events-auto w-full pt-2 pb-2 [@media(max-height:34rem)]:hidden"
    >
      <div className="@container/recents mx-auto max-w-(--chat-content-max-width)">
        <div className="flex min-w-0 items-center gap-3 px-1 pb-1.5">
          {recent.length > 0 && (
            <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <HistoryIcon className="size-3.5" aria-hidden />
              <T>Recent threads</T>
            </span>
          )}
          {cwd && <CheckoutLine project={project} cwd={cwd} branch={branch} />}
        </div>
        {recent.length > 0 && (
          <ul className="grid min-w-0 grid-cols-1 gap-1 @md/recents:grid-cols-3 @md/recents:gap-2">
            {recent.map(({ thread, at }) => (
              <li key={thread.id} className="min-w-0">
                <SharedTooltipTrigger
                  side="top"
                  label={
                    <div className="max-w-72 wrap-anywhere">
                      {thread.title}
                      {thread.branch && (
                        <div className="mt-1 text-muted-foreground">{thread.branch}</div>
                      )}
                    </div>
                  }
                  render={
                    <Link
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(
                        scopeThreadRef(thread.environmentId, thread.id),
                      )}
                      className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border/75 bg-card/80 px-2.5 py-1.5 text-xs transition-colors hover:border-primary/50 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @md/recents:flex-col @md/recents:items-start @md/recents:gap-1 @md/recents:py-2"
                    />
                  }
                >
                  <span className="max-w-full truncate font-medium" dir="auto">
                    {thread.title}
                  </span>
                  <time
                    className="shrink-0 text-2xs text-muted-foreground tabular-nums"
                    dateTime={at}
                  >
                    {formatRelativeTimeLabel(at, now, messages)}
                  </time>
                </SharedTooltipTrigger>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
