import type { LocalDate } from "../time";

/** Where a number came from. */
export type Source =
  | "shopify_pixel" // our web pixel extension (funnel events)
  | "shopify_orders" // Admin API orders
  | "shopify_analytics" // optional ShopifyQL backfill
  | "ga4"
  | "google_ads"
  | "meta"
  | "tiktok"
  | "search_console";

export type AdPlatform = "ga4" | "google_ads" | "meta" | "tiktok";
export const AD_PLATFORMS: AdPlatform[] = ["ga4", "google_ads", "meta", "tiktok"];

/** Every outside platform a store can connect (ad and analytics platforms plus Search Console). */
export type ConnectorId = AdPlatform | "search_console";
export const CONNECTORS: ConnectorId[] = [...AD_PLATFORMS, "search_console"];

/** Metric names stored in buckets. */
export type BucketMetric =
  | "sessions"
  | "sessions_with_cart_additions"
  | "sessions_reached_checkout"
  | "checkout_completed"
  | "orders"
  | "purchase"
  | "add_to_cart"
  | "begin_checkout"
  // Phase 2: pixel sessions where the visitor allowed marketing cookies (consent signal).
  | "sessions_marketing_allowed"
  // Google Search Console (organic search, daily).
  | "organic_clicks"
  | "organic_impressions";

export type Category = "storefront" | "tracking" | "traffic" | "unknown";
export type Severity = "critical" | "warning";

/**
 * Reads a series value: the sum of hourly buckets 0..throughHour (inclusive)
 * for one local date. Returns null when we have no coverage for that date
 * (source not connected yet), and 0 when covered but nothing happened.
 */
export type SeriesReader = (
  source: Source,
  metric: BucketMetric,
  date: LocalDate,
  throughHour: number,
) => number | null;

export interface Thresholds {
  /** Fractional drops, e.g. 0.25 = 25%. */
  addToCartDrop: number;
  reachedCheckoutDrop: number;
  conversionDrop: number;
  /** Pixel or platform event count falls by this fraction (0.5 = half). */
  pixelEventDrop: number;
  /** Orders within +/- this fraction of baseline count as "holding steady". */
  ordersSteadyBand: number;
  /** Sessions rising by this fraction counts as a traffic-mix change. */
  trafficShiftBand: number;
  /** Rules do not run below this many sessions today (so far). */
  minSessionsPerDay: number;
  /** Platform purchases / Shopify orders must stay within this band. */
  platformRatioMin: number;
  platformRatioMax: number;
  /** Platform and order rules skip when the baseline count is below this. */
  minBaselineEvents: number;
  /** Same-weekday baseline days required (out of 4 in 28 days). */
  minBaselineDays: number;
  /** Consecutive OK days before an open anomaly resolves. */
  resolveAfterOkDays: number;
  /** Hours between alerts for the same metric. */
  cooldownHours: number;
  /** Organic clicks (Search Console) falling by this fraction raises an SEO alert. */
  seoClicksDrop: number;
  /** SEO rule skips when the baseline has fewer clicks a day than this. */
  seoMinBaselineClicks: number;
}

export interface Evaluation {
  /** Stable key, e.g. "add_to_cart_rate" or "pixel_health:meta". */
  metricKey: string;
  /** The local date the evaluation describes. */
  date: LocalDate;
  status: "breach" | "ok" | "skipped";
  skipReason?: string;
  observed?: number;
  baseline?: number;
  /** Signed fractional change vs baseline, e.g. -0.27. */
  change?: number;
  category?: Category;
  severity?: Severity;
  title?: string;
  likelyCause?: string;
  nextCheck?: string;
  details?: Record<string, unknown>;
}
