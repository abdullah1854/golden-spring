import { cn } from "~/lib/utils";
import "./homeRowSweep.css";
import { HOME_ROW_EDGE_CLASS, type HomeRowHighlight } from "./threadStatusHighlight";

/** The open thread's outline; see homeRowSweep.css. The parent must be `relative`. */
export function HomeOpenMark(props: { readonly kind: "thread" | "group" }) {
  return <span aria-hidden data-home-row-open={props.kind} />;
}

/**
 * An inset status bar on a row surface's leading edge. It sits inside the surface's own
 * `relative overflow-hidden` box, so it never moves the row's content or the group connector.
 * A running row also gets a band that sweeps across it; see homeRowSweep.css. The open row
 * gets its outline instead of the band: it stays still, so moving rows are running elsewhere.
 */
export function HomeRowEdge(props: {
  readonly highlight: HomeRowHighlight | null;
  readonly open?: boolean;
}) {
  return (
    <>
      {props.open ? <HomeOpenMark kind="thread" /> : null}
      {props.highlight === "working" && !props.open ? (
        <span aria-hidden data-home-row-sweep />
      ) : null}
      {props.highlight === null ? null : (
        <span
          aria-hidden
          data-home-row-edge={props.highlight}
          className={cn(
            "pointer-events-none absolute inset-y-1 start-0 w-0.5 rounded-full",
            HOME_ROW_EDGE_CLASS[props.highlight],
          )}
        />
      )}
    </>
  );
}
