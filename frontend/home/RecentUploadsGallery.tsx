import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, SearchIcon } from "lucide-react";
import { memo, useEffect, useState, type ReactNode } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useTheme } from "../../hooks/useTheme";
import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";
import { useEnvironment } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { openExpandedImagePreview } from "../chat/ExpandedImageDialog";
import { buildAttachmentVideoPreview } from "../chat/ExpandedImagePreview";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { Button, InlineButton } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { readHomePreference, writeHomePreference } from "./homePreferences";
import {
  decodeRecentUploadsView,
  filterRecentUploads,
  hasAgentOutputs,
  RECENT_UPLOAD_EXPANDED_THREAD_LIMIT,
  RECENT_UPLOAD_THREAD_LIMIT,
  RECENT_UPLOADS_COLLAPSED_LIMIT,
  resolveUploadsTab,
  uploadExtension,
  visibleRecentUploads,
  type RecentUpload,
  type RecentUploadsView,
} from "./recentUploads.logic";
import { useRecentUploads } from "./useRecentUploads";

const HIDDEN_KEY = "t3code:home:recent-uploads-hidden:v1";
const VIEW_KEY = "t3code:home:recent-uploads-view:v1";
const IDLE_TIMEOUT_MS = 2_000;
const IDLE_FALLBACK_MS = 500;

function whenIdle(callback: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(callback, IDLE_FALLBACK_MS);
  return () => clearTimeout(handle);
}

const readHidden = () => readHomePreference(HIDDEN_KEY) === "1";
const readView = () => decodeRecentUploadsView(readHomePreference(VIEW_KEY));

/**
 * Files from the person's recent threads, under the empty draft's composer. It fills the space
 * below the composer and scrolls inside it, so the centered composer never moves.
 */
export const RecentUploadsGallery = memo(function RecentUploadsGallery(props: {
  /** The draft's project: "This project" means this one. */
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  /** The chat view's preview host shows files opened here. */
  readonly previewThreadKey: string;
}) {
  const [hidden, setHidden] = useState(readHidden);
  const [view, setView] = useState(readView);
  const [expanded, setExpanded] = useState(false);
  const [started, setStarted] = useState(false);
  const waiting = !started && !hidden;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers the gallery's reads to an idle moment so they never compete with the new draft's first paint
  useEffect(() => {
    if (!waiting) return;
    return whenIdle(() => setStarted(true));
  }, [waiting]);

  const changeHidden = (next: boolean) => {
    setHidden(next);
    writeHomePreference(HIDDEN_KEY, next ? "1" : "0");
  };
  const changeView = (next: RecentUploadsView) => {
    setView(next);
    writeHomePreference(VIEW_KEY, JSON.stringify(next));
  };

  if (hidden) {
    return (
      <RecentUploadsRegion>
        <div>
          <Button size="xs" variant="ghost-muted" onClick={() => changeHidden(false)}>
            <T>Show recent uploads</T>
          </Button>
        </div>
      </RecentUploadsRegion>
    );
  }
  if (!started) return null;
  return (
    <RecentUploadsLoader
      environmentId={props.environmentId}
      projectId={props.projectId}
      previewThreadKey={props.previewThreadKey}
      view={view}
      onViewChange={changeView}
      expanded={expanded}
      onExpandedChange={setExpanded}
      onHide={() => changeHidden(true)}
    />
  );
});

