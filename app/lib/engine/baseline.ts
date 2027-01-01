import { addDays, type LocalDate } from "../time";

/** The same weekday on each of the previous four weeks (28-day window). */
export function sameWeekdayBaselineDates(date: LocalDate): LocalDate[] {
  return [7, 14, 21, 28].map((d) => addDays(date, -d));
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Baseline from same-weekday values. Uses the median so one unusual day
 * (a sale, an outage) does not drag the baseline. Returns null when fewer
 * than `minDays` values are available.
 */
export function baselineFrom(values: (number | null)[], minDays: number): number | null {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (present.length < Math.max(1, minDays)) return null;
  return median(present);
}

export function relativeChange(observed: number, baseline: number): number | null {
  if (baseline === 0) return null;
  return (observed - baseline) / baseline;
}
