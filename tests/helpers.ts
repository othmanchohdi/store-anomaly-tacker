import { addDays, type LocalDate } from "../app/lib/time";
import { createSeriesReader, type BucketRow } from "../app/lib/engine/series";
import type { Source } from "../app/lib/engine/types";

export const TODAY: LocalDate = "2027-01-20"; // a Wednesday

export interface DayShape {
  sessions: number;
  atcRate: number;
  checkoutRate: number;
  orders: number;
  /** pixel checkout_completed events */
  pixelPurchases?: number;
  platform?: Partial<Record<Source, number>>; // daily purchases per ad source
  /** GA4 sessions (daily). */
  ga4Sessions?: number;
  /** Search Console clicks and impressions (daily). */
  organicClicks?: number;
  organicImpressions?: number;
}

export const NORMAL: DayShape = {
  sessions: 2400,
  atcRate: 0.1,
  checkoutRate: 0.04,
  orders: 48,
  pixelPurchases: 40,
  platform: { meta: 40, ga4: 46, google_ads: 30, tiktok: 20 },
};

/** Spread a daily total evenly over 24 hours (integers). */
function spread(total: number): number[] {
  const base = Math.floor(total / 24);
  const hours = new Array(24).fill(base);
  let rest = total - base * 24;
  for (let h = 0; rest > 0; h = (h + 1) % 24, rest--) hours[h]++;
  return hours;
}

function pushDay(rows: BucketRow[], date: LocalDate, d: DayShape) {
  const add = (source: string, metric: string, total: number, hourly = true) => {
    if (!hourly) {
      rows.push({ source, metric, date, hour: 0, value: total });
      return;
    }
    spread(total).forEach((value, hour) => {
      if (value) rows.push({ source, metric, date, hour, value });
    });
  };
  add("shopify_pixel", "sessions", d.sessions);
  add("shopify_pixel", "sessions_with_cart_additions", Math.round(d.sessions * d.atcRate));
  add("shopify_pixel", "sessions_reached_checkout", Math.round(d.sessions * d.checkoutRate));
  add("shopify_pixel", "checkout_completed", d.pixelPurchases ?? 0);
  add("shopify_orders", "orders", d.orders);
  for (const [src, n] of Object.entries(d.platform ?? {})) add(src, "purchase", n ?? 0, false);
  if (d.ga4Sessions !== undefined) add("ga4", "sessions", d.ga4Sessions, false);
  if (d.organicClicks !== undefined) add("search_console", "organic_clicks", d.organicClicks, false);
  if (d.organicImpressions !== undefined) add("search_console", "organic_impressions", d.organicImpressions, false);
}

/**
 * 35 days of normal history, with optional overrides for specific dates.
 */
export function buildReader(
  overrides: Record<LocalDate, Partial<DayShape>> = {},
  opts: {
    historyDays?: number;
    coverage?: Partial<Record<Source, LocalDate | null>>;
    /** Values added to every day (before per-date overrides). */
    base?: Partial<DayShape>;
  } = {},
) {
  const historyDays = opts.historyDays ?? 35;
  const rows: BucketRow[] = [];
  for (let i = historyDays; i >= 0; i--) {
    const date = addDays(TODAY, -i);
    const shape: DayShape = {
      ...NORMAL,
      ...opts.base,
      ...overrides[date],
      platform: { ...NORMAL.platform, ...(overrides[date]?.platform ?? {}) },
    };
    pushDay(rows, date, shape);
  }
  const start = addDays(TODAY, -historyDays);
  const coverage: Partial<Record<Source, LocalDate | null>> = {
    shopify_pixel: start,
    shopify_orders: start,
    meta: start,
    ga4: start,
    google_ads: start,
    tiktok: start,
    ...opts.coverage,
  };
  return createSeriesReader(rows, coverage);
}
