import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { plural, part, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { memo, useLayoutEffect, useState, type MouseEvent as ReactMouseEvent } from "react";

import { observeResize } from "../../lib/observeResize";
import { attachSidebarTree } from "../../lib/sidebarTree";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import "./nowShelf.css";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSidebarMobile } from "../ui/sidebar";
import { HEATMAP_MIN_LIST_HEIGHT_PX } from "./activityHeatmap.logic";
import { STATUS_GLYPH } from "./GroupStatusBadges";
import { readHomePreference, writeHomePreference } from "./homePreferences";
import {
  buildNowShelf,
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
        thread.group?.name ??
        projectNames.get(`${thread.environmentId}:${thread.projectId}`) ??
        null,
    );
    const visible = !isMobile && entries.length > 0;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the sidebar list its rows moved when the shelf appears or leaves
    useLayoutEffect(() => onLayoutChange(), [visible, onLayoutChange]);
    if (!visible) return null;
    return (
      <NowShelfView
        entries={entries}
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
      previous.currentKey === next.currentKey &&
      previous.onOpen === next.onOpen &&
      previous.onLayoutChange === next.onLayoutChange),
);

interface NowShelfViewProps {
  readonly entries: ReadonlyArray<NowShelfEntry>;
  readonly currentKey: string | null;
  readonly onOpen: SidebarNowShelfProps["onOpen"];
  readonly onLayoutChange: () => void;
}

// The sidebar rebuilds its lists on every thread change; this redraws only when a row here changes.
const NowShelfView = memo(
  function NowShelfView({ entries, currentKey, onOpen, onLayoutChange }: NowShelfViewProps) {
    const gt = useGT();
    const [expanded, setExpanded] = useState(() => readHomePreference(COLLAPSED_KEY) !== "1");
    const [showAll, setShowAll] = useState(false);
    // Hidden until measured, like the activity grid; the first measurement lands before paint.
    const [roomy, setRoomy] = useState(false);
    const overflow = entries.length > NOW_SHELF_ROW_LIMIT;
    const rows = !expanded ? [] : showAll ? entries : entries.slice(0, NOW_SHELF_ROW_LIMIT);
    const layoutKey = `${roomy}:${rows.length}:${expanded && overflow}`;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the sidebar list its rows moved after the shelf grew, shrank or folded
    useLayoutEffect(() => onLayoutChange(), [layoutKey, onLayoutChange]);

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
            <div className="mx-0.5">
              <CollapsibleSectionHeader
                data-sidebar-row="now"
                expanded={expanded}
                onClick={() => {
                  setExpanded(!expanded);
                  writeHomePreference(COLLAPSED_KEY, expanded ? "1" : "0");
                }}
                accessory={<span className="font-normal tabular-nums">{entries.length}</span>}
              >
                {gt({
                  context: "sidebar section listing threads that need you or are running",
                })`Now`}
              </CollapsibleSectionHeader>
            </div>
            {rows.length > 0 ? (
              <ul className="flex flex-col gap-px">
                {rows.map((entry) => {
                  const glyph = STATUS_GLYPH[entry.kind];
                  const Icon = glyph.icon;
                  const word = statusWord(entry);
                  // Attention and failure share one glyph, so only they spell their state out.
                  const showsWord = entry.kind === "attention" || entry.kind === "failed";
                  const current = entry.key === currentKey;
                  return (
                    <li key={entry.key} className="list-none">
                      <button
                        type="button"
                        data-sidebar-row={`now:${entry.key}`}
                        data-sidebar-parent="now"
                        data-now-shelf-kind={entry.kind}
                        // "page" belongs to the thread's own row; this is a second view of it.
                        aria-current={current ? "true" : undefined}
                        aria-label={[entry.title, word, entry.place].filter(Boolean).join(", ")}
                        onClick={(event) =>
                          onOpen(event, scopeThreadRef(entry.environmentId, entry.threadId))
                        }
                        className={cn(
                          "relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          current
                            ? "bg-sidebar-row-active text-sidebar-foreground"
                            : "text-sidebar-foreground hover:bg-sidebar-row-hover",
                        )}
                      >
                        {current ? <HomeOpenMark kind="thread" /> : null}
                        <Icon aria-hidden className={cn("size-3.5 shrink-0", glyph.className)} />
                        <span
                          data-now-shelf-text={entry.title}
                          dir={textDirection(entry.title)}
                          className="min-w-0 flex-1 truncate"
                        />
                        {showsWord ? (
                          <span
                            data-now-shelf-text={word}
                            className={cn("shrink-0 text-xs font-medium", glyph.className)}
                          />
                        ) : null}
                        {entry.place ? (
                          <span
                            data-now-shelf-text={entry.place}
                            className="max-w-2/5 min-w-0 shrink-0 truncate text-xs text-sidebar-muted-foreground"
                          />
                        ) : null}
                      </button>
                    </li>
                  );
                })}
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
                            { count: entries.length },
                            {
                              one: part`Show all ${{ count: entries.length }}`,
                              other: part`Show all ${{ count: entries.length }}`,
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
    previous.currentKey === next.currentKey &&
    previous.onOpen === next.onOpen &&
    previous.onLayoutChange === next.onLayoutChange &&
    sameNowShelf(previous.entries, next.entries),
);
