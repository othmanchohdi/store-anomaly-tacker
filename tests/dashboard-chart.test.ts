import { describe, expect, it } from "vitest";
import { DEFAULT_BOX, barGeometry, labelIndexes, lineGeometry, shortDate } from "../app/dashboard/chart";

describe("dashboard charts", () => {
  it("scales bars to the largest value and skips missing days", () => {
    const bars = barGeometry([10, null, 20]);
    expect(bars.map((b) => b.index)).toEqual([0, 2]);
    const plotH = DEFAULT_BOX.height - DEFAULT_BOX.bottom - DEFAULT_BOX.top;
    expect(bars[1].height).toBeCloseTo(plotH);
    expect(bars[0].height).toBeCloseTo(plotH / 2);
    expect(bars[1].x).toBeGreaterThan(bars[0].x);
  });

  it("handles all-zero and empty data", () => {
    expect(barGeometry([0, 0]).every((b) => b.height === 0)).toBe(true);
    expect(barGeometry([])).toEqual([]);
    expect(lineGeometry([]).path).toBe("");
  });

  it("breaks the line where a day is missing", () => {
    const { path, points } = lineGeometry([0.1, 0.12, null, 0.11]);
    expect(points).toHaveLength(3);
    expect(path.match(/M/g)).toHaveLength(2);
  });

  it("labels a few days along the axis", () => {
    expect(labelIndexes(14)).toEqual([0, 3, 7, 10, 13]);
    expect(labelIndexes(3)).toEqual([0, 1, 2]);
    expect(shortDate("2027-01-05")).toBe("Jan 5");
  });
});
