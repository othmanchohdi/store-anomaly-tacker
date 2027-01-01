/**
 * Chart geometry for the dashboard's small SVG charts (pure, unit-tested).
 * No chart library: a few bars and one line are enough.
 */

export interface ChartBox {
  width: number;
  height: number;
  /** Space kept at the bottom for date labels. */
  bottom: number;
  top: number;
}

export const DEFAULT_BOX: ChartBox = { width: 480, height: 160, bottom: 20, top: 8 };

export interface Bar {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
}

/** Bars for non-null values, scaled to the largest one. */
export function barGeometry(values: (number | null)[], box: ChartBox = DEFAULT_BOX): Bar[] {
  const n = values.length;
  if (n === 0) return [];
  const max = Math.max(0, ...values.filter((v): v is number => v !== null && Number.isFinite(v)));
  const plotH = box.height - box.bottom - box.top;
  const slot = box.width / n;
  const w = Math.max(1, slot * 0.7);
  const bars: Bar[] = [];
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) return;
    const h = max > 0 ? (v / max) * plotH : 0;
    bars.push({
      index: i,
      x: i * slot + (slot - w) / 2,
      y: box.top + plotH - h,
      width: w,
      height: h,
      value: v,
    });
  });
  return bars;
}

export interface LinePoint {
  index: number;
  x: number;
  y: number;
  value: number;
}

/**
 * Points and an SVG path for a line. Null values break the line into
 * segments. The y axis starts at 0 so small moves don't look dramatic.
 */
export function lineGeometry(
  values: (number | null)[],
  box: ChartBox = DEFAULT_BOX,
): { points: LinePoint[]; path: string; max: number } {
  const n = values.length;
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const max = nums.length ? Math.max(...nums) * 1.15 || 1 : 1;
  const plotH = box.height - box.bottom - box.top;
  const slot = n > 0 ? box.width / n : box.width;
  const points: LinePoint[] = [];
  let path = "";
  let penDown = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      penDown = false;
      return;
    }
    const x = i * slot + slot / 2;
    const y = box.top + plotH - (v / max) * plotH;
    points.push({ index: i, x, y, value: v });
    path += `${penDown ? "L" : "M"}${round(x)} ${round(y)} `;
    penDown = true;
  });
  return { points, path: path.trim(), max };
}

/** Indexes to label on the x axis (first, last and a few between). */
export function labelIndexes(n: number, maxLabels = 5): number[] {
  if (n <= 0) return [];
  if (n <= maxLabels) return [...Array(n).keys()];
  const step = (n - 1) / (maxLabels - 1);
  return [...new Set([...Array(maxLabels).keys()].map((k) => Math.round(k * step)))];
}

/** "2027-01-05" → "Jan 5" */
export function shortDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!y || !m || !d) return date;
  return `${months[m - 1]} ${d}`;
}

function round(v: number) {
  return Math.round(v * 10) / 10;
}
