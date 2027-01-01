/**
 * Builds the engine's seasonality input from metric buckets: the metric's
 * values on the four same-weekday baseline days, so the engine can see how
 * noisy the baseline is.
 */
import { sameWeekdayBaselineDates } from "../engine/baseline";
import type { BucketMetric, SeriesReader, Source } from "../engine/types";
import type { LocalDate } from "../time";

const FUNNEL_NUMERATOR: Record<string, [Source | "funnel", BucketMetric]> = {
  add_to_cart_rate: ["funnel", "sessions_with_cart_additions"],
  reached_checkout_rate: ["funnel", "sessions_reached_checkout"],
  conversion_rate: ["shopify_orders", "orders"],
};

export function baselineValuesFor(
  reader: SeriesReader,
  metricKey: string,
  date: LocalDate,
  throughHour: number,
  funnelSource: Source = "shopify_pixel",
): (number | null)[] {
  const dates = sameWeekdayBaselineDates(date);
  const num = FUNNEL_NUMERATOR[metricKey];
  if (num) {
    const src = num[0] === "funnel" ? funnelSource : num[0];
    return dates.map((d) => {
      const n = reader(src, num[1], d, throughHour);
      const s = reader(funnelSource, "sessions", d, throughHour);
      return n === null || s === null || s === 0 ? null : n / s;
    });
  }
  const m = /^pixel_health:(.+)$/.exec(metricKey);
  if (m) {
    const source = m[1] as Source;
    const metric: BucketMetric = source === "shopify_pixel" ? "checkout_completed" : "purchase";
    return dates.map((d) => reader(source, metric, d, 23));
  }
  const st = /^session_tracking:(.+)$/.exec(metricKey);
  if (st) return dates.map((d) => reader(st[1] as Source, "sessions", d, 23));
  if (metricKey === "seo_clicks:search_console") {
    return dates.map((d) => reader("search_console", "organic_clicks", d, 23));
  }
  const r = /^platform_ratio:(.+)$/.exec(metricKey);
  if (r) {
    const source = r[1] as Source;
    return dates.map((d) => {
      const p = reader(source, "purchase", d, 23);
      const o = reader("shopify_orders", "orders", d, 23);
      return p === null || o === null || o === 0 ? null : p / o;
    });
  }
  return [];
}
