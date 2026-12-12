import { describe, expect, it } from "vite-plus/test";
import { makeWindow } from "@t3tools/shared/usageFormat";
import {
  buildActivityHeatmap,
  fitHeatmapWeeks,
  formatHeatmapDate,
  heatmapDailyKey,
  heatmapFetchWeeks,
  heatmapLevel,
  heatmapMonthLabels,
  heatmapThresholds,
  heatmapWindow,
  moveHeatmapIndex,
} from "./activityHeatmap.logic";

// Thursday 10 Dec 2026.
const today = "2026-12-10";

describe("fitHeatmapWeeks", () => {
  it("fits whole 10px columns with 2px gaps and caps at a year", () => {
    expect(fitHeatmapWeeks(0)).toBe(0);
    expect(fitHeatmapWeeks(9)).toBe(0);
    expect(fitHeatmapWeeks(10)).toBe(1);
    // The default 256px sidebar leaves 220px for the grid.
    expect(fitHeatmapWeeks(220)).toBe(18);
    expect(fitHeatmapWeeks(237)).toBe(19);
    expect(fitHeatmapWeeks(238)).toBe(20);
    expect(fitHeatmapWeeks(5000)).toBe(53);
  });

  it("asks for a window that only changes at fixed steps", () => {
    expect(heatmapFetchWeeks(0)).toBe(26);
    expect(heatmapFetchWeeks(18)).toBe(26);
    expect(heatmapFetchWeeks(26)).toBe(26);
    expect(heatmapFetchWeeks(27)).toBe(53);
  });
});

describe("heatmapWindow", () => {
  it("matches the Usage page's makeWindow, key order included", () => {
    const now = new Date("2026-12-10T10:42:00Z");
    const expected = makeWindow(26 * 7, now);
    const window = heatmapWindow(expected.untilDay, expected.timeZone, 26);
    expect(JSON.stringify(window)).toBe(JSON.stringify(expected));
  });
});

describe("buildActivityHeatmap", () => {
  it("ends with today in the last column and leaves later days of that week out", () => {
    const heatmap = buildActivityHeatmap({ today, weeks: 3, daily: [] });
    expect(heatmap.cells).toHaveLength(7 + 7 + 5);
    expect(heatmap.cells[0]?.day).toBe("2026-11-22");
    expect(heatmap.cells.at(-1)?.day).toBe(today);
    expect(heatmap.totalTokens).toBe(0);
    expect(heatmap.cells.every((cell) => cell.level === 0)).toBe(true);
  });

  it("totals only the visible days and keeps each day's tokens and cost", () => {
    const heatmap = buildActivityHeatmap({
      today,
      weeks: 1,
      daily: [
        { day: "2026-12-05", totalTokens: 9_000, costUsd: 9 },
        { day: "2026-12-07", totalTokens: 1_000, costUsd: 0.5 },
        { day: today, totalTokens: 3_000, costUsd: 1.25 },
      ],
    });
    expect(heatmap.cells.map((cell) => cell.day)).toEqual([
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      today,
    ]);
    expect(heatmap.totalTokens).toBe(4_000);
    expect(heatmap.totalCostUsd).toBe(1.75);
    expect(heatmap.cells[1]).toMatchObject({ totalTokens: 1_000, costUsd: 0.5, level: 1 });
    expect(heatmap.cells.at(-1)).toMatchObject({ totalTokens: 3_000, level: 4 });
  });

  it("renders nothing for a zero-width sidebar", () => {
    expect(buildActivityHeatmap({ today, weeks: 0, daily: [] }).cells).toEqual([]);
  });
});

describe("heatmap levels", () => {
  it("splits active days at their quartiles and keeps idle days empty", () => {
    const thresholds = heatmapThresholds([0, 10, 20, 0, 30, 40]);
    expect(thresholds).toEqual([17.5, 25, 32.5]);
    expect([0, 10, 20, 30, 40].map((value) => heatmapLevel(value, thresholds))).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it("has no thresholds without activity", () => {
    expect(heatmapThresholds([0, 0])).toBeNull();
    expect(heatmapLevel(5, null)).toBe(0);
  });
});

describe("heatmapMonthLabels", () => {
  it("labels the column where each month starts and drops a label without room", () => {
    const heatmap = buildActivityHeatmap({ today, weeks: 18, daily: [] });
    expect(heatmap.cells[0]?.day).toBe("2026-08-09");
    // December starts in the last column, too narrow for its label.
    expect(heatmap.months).toEqual([
      { column: 0, span: 4, day: "2026-08-09" },
      { column: 4, span: 4, day: "2026-09-06" },
      { column: 8, span: 4, day: "2026-10-04" },
      { column: 12, span: 6, day: "2026-11-01" },
    ]);
  });

  it("lets a partial first month give way when the next label would collide", () => {
    // Columns start 18 Oct, 25 Oct, then 1 Nov: October has two columns before November.
    expect(heatmapMonthLabels("2026-10-18", 8)).toEqual([
      { column: 2, span: 6, day: "2026-11-01" },
    ]);
  });
});

describe("moveHeatmapIndex", () => {
  it("steps days vertically and weeks horizontally, clamped to the grid", () => {
    expect(moveHeatmapIndex(10, "ArrowUp", 19)).toBe(9);
    expect(moveHeatmapIndex(10, "ArrowDown", 19)).toBe(11);
    expect(moveHeatmapIndex(10, "ArrowLeft", 19)).toBe(3);
    expect(moveHeatmapIndex(3, "ArrowLeft", 19)).toBe(3);
    expect(moveHeatmapIndex(14, "ArrowRight", 19)).toBe(18);
    expect(moveHeatmapIndex(0, "ArrowUp", 19)).toBe(0);
    expect(moveHeatmapIndex(5, "End", 19)).toBe(18);
    expect(moveHeatmapIndex(5, "Home", 19)).toBe(0);
    expect(moveHeatmapIndex(5, "a", 19)).toBeNull();
  });
});

describe("formatting and identity", () => {
  it("names a day with its weekday and year", () => {
    expect(formatHeatmapDate(today, "en")).toBe("Thu, Dec 10, 2026");
  });

  it("keys day totals by content", () => {
    const daily = [{ day: today, totalTokens: 5, costUsd: 0.1 }];
    expect(heatmapDailyKey(daily)).toBe(heatmapDailyKey([{ ...daily[0]! }]));
    expect(heatmapDailyKey(daily)).not.toBe(heatmapDailyKey([{ ...daily[0]!, totalTokens: 6 }]));
  });
});