function RecentUploadsLoader(props: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly previewThreadKey: string;
  readonly view: RecentUploadsView;
  readonly onViewChange: (view: RecentUploadsView) => void;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onHide: () => void;
}) {
  const projectAvailable = props.environmentId !== null && props.projectId !== null;
  const result = useRecentUploads({
    scope: projectAvailable ? props.view.scope : "all",
    environmentId: props.environmentId,
    projectId: props.projectId,
    threadLimit: props.expanded ? RECENT_UPLOAD_EXPANDED_THREAD_LIMIT : RECENT_UPLOAD_THREAD_LIMIT,
  });
  const loading = result.pendingThreads > 0;
  // Nothing shows until the first answers arrive; after that a reload keeps the panel up.
  const [shownOnce, setShownOnce] = useState(false);
  if (!shownOnce && (!loading || result.uploads.length > 0)) setShownOnce(true);
  const failed = result.threads.length > 0 && result.failedThreads === result.threads.length;
  if (!shownOnce || failed) return null;
  return (
    <RecentUploadsPanel
      uploads={result.uploads}
      threadCount={result.loadedThreads}
      loading={loading}
      hasMoreThreads={result.hasMoreThreads}
      view={props.view}
      onViewChange={props.onViewChange}
      projectAvailable={projectAvailable}
      expanded={props.expanded}
      onExpandedChange={props.onExpandedChange}
      onHide={props.onHide}
      previewThreadKey={props.previewThreadKey}
    />
  );
}

