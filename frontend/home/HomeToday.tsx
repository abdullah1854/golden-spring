import { T, useGT } from "gt-react";
import { useState } from "react";
import { useClientSettings } from "../../hooks/useSettings";
import { formatShortTimestamp } from "../../timestampFormat";
import { InlineButton } from "../ui/button";
import { HomeRecapRow } from "./HomeRecapRow";
import { capRows, TODAY_ROW_LIMIT, type RecapRow } from "./homeRecap.logic";

export function HomeToday({ rows }: { rows: readonly RecapRow[] }) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0)
    return (
      <p className="border-t py-4 text-sm text-muted-foreground">
        <T>No threads used today yet.</T>
      </p>
    );
  return (
    <>
      <ul className="divide-y border-y">
        {capRows(rows, expanded).map((row) => (
          <HomeRecapRow
            key={row.key}
            row={row}
            time={formatShortTimestamp(row.sentAt, timestampFormat)}
          />
        ))}
      </ul>
      {rows.length > TODAY_ROW_LIMIT && (
        <InlineButton
          tone="muted"
          className="mt-2 ml-2"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? gt`Show fewer` : gt`Show all ${{ count: rows.length }}`}
        </InlineButton>
      )}
    </>
  );
}
