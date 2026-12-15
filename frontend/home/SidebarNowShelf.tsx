import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { plural, part, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import {
  memo,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { observeResize } from "../../lib/observeResize";
import { attachSidebarTree } from "../../lib/sidebarTree";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { useChildThreadInputs, useThreadShell } from "../../state/entities";
import "./nowShelf.css";
import { useSharedTooltip } from "../ui/shared-tooltip";
import { NowActivityCard } from "./NowActivityCard";
import { WorkingDuration } from "../sidebar/WorkingDuration";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSidebarMobile } from "../ui/sidebar";
import { HEATMAP_MIN_LIST_HEIGHT_PX } from "./activityHeatmap.logic";
import { STATUS_GLYPH } from "./GroupStatusBadges";
import { readHomePreference, writeHomePreference } from "./homePreferences";
import {
  buildNowShelf,
  nowWaitingSince,
  NOW_SHELF_ROW_LIMIT,
  sameNowShelf,
  type NowShelfEntry,
} from "./nowShelf.logic";
import { HomeOpenMark } from "./HomeRowEdge";

const COLLAPSED_KEY = "t3code:home:now-shelf-collapsed:v1";

type Thread = EnvironmentThreadShell;

interface SidebarNowShelfProps {
  readonly pinned: ReadonlyArray<Thread>;
  readonly active: ReadonlyArray<Thread>;
  readonly working: ReadonlyArray<Thread>;
  /** The logical project's name by `environmentId:projectId`, as the rows show it. */
  readonly projectNames: ReadonlyMap<string, string>;
  readonly scratchKeys: ReadonlySet<string>;
  readonly onFocusProject: (entry: NowShelfEntry) => void;
  readonly needsOnly: boolean;
  readonly onToggleNeeds: () => void;
  readonly currentKey: string | null;
  /** Holds the shelf still while a row is dragged, so the list under the pointer does not move. */
  readonly frozen: boolean;
  /** The sidebar's own row click, so modifier clicks select as they do on the rows. */
  readonly onOpen: (event: ReactMouseEvent, threadRef: ScopedThreadRef) => void;
  /** Called after the shelf changes height, which moves every row below it. */
  readonly onLayoutChange: () => void;
}

/**
 * Every thread that needs the owner or is running, across groups, sections and machines, at the
 * top of the thread list. An extra view: each thread also stays in its own place below.
 */
export const SidebarNowShelf = memo(
  function SidebarNowShelf(props: SidebarNowShelfProps) {
    const { isMobile } = useSidebarMobile();
    const { projectNames, onLayoutChange } = props;
    const entries = buildNowShelf(
      [...props.pinned, ...props.active, ...props.working],
      (thread) =>
        projectNames.get(`${thread.environmentId}:${thread.projectId}`) ??
        thread.group?.name ??
        null,
      props.scratchKeys,
    );
    const visible = !isMobile && (entries.length > 0 || props.needsOnly);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tell the sidebar when the measured shelf leaves the layout
    useLayoutEffect(() => {
      if (!visible) onLayoutChange();
    }, [visible, onLayoutChange]);
    if (!visible) return null;
    return (
      <NowShelfView
        entries={entries}
        needsOnly={props.needsOnly}
        onFocusProject={props.onFocusProject}
        onToggleNeeds={props.onToggleNeeds}
        currentKey={props.currentKey}
        onOpen={props.onOpen}
        onLayoutChange={onLayoutChange}
      />
    );
  },
  (previous, next) =>
    next.frozen ||
    (previous.frozen === next.frozen &&
      previous.pinned === next.pinned &&
      previous.active === next.active &&
      previous.working === next.working &&
      previous.projectNames === next.projectNames &&
      previous.scratchKeys === next.scratchKeys &&
      previous.needsOnly === next.needsOnly &&
      previous.onFocusProject === next.onFocusProject &&
      previous.onToggleNeeds === next.onToggleNeeds &&
      previous.currentKey === next.currentKey &&
      previous.onOpen === next.onOpen &&
      previous.onLayoutChange === next.onLayoutChange),
);

interface NowShelfViewProps extends Pick<
  SidebarNowShelfProps,
  "needsOnly" | "onFocusProject" | "onToggleNeeds"
> {
  readonly entries: ReadonlyArray<NowShelfEntry>;
  readonly currentKey: string | null;
  readonly onOpen: SidebarNowShelfProps["onOpen"];
  readonly onLayoutChange: () => void;
}

// The sidebar rebuilds its lists on every thread change; this redraws only when a row here changes.
const NowShelfView = memo(
  function NowShelfView({
    entries,
    currentKey,
    onOpen,
    onLayoutChange,
    needsOnly,
    onFocusProject,
    onToggleNeeds,
  }: NowShelfViewProps) {
    const gt = useGT();

    const [expanded, setExpanded] = useState(() => readHomePreference(COLLAPSED_KEY) !== "1");
    const [showAll, setShowAll] = useState(false);
    // Hidden until measured, like the activity grid; the first measurement lands before paint.
    const [roomy, setRoomy] = useState(false);
    const attention = entries.filter((entry) => entry.kind === "attention");
    const filtered = needsOnly ? attention : entries;
    const overflow = filtered.length > NOW_SHELF_ROW_LIMIT;
    const rows = !expanded ? [] : showAll ? filtered : filtered.slice(0, NOW_SHELF_ROW_LIMIT);
    const layoutKey = `${roomy}:${rows.length}:${expanded && overflow}:${expanded && needsOnly && !attention.length}`;
    const lastLayout = useRef<string | null>(null);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the sidebar list its rows moved after the shelf grew, shrank or folded
    useLayoutEffect(() => {
      if (lastLayout.current === layoutKey) return;
      lastLayout.current = layoutKey;
      onLayoutChange();
    }, [layoutKey, onLayoutChange]);

    // Hidden wherever the activity grid hides for room: a short sidebar needs it for the list.
    // Watches the scroll viewport, as the grid does, never the shelf's own changing height.
    const attach = (node: HTMLDivElement) => {
      const detachTree = attachSidebarTree(node);
      const viewport = node.closest("[data-slot=scroll-area-viewport]");
      const frame = viewport ?? node.parentElement;
      const stopMeasuring =
        frame === null
          ? undefined
          : observeResize(frame, ([entry]) =>
              setRoomy(
                viewport === null || (entry?.contentRect.height ?? 0) >= HEATMAP_MIN_LIST_HEIGHT_PX,
              ),
            );
      return () => {
        detachTree?.();
        stopMeasuring?.();
      };
    };

    const statusWord = (entry: NowShelfEntry) => {
      switch (entry.status) {
        case "approval":
          return gt({ context: "thread status: needs approval" })`Approval`;
        case "input":
          return gt({ context: "thread status: needs user input" })`Input`;
        case "request":
          return gt({ context: "thread status: guest request" })`Request`;
        case "limited":
          return gt({ context: "thread status: usage limited" })`Limited`;
        case "failed":
          return gt({ context: "thread status" })`Failed`;
        case "preparing":
          return gt`Setting up`;
        case "waiting":
          return gt({ context: "thread status" })`Waiting`;
        default:
          return entry.kind === "working"
            ? gt({ context: "thread status" })`Working`
            : gt({ context: "thread status" })`Done`;
      }
    };

    return (
      <div ref={attach} data-testid="sidebar-now-shelf" className={cn(roomy && "mb-1")}>
        {roomy ? (
          <>
            <div className="mx-0.5 flex items-center gap-1">
              <CollapsibleSectionHeader
                data-sidebar-row="now"
                expanded={expanded}
                onClick={() => {
                  setExpanded(!expanded);
                  writeHomePreference(COLLAPSED_KEY, expanded ? "1" : "0");
                }}
                accessory={<span className="font-normal tabular-nums">{filtered.length}</span>}
              >
                {gt({
                  context: "sidebar section listing threads that need you or are running",
                })`Now`}
              </CollapsibleSectionHeader>
              {attention.length > 0 || needsOnly ? (
                <button
                  type="button"
                  data-now-needs
                  aria-pressed={needsOnly}
                  onClick={() => {
                    if (!expanded) {
                      setExpanded(true);
                      writeHomePreference(COLLAPSED_KEY, "0");
                    }
                    onToggleNeeds();
                  }}
                  className={cn(
                    "shrink-0 cursor-pointer rounded-full px-2 py-0.5 text-2xs font-medium tabular-nums focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    needsOnly
                      ? "bg-primary text-primary-foreground"
                      : "bg-warning/15 text-warning-foreground hover:bg-warning/25",
                  )}
                >
                  {needsOnly
                    ? gt`Show all`
                    : attention.length === 1
                      ? gt`1 needs you`
                      : gt`${{ count: attention.length }} need you`}
                </button>
              ) : null}
            </div>
            {expanded && needsOnly && attention.length === 0 && (
              <p className="px-2 py-1 text-xs text-sidebar-muted-foreground">{gt`Nothing waiting for you`}</p>
            )}
            {rows.length > 0 ? (
              <ul className="flex flex-col gap-px">
                {rows.map((entry) => (
                  <NowRow
                    key={entry.key}
                    entry={entry}
                    word={statusWord(entry)}
                    current={entry.key === currentKey}
                    onOpen={onOpen}
                    onFocusProject={onFocusProject}
                  />
                ))}
                {overflow ? (
                  <li className="list-none">
                    <button
                      type="button"
                      data-sidebar-row="now:more"
                      data-sidebar-parent="now"
                      onClick={() => setShowAll(!showAll)}
                      className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <ChevronDownIcon
                        aria-hidden
                        className={cn("size-3.5 shrink-0", showAll && "rotate-180")}
                      />
                      {showAll
                        ? gt`Show less`
                        : gt`${plural(
                            { count: filtered.length },
                            {
                              one: part`Show all ${{ count: filtered.length }}`,
                              other: part`Show all ${{ count: filtered.length }}`,
                            },
                          )}`}
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    );
  },
  (previous, next) =>
    previous.needsOnly === next.needsOnly &&
    previous.onFocusProject === next.onFocusProject &&
    previous.onToggleNeeds === next.onToggleNeeds &&
    previous.currentKey === next.currentKey &&
    previous.onOpen === next.onOpen &&
    previous.onLayoutChange === next.onLayoutChange &&
    sameNowShelf(previous.entries, next.entries),
);

function NowRow({
  entry,
  word,
  current,
  onOpen,
  onFocusProject,
}: {
  entry: NowShelfEntry;
  word: string;
  current: boolean;
  onOpen: SidebarNowShelfProps["onOpen"];
  onFocusProject: SidebarNowShelfProps["onFocusProject"];
}) {
  const gt = useGT();
  const glyph = STATUS_GLYPH[entry.kind];
  const Icon = glyph.icon;

  // Attention and failure share one glyph, so only they spell their state out.
  const showsWord = entry.kind === "attention" || entry.kind === "failed";

  // A child approval can surface on the parent. Use the originating machine's clock.
  const childRequests = useChildThreadInputs(
    !entry.waitingSince && (entry.status === "approval" || entry.status === "input")
      ? scopeThreadRef(entry.environmentId, entry.threadId)
      : null,
  );
  const child = childRequests.find((item) =>
    entry.status === "approval" ? item.hasPendingApprovals : item.hasPendingUserInput,
  );
  const requestOwner = useThreadShell(child ? scopeThreadRef(child.environmentId, child.id) : null);
  const childSince = requestOwner ? nowWaitingSince(requestOwner, entry.status) : null;
  const clockEntry =
    requestOwner && childSince
      ? {
          ...entry,
          environmentId: requestOwner.environmentId,
          threadId: requestOwner.id,
          waitingSince: childSince,
        }
      : entry;
  const since = clockEntry.waitingSince ?? clockEntry.startedAt;
  const id = useId();
  const durationId = since === null ? undefined : id;
  const tip = useSharedTooltip(
    {
      render: () => <NowActivityCard entry={clockEntry} word={word} />,
      contentKey: clockEntry,
      side: "right",
      align: "start",
      sideOffset: 6,
      variant: "glass",
      className: "max-w-80 text-left whitespace-normal",
    },
    since !== null,
  );
  const row = (
    <button
      type="button"
      data-sidebar-row={`now:${entry.key}`}
      data-sidebar-parent="now"
      data-now-shelf-kind={entry.kind}
      aria-current={current ? "true" : undefined}
      aria-label={[entry.title, word, entry.place].filter(Boolean).join(", ")}
      aria-describedby={durationId}
      onFocus={tip?.onFocus}
      onBlur={tip?.onBlur}
      onPointerDown={tip?.onPointerDown}
      onClick={(event) => onOpen(event, scopeThreadRef(entry.environmentId, entry.threadId))}
      className={cn(
        "relative col-span-full row-start-1 grid h-7 w-full cursor-pointer grid-cols-subgrid items-center rounded-md px-2 text-left text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        current
          ? "bg-sidebar-row-active text-sidebar-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-row-hover",
      )}
    >
      {current ? <HomeOpenMark kind="thread" /> : null}
      <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-1.5">
        <Icon aria-hidden className={cn("size-3.5 shrink-0", glyph.className)} />
        <span
          data-now-shelf-text={entry.title}
          dir={textDirection(entry.title)}
          className="min-w-0 flex-1 truncate"
        />
      </span>
      {since !== null || showsWord ? (
        <span
          className={cn(
            "col-start-3 row-start-1 flex items-center gap-1 text-xs font-medium whitespace-nowrap",
            glyph.className,
          )}
        >
          {showsWord ? <span data-now-shelf-text={word} /> : null}
          {since !== null ? (
            <span
              id={durationId}
              onPointerEnter={tip?.onPointerEnter}
              onPointerLeave={tip?.onPointerLeave}
              data-now-shelf-duration={clockEntry.waitingSince ? "waiting" : "running"}
              dir="ltr"
              className="min-w-[3ch] text-end"
            >
              <WorkingDuration environmentId={clockEntry.environmentId} startedAt={since} />
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
  return (
    <li
      className={cn(
        "relative grid list-none items-center gap-x-1.5",
        showsWord
          ? "grid-cols-[minmax(0,1fr)_fit-content(24%)_auto]"
          : "grid-cols-[minmax(0,1fr)_fit-content(40%)_auto]",
      )}
    >
      {row}
      {entry.place ? (
        <button
          type="button"
          data-now-focus-project
          data-sidebar-action-for={`now:${entry.key}`}
          data-now-shelf-text={entry.place}
          aria-label={
            entry.scratchGroupId
              ? gt`Focus group ${{ group: entry.place }}`
              : gt`Focus project ${{ project: entry.place }}`
          }
          onClick={() => onFocusProject(entry)}
          className={cn(
            "relative col-start-2 row-start-1 min-w-0 cursor-pointer truncate rounded-sm py-0.5 text-xs underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            current ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
          )}
        />
      ) : null}
    </li>
  );
}