function RecentUploadsRegion({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Recent uploads`}
      className="chat-composer-lane pointer-events-auto flex min-h-0 w-full flex-1 flex-col pt-1 [@media(max-height:34rem)]:hidden"
    >
      <div className="@container mx-auto flex min-h-0 w-full max-w-(--chat-content-max-width) flex-1 flex-col">
        {children}
      </div>
    </section>
  );
}

export interface RecentUploadsPanelProps {
  /** Everything read in scope, newest first. */
  readonly uploads: readonly RecentUpload[];
  readonly threadCount: number;
  readonly loading: boolean;
  readonly hasMoreThreads: boolean;
  readonly view: RecentUploadsView;
  readonly onViewChange: (view: RecentUploadsView) => void;
  readonly projectAvailable: boolean;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onHide: () => void;
  readonly previewThreadKey: string;
}

export function RecentUploadsPanel(props: RecentUploadsPanelProps) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00Z`);
  const [query, setQuery] = useState("");
  const { uploads, view, expanded } = props;
  const tab = resolveUploadsTab(view.tab, uploads);
  const showAgentTab = hasAgentOutputs(uploads);
  const inTab = filterRecentUploads(uploads, { tab, type: "all", query: "" });
  const filtered = filterRecentUploads(uploads, { tab, type: view.type, query });
  const shown = visibleRecentUploads(filtered, expanded);
  const environmentCount = new Set(uploads.map((upload) => upload.thread.environmentId)).size;
  const scope = props.projectAvailable ? view.scope : "all";

  if (uploads.length === 0 && !props.loading) {
    return (
      <RecentUploadsRegion>
        <p className="px-1 text-xs text-muted-foreground">
          {scope === "project" ? (
            <T>
              No recent uploads in this project.{" "}
              <InlineButton
                tone="muted"
                onClick={() => props.onViewChange({ ...view, scope: "all" })}
              >
                Show all projects
              </InlineButton>
            </T>
          ) : (
            <T>No recent uploads.</T>
          )}
        </p>
      </RecentUploadsRegion>
    );
  }

  const count = filtered.length;
  const threads = props.threadCount;
  const countLabel =
    tab === "agent"
      ? gt`${plural(
          { count },
          { one: part`${{ count }} file`, other: part`${{ count }} files` },
        )} in ${plural(
          { threads },
          {
            one: part`${{ threads }} recent thread`,
            other: part`${{ threads }} recent threads`,
          },
        )}`
      : gt`${plural(
          { count },
          { one: part`${{ count }} upload`, other: part`${{ count }} uploads` },
        )} in ${plural(
          { threads },
          {
            one: part`${{ threads }} recent thread`,
            other: part`${{ threads }} recent threads`,
          },
        )}`;
  // The grid shows two rows of 2, 3 or 4 columns; "View all" shows when that hides something.
  const viewAllClassName =
    expanded || props.hasMoreThreads || count > RECENT_UPLOADS_COLLAPSED_LIMIT
      ? undefined
      : count > 6
        ? "@2xl:hidden"
        : count > 4
          ? "@md:hidden"
          : "hidden";

  return (
    <RecentUploadsRegion>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-1 pb-2">
        <h2 className="text-sm font-medium text-foreground">
          <T>Recent uploads</T>
        </h2>
        {showAgentTab ? (
          <ToggleGroup
            aria-label={gt`Files to show`}
            variant="segmented"
            value={[tab]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "uploads" || value === "agent") {
                props.onViewChange({ ...view, tab: value });
              }
            }}
          >
            <Toggle value="uploads">
              <T>Uploads</T>
            </Toggle>
            <Toggle value="agent">
              <T>Agent outputs</T>
            </Toggle>
          </ToggleGroup>
        ) : null}
        <span className="text-xs text-muted-foreground tabular-nums">{countLabel}</span>
        <div className="ms-auto flex items-center gap-1">
          <div className={cn(viewAllClassName)}>
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => props.onExpandedChange(!expanded)}
            >
              {expanded ? <T>Show less</T> : <T>View all</T>}
            </Button>
          </div>
          <Button size="xs" variant="ghost-muted" onClick={props.onHide}>
            <T>Hide</T>
          </Button>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-1 pb-3">
        <InputGroup className="min-w-32 flex-1 basis-40">
          <InputGroupAddon>
            <SearchIcon aria-hidden className="size-3" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            size="sm"
            value={query}
            aria-label={gt`Search uploads, prompts, threads`}
            placeholder={gt`Search uploads, prompts, threads`}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || query.length === 0) return;
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }}
          />
        </InputGroup>
        <ToggleGroup
          aria-label={gt`File type`}
          variant="segmented"
          value={[view.type]}
          onValueChange={(next) => {
            const value = next[0];
            if (
              value === "all" ||
              value === "image" ||
              value === "video" ||
              value === "audio" ||
              value === "file"
            ) {
              props.onViewChange({ ...view, type: value });
            }
          }}
        >
          <Toggle value="all">
            <T>All</T>
          </Toggle>
          <Toggle value="image">
            <T>Images</T>
          </Toggle>
          <Toggle value="video">
            <T>Video</T>
          </Toggle>
          <Toggle value="audio">
            <T>Audio</T>
          </Toggle>
          <Toggle value="file">
            <T>Files</T>
          </Toggle>
        </ToggleGroup>
        <ToggleGroup
          aria-label={gt`Projects to include`}
          variant="segmented"
          value={[scope]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "project" || value === "all") {
              props.onViewChange({ ...view, scope: value });
            }
          }}
        >
          <Toggle value="project" disabled={!props.projectAvailable}>
            <T>This project</T>
          </Toggle>
          <Toggle value="all">
            <T>All projects</T>
          </Toggle>
        </ToggleGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1" scrollFade>
        {shown.length === 0 ? (
          props.loading ? null : (
            <p className="px-1 text-xs text-muted-foreground">
              {inTab.length === 0 ? (
                <T>No uploads in these threads, only agent outputs.</T>
              ) : (
                <T>Nothing matches these filters.</T>
              )}
            </p>
          )
        ) : (
          <ul className="grid grid-cols-2 gap-2 p-0.5 pb-4 @md:grid-cols-3 @2xl:grid-cols-4">
            {shown.map((upload, index) => (
              <RecentUploadCard
                key={`${upload.thread.key}:${upload.key}`}
                upload={upload}
                nowMs={nowMs}
                showEnvironment={environmentCount > 1}
                previewThreadKey={props.previewThreadKey}
                className={
                  expanded
                    ? undefined
                    : index >= 6
                      ? "@max-2xl:hidden"
                      : index >= 4
                        ? "@max-md:hidden"
                        : undefined
                }
              />
            ))}
          </ul>
        )}
      </ScrollArea>
    </RecentUploadsRegion>
  );
}

