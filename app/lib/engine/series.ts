import type { LocalDate } from "../time";
import type { BucketMetric, SeriesReader, Source } from "./types";

export interface BucketRow {
  source: string;
  metric: string;
  date: string;
  hour: number;
  value: number;
}

/**
 * Builds a SeriesReader from hourly bucket rows.
 *
 * `coverage[source]` is the first local date for which that source's data is
 * complete. On or after it, a missing bucket means zero (the pixel went quiet,
 * which is exactly what we want to catch). Before it, the value is unknown.
 * `until` optionally caps coverage (for example "today" for the current day).
 */
export function createSeriesReader(
  rows: BucketRow[],
  coverage: Partial<Record<Source, LocalDate | null>>,
): SeriesReader {
  // index: source|metric|date -> 24 hourly values
  const index = new Map<string, number[]>();
  for (const r of rows) {
    if (r.hour < 0 || r.hour > 23) continue;
    const key = `${r.source}|${r.metric}|${r.date}`;
    let hours = index.get(key);
    if (!hours) {
      hours = new Array(24).fill(0);
      index.set(key, hours);
    }
    hours[r.hour] += r.value;
  }

  return (source: Source, metric: BucketMetric, date: LocalDate, throughHour: number) => {
    const start = coverage[source];
    if (!start || date < start) return null;
    const hours = index.get(`${source}|${metric}|${date}`);
    if (!hours) return 0;
    let sum = 0;
    const last = Math.min(23, Math.max(0, throughHour));
    for (let h = 0; h <= last; h++) sum += hours[h];
    return sum;
  };
}
