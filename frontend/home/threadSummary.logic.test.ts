import { describe, expect, it } from "vite-plus/test";
import {
  makeStreamingTimelineFixture,
  makeStreamingWorkTimelineFixture,
  makeThreadFixture,
} from "../../test-fixtures";
import {
  readSummaryHistory,
  summaryRecords,
  redactSummaryText,
  threadRevision,
  validBrief,
} from "./threadSummary.logic";

describe("Thread summary", () => {
  it("walks the entire conversation in order without duplicating the boundary message", async () => {
    const { visibleTurnItems: rows } = makeStreamingTimelineFixture("Current update");
    const cursors: (string | null)[] = [];
    const result = await readSummaryHistory(
      async (cursor) => {
        cursors.push(cursor);
        return cursor === null
          ? { items: rows.slice(2), cursor: "older", more: true }
          : { items: rows.slice(0, 3), cursor: null, more: false };
      },
      new AbortController().signal,
      () => {},
    );
    expect(cursors).toEqual([null, "older"]);
    expect(result.records[0]?.text).toBe("Inspect");
    expect(result.records.at(-1)?.text).toContain("Current update");
    expect(result.records.filter((row) => row.text === "Done")).toHaveLength(1);
    expect(result.records.some((row) => row.text.includes("failed"))).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/vp test|Test failed/);
  });
  it("does not treat incomplete history as success", async () => {
    const { visibleTurnItems: items } = makeStreamingTimelineFixture();
    for (const cursor of [null, "loop"]) {
      await expect(
        readSummaryHistory(
          async () => ({ items, cursor, more: true }),
          new AbortController().signal,
          () => {},
        ),
      ).rejects.toThrow("incomplete");
    }
    await expect(
      readSummaryHistory(
        async () => ({ items, cursor: null, more: false }),
        AbortSignal.abort(),
        () => {},
      ),
    ).rejects.toThrow();
  });
  it("drops reasoning, attachment contents, secret prompts and pasted authentication values", () => {
    const fixture = makeStreamingWorkTimelineFixture("reasoning");
    const rows = fixture.visibleTurnItems.map((row) =>
      row.item.type === "reasoning"
        ? { ...row, item: { ...row.item, text: "hidden thought" } }
        : row,
    );
    expect(JSON.stringify(summaryRecords(rows))).not.toContain("hidden thought");
    const exampleHost = "example.org";
    const sample = [
      "password=example-input",
      "Authorization: Bearer example-auth",
      "api_key: 'token value'",
      `https://user:pass@${exampleHost}?sig=sample-value`,
      `demo@${exampleHost}`,
      "data:image/png;base64,aGVsbG8=",
    ].join("\n");
    expect(redactSummaryText(sample)).not.toMatch(
      /example-input|example-auth|token value|user:pass|sample-value|demo@|aGVsbG8/,
    );
  });
  it("invalidates a prior brief on a new message or a pending request without depending on the title", () => {
    const base = makeThreadFixture();
    expect(threadRevision({ ...base, title: "Other" })).toBe(threadRevision(base));
    expect(threadRevision({ ...base, visibleItemCount: base.visibleItemCount + 1 })).not.toBe(
      threadRevision(base),
    );
    expect(threadRevision({ ...base, hasPendingApprovals: true })).not.toBe(threadRevision(base));
  });
  it("rejects a malformed result without displacing a valid summary", () => {
    const ok = {
      overview: "The new page is ready.",
      status: "waiting",
      next: "Review the page.",
      points: ["Tests passed."],
      open: [],
    };
    expect(validBrief(ok)).toBe(true);
    expect(validBrief({ ...ok, points: [{}] })).toBe(false);
    expect(validBrief({ ...ok, status: "unverified" })).toBe(false);
  });
});