function RecentUploadCard(props: {
  readonly upload: RecentUpload;
  readonly nowMs: number;
  readonly showEnvironment: boolean;
  readonly previewThreadKey: string;
  readonly className: string | undefined;
}) {
  const { upload } = props;
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { resolvedTheme } = useTheme();
  const environmentId = upload.thread.environmentId;
  const environment = useEnvironment(props.showEnvironment ? environmentId : null);
  // Hidden or off-screen cards never ask their environment for a URL.
  const [nearView, setNearView] = useState(() => typeof IntersectionObserver === "undefined");
  const imageUrl = useAssetUrlState(
    nearView && upload.kind === "image" ? environmentId : null,
    upload.kind === "image" ? { _tag: "attachment", attachmentId: upload.attachmentId } : null,
  );
  const threadRef = scopeThreadRef(environmentId, upload.thread.threadId);
  const threadTitle = upload.thread.title.trim() || gt`Untitled thread`;
  const place =
    environment === null
      ? threadTitle
      : gt`${{ thread: threadTitle }} on ${{ environment: environment.label }}`;
  const time = formatRelativeTimeLabel(upload.createdAt, props.nowMs, messages);
  const extension = uploadExtension(upload.name);
  const previewable =
    upload.kind === "video" || (upload.kind === "image" && imageUrl._tag === "Success");

  const openThread = () => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };
  const openPreview = () => {
    if (upload.kind === "image" && imageUrl._tag === "Success") {
      openExpandedImagePreview(
        props.previewThreadKey,
        { images: [{ src: imageUrl.url, name: upload.name, mimeType: upload.mimeType }], index: 0 },
        true,
      );
      return;
    }
    const video =
      upload.kind === "video"
        ? buildAttachmentVideoPreview(environmentId, {
            type: "file",
            id: upload.attachmentId,
            name: upload.name,
            mimeType: upload.mimeType,
            sizeBytes: upload.sizeBytes,
          })
        : null;
    if (video === null) {
      openThread();
      return;
    }
    openExpandedImagePreview(props.previewThreadKey, video, true);
  };

  const cardClassName =
    "flex w-full min-w-0 flex-col overflow-hidden rounded-lg border bg-card text-start text-card-foreground shadow-xs/5 transition-colors hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
  const body = (
    <>
      <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden border-b bg-muted">
        {upload.kind === "image" && imageUrl._tag === "Success" ? (
          <img
            src={imageUrl.url}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="size-full object-cover"
          />
        ) : upload.kind === "image" ? null : (
          <span className="flex flex-col items-center gap-1.5">
            <PierreEntryIcon
              pathValue={upload.name}
              kind="file"
              mimeType={upload.mimeType}
              theme={resolvedTheme}
              className="size-7"
            />
            {extension === null ? null : (
              <span className="text-xs font-medium tracking-wide text-muted-foreground">
                {extension}
              </span>
            )}
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2">
        <span className="truncate text-sm font-medium">{upload.name}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{threadTitle}</span>
          {environment === null ? null : (
            <span className="max-w-20 shrink-0 truncate rounded-sm bg-muted px-1 text-muted-foreground">
              {environment.label}
            </span>
          )}
          <span className="shrink-0 tabular-nums">{time}</span>
        </span>
      </span>
    </>
  );

  return (
    <li
      ref={
        nearView
          ? undefined
          : (node) => {
              if (!node) return;
              return observeIntersection(node, (entry) => {
                if (entry.isIntersecting) setNearView(true);
              });
            }
      }
      className={cn("group/upload relative min-w-0", props.className)}
    >
      {previewable ? (
        <button
          type="button"
          className={cardClassName}
          aria-label={gt`Preview ${{ name: upload.name }}, sent ${{ time }} in ${{ place }}`}
          onClick={openPreview}
        >
          {body}
        </button>
      ) : (
        <Link
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(threadRef)}
          className={cardClassName}
          aria-label={gt`Open the thread with ${{ name: upload.name }}, sent ${{ time }} in ${{ place }}`}
        >
          {body}
        </Link>
      )}
      {previewable ? (
        <div className="absolute end-1.5 top-1.5 opacity-0 transition-opacity group-focus-within/upload:opacity-100 group-hover/upload:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            label={gt`Open thread`}
            render={
              <Button
                size="icon-micro"
                variant="overlay"
                aria-label={gt`Open thread`}
                render={
                  <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} />
                }
              />
            }
          >
            <ArrowUpRightIcon aria-hidden />
          </SharedTooltipTrigger>
        </div>
      ) : null}
    </li>
  );
}
