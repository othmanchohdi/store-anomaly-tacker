/**
 * The deterministic check engine (Phase 1).
 *
 * Pure functions only: no database, no network. The server layer loads metric
 * buckets, wraps them in a SeriesReader and passes them here. Every rule
 * compares a value with a 28-day, same-weekday baseline, measured up to the
 * same hour of the day so partial-day (hourly) checks compare like with like.
 */
import { addDays, type LocalDate } from "../time";
import { baselineFrom, relativeChange, sameWeekdayBaselineDates } from "./baseline";
import { SOURCE_LABELS, funnelCopy, pixelHealthCopy, ratioCopy, seoCopy, sessionTrackingCopy } from "./copy";
import type {
  BucketMetric,
  Category,
  Evaluation,
  SeriesReader,
  Severity,
  Source,
  Thresholds,
} from "./types";

const EPS = 1e-9;

export function severityFor(category: Category): Severity {
  return category === "traffic" || category === "unknown" ? "warning" : "critical";
}

function rate(
  reader: SeriesReader,
  numSource: Source,
  numMetric: BucketMetric,
  denSource: Source,
  date: LocalDate,
  hour: number,
): number | null {
  const n = reader(numSource, numMetric, date, hour);
  const d = reader(denSource, "sessions", date, hour);
  if (n === null || d === null || d === 0) return null;
  return n / d;
}

function countBaseline(
  reader: SeriesReader,
  source: Source,
  metric: BucketMetric,
  date: LocalDate,
  hour: number,
  t: Thresholds,
): number | null {
  return baselineFrom(
    sameWeekdayBaselineDates(date).map((d) => reader(source, metric, d, hour)),
    t.minBaselineDays,
  );
}

function change(reader: SeriesReader, source: Source, metric: BucketMetric, date: LocalDate, hour: number, t: Thresholds) {
  const observed = reader(source, metric, date, hour);
  const baseline = countBaseline(reader, source, metric, date, hour, t);
  if (observed === null || baseline === null || baseline === 0) return null;
  return { observed, baseline, change: (observed - baseline) / baseline };
}

type FunnelKey = "add_to_cart_rate" | "reached_checkout_rate" | "conversion_rate";

interface FunnelRule {
  key: FunnelKey;
  numSource: (funnel: Source) => Source;
  numMetric: BucketMetric;
  drop: (t: Thresholds) => number;
}

const FUNNEL_RULES: FunnelRule[] = [
  {
    key: "add_to_cart_rate",
    numSource: (f) => f,
    numMetric: "sessions_with_cart_additions",
    drop: (t) => t.addToCartDrop,
  },
  {
    key: "reached_checkout_rate",
    numSource: (f) => f,
    numMetric: "sessions_reached_checkout",
    drop: (t) => t.reachedCheckoutDrop,
  },
  {
    key: "conversion_rate",
    numSource: () => "shopify_orders",
    numMetric: "orders",
    drop: (t) => t.conversionDrop,
  },
];

/**
 * Funnel rate rules for one local date, measured through `throughHour`.
 * `funnelSource` is where sessions and funnel steps come from (the web pixel,
 * or Shopify analytics when the optional backfill is on).
 */
export function evaluateFunnel(
  reader: SeriesReader,
  date: LocalDate,
  throughHour: number,
  t: Thresholds,
  funnelSource: Source = "shopify_pixel",
): Evaluation[] {
  const sessionsToday = reader(funnelSource, "sessions", date, throughHour);
  const ordersChg = change(reader, "shopify_orders", "orders", date, throughHour, t);
  const sessionsChg = change(reader, funnelSource, "sessions", date, throughHour, t);

  return FUNNEL_RULES.map((rule): Evaluation => {
    const base: Evaluation = { metricKey: rule.key, date, status: "skipped" };
    if (sessionsToday === null) return { ...base, skipReason: "no_data" };
    if (sessionsToday < t.minSessionsPerDay) {
      return { ...base, skipReason: "low_traffic", details: { sessions: sessionsToday } };
    }
    const numSource = rule.numSource(funnelSource);
    const observed = rate(reader, numSource, rule.numMetric, funnelSource, date, throughHour);
    if (observed === null) return { ...base, skipReason: "no_data" };
    const baseline = baselineFrom(
      sameWeekdayBaselineDates(date).map((d) =>
        rate(reader, numSource, rule.numMetric, funnelSource, d, throughHour),
      ),
      t.minBaselineDays,
    );
    if (baseline === null) return { ...base, skipReason: "baseline_building" };
    const chg = relativeChange(observed, baseline);
    if (chg === null) return { ...base, skipReason: "baseline_zero" };

    const details = {
      throughHour,
      sessions: sessionsToday,
      ordersChange: ordersChg?.change ?? null,
      sessionsChange: sessionsChg?.change ?? null,
    };
    if (chg > -rule.drop(t) + EPS) {
      return { ...base, status: "ok", observed, baseline, change: chg, details };
    }

    const category = classifyFunnel(rule.key, ordersChg?.change ?? null, sessionsChg?.change ?? null, t);
    const copy = funnelCopy(rule.key, category, chg, ordersChg?.change ?? null, sessionsChg?.change ?? null);
    return {
      ...base,
      status: "breach",
      observed,
      baseline,
      change: chg,
      category,
      severity: severityFor(category),
      ...copy,
      details,
    };
  });
}

/**
 * Early warning for the app's own pixel: sessions collapse (same-hour
 * baseline) while orders hold. Without this, a dead pixel would only show as
 * "low traffic" and skip the funnel rules until the next daily check.
 */
export function evaluatePixelSessions(
  reader: SeriesReader,
  date: LocalDate,
  throughHour: number,
  t: Thresholds,
): Evaluation | null {
  const sessions = change(reader, "shopify_pixel", "sessions", date, throughHour, t);
  if (!sessions) return null;
  if (sessions.baseline < t.minSessionsPerDay) return null;
  const orders = change(reader, "shopify_orders", "orders", date, throughHour, t);
  const metricKey = "pixel_health:shopify_pixel";
  if (sessions.change > -t.pixelEventDrop + EPS) return null; // let the daily rule judge "ok"
  if (!orders || orders.change <= -t.ordersSteadyBand) return null; // sales really fell
  const label = SOURCE_LABELS.shopify_pixel;
  return {
    metricKey,
    date,
    status: "breach",
    observed: sessions.observed,
    baseline: sessions.baseline,
    change: sessions.change,
    category: "tracking",
    severity: "critical",
    title: `${label} sessions down ${Math.round(Math.abs(sessions.change) * 100)}%, orders steady`,
    likelyCause: `Likely cause: tracking issue. Shopify orders are within ${Math.round(Math.abs(orders.change) * 100)}% of their baseline, so shoppers are still buying.`,
    nextCheck:
      "Next check: confirm Anomaly Tracker's app pixel is still connected under Settings > Customer events in Shopify, and that the cookie banner has not changed.",
    details: { throughHour, ordersChange: orders.change, source: "shopify_pixel" },
  };
}

/**
 * Pixel-mismatch rule (README): orders steady while tracked events fall
 * means a tracking problem, not a store problem.
 */
export function classifyFunnel(
  key: FunnelKey,
  ordersChange: number | null,
  sessionsChange: number | null,
  t: Thresholds,
): Category {
  if (key === "conversion_rate") {
    // Orders over sessions. More sessions without more orders = traffic mix.
    if (sessionsChange !== null && sessionsChange >= t.trafficShiftBand - EPS) return "traffic";
    return ordersChange === null ? "unknown" : "storefront";
  }
  if (ordersChange === null) return "unknown";
  // Funnel events fell but orders held (or rose): the events are not being tracked.
  if (ordersChange > -t.ordersSteadyBand) return "tracking";
  return "storefront";
}

/** Platforms the pixel-health and ratio rules look at. */
export const HEALTH_SOURCES: Source[] = ["shopify_pixel", "ga4", "google_ads", "meta", "tiktok"];

function purchaseMetricFor(source: Source): BucketMetric {
  return source === "shopify_pixel" ? "checkout_completed" : "purchase";
}

/**
 * Pixel and event health for each connected source, on a full past day
 * (normally yesterday, so ad-platform data is complete).
 */
export function evaluatePixelHealth(
  reader: SeriesReader,
  date: LocalDate,
  t: Thresholds,
  sources: Source[] = HEALTH_SOURCES,
): Evaluation[] {
  const H = 23;
  const orders = change(reader, "shopify_orders", "orders", date, H, t);
  const out: Evaluation[] = [];

  for (const source of sources) {
    const metricKey = `pixel_health:${source}`;
    const metric = purchaseMetricFor(source);
    const base: Evaluation = { metricKey, date, status: "skipped" };
    const observed = reader(source, metric, date, H);
    if (observed === null) continue; // not connected: no evaluation at all
    const baseline = countBaseline(reader, source, metric, date, H, t);
    if (baseline === null) {
      out.push({ ...base, skipReason: "baseline_building" });
      continue;
    }
    if (baseline < t.minBaselineEvents) {
      out.push({ ...base, skipReason: "low_volume", details: { baseline } });
      continue;
    }
    const chg = (observed - baseline) / baseline;
    const label = SOURCE_LABELS[source] ?? source;
    const dropped = chg <= -t.pixelEventDrop + EPS;
    // Orders holding (or rising) while events fall = tracking problem.
    const ordersSteady = orders !== null && orders.change > -t.ordersSteadyBand;
    const details = { ordersChange: orders?.change ?? null, source };

    if (dropped && ordersSteady) {
      out.push({
        ...base,
        status: "breach",
        observed,
        baseline,
        change: chg,
        category: "tracking",
        severity: "critical",
        ...pixelHealthCopy(label, chg, orders!.change, source),
        details,
      });
    } else if (dropped && orders === null) {
      out.push({ ...base, skipReason: "no_order_baseline", observed, baseline, change: chg, details });
    } else {
      // A drop with orders also down is a sales drop, covered by the funnel rules.
      out.push({ ...base, status: "ok", observed, baseline, change: chg, details });
    }
  }
  return out;
}

/**
 * Orders vs. ad-platform purchases. Alerts when the ratio leaves the band,
 * and only when the baseline ratio was inside it, so a platform that always
 * under-reports (attribution windows) does not alert every day.
 */
export function evaluatePlatformRatio(
  reader: SeriesReader,
  date: LocalDate,
  t: Thresholds,
  sources: Source[] = ["ga4", "google_ads", "meta", "tiktok"],
  alreadyBreached: Set<string> = new Set(),
): Evaluation[] {
  const H = 23;
  const out: Evaluation[] = [];
  const ordersToday = reader("shopify_orders", "orders", date, H);

  const dailyRatio = (source: Source, d: LocalDate) => {
    const p = reader(source, "purchase", d, H);
    const o = reader("shopify_orders", "orders", d, H);
    if (p === null || o === null || o < t.minBaselineEvents) return null;
    return p / o;
  };

  for (const source of sources) {
    const metricKey = `platform_ratio:${source}`;
    const base: Evaluation = { metricKey, date, status: "skipped" };
    const platformToday = reader(source, "purchase", date, H);
    if (platformToday === null) continue;
    if (alreadyBreached.has(`pixel_health:${source}`)) {
      out.push({ ...base, skipReason: "covered_by_pixel_health" });
      continue;
    }
    if (ordersToday === null || ordersToday < t.minBaselineEvents) {
      out.push({ ...base, skipReason: "low_volume", details: { orders: ordersToday } });
      continue;
    }
    const ratio = platformToday / ordersToday;
    const baselineRatio = baselineFrom(
      sameWeekdayBaselineDates(date).map((d) => dailyRatio(source, d)),
      t.minBaselineDays,
    );
    const inBand = (r: number) => r >= t.platformRatioMin - EPS && r <= t.platformRatioMax + EPS;
    const details = { ratio, baselineRatio, orders: ordersToday, platform: platformToday };
    if (inBand(ratio) || (baselineRatio !== null && !inBand(baselineRatio))) {
      out.push({ ...base, status: "ok", observed: ratio, baseline: baselineRatio ?? undefined, details });
      continue;
    }
    const high = ratio > t.platformRatioMax;
    out.push({
      ...base,
      status: "breach",
      observed: ratio,
      baseline: baselineRatio ?? undefined,
      change: baselineRatio ? (ratio - baselineRatio) / baselineRatio : undefined,
      category: "tracking",
      severity: "warning",
      ...ratioCopy(SOURCE_LABELS[source] ?? source, ratio, high),
      details,
    });
  }
  return out;
}

/**
 * GA4 sessions vs. the store's own traffic (app pixel sessions, or orders
 * when the pixel has no baseline yet), on a full past day. GA4 sessions
 * falling while the store's traffic holds means the GA4 tag stopped loading.
 */
export function evaluateSessionTracking(
  reader: SeriesReader,
  date: LocalDate,
  t: Thresholds,
  source: Source = "ga4",
): Evaluation | null {
  const H = 23;
  const metricKey = `session_tracking:${source}`;
  const base: Evaluation = { metricKey, date, status: "skipped" };
  const observed = reader(source, "sessions", date, H);
  if (observed === null) return null; // not connected
  const baseline = countBaseline(reader, source, "sessions", date, H, t);
  if (baseline === null) return { ...base, skipReason: "baseline_building" };
  if (baseline < t.minSessionsPerDay) return { ...base, skipReason: "low_traffic", details: { baseline } };
  const chg = (observed - baseline) / baseline;

  const pixel = change(reader, "shopify_pixel", "sessions", date, H, t);
  const orders = change(reader, "shopify_orders", "orders", date, H, t);
  const reference = pixel
    ? { label: "store sessions", change: pixel.change }
    : orders
      ? { label: "Shopify orders", change: orders.change }
      : null;
  const details = {
    source,
    pixelSessionsChange: pixel?.change ?? null,
    ordersChange: orders?.change ?? null,
  };
  const dropped = chg <= -t.pixelEventDrop + EPS;
  if (!dropped) return { ...base, status: "ok", observed, baseline, change: chg, details };
  if (!reference) return { ...base, skipReason: "no_order_baseline", observed, baseline, change: chg, details };
  if (reference.change <= -t.ordersSteadyBand) {
    // The store's own traffic fell too: a real traffic drop, not GA4.
    return { ...base, status: "ok", observed, baseline, change: chg, details };
  }
  return {
    ...base,
    status: "breach",
    observed,
    baseline,
    change: chg,
    category: "tracking",
    severity: "critical",
    ...sessionTrackingCopy(SOURCE_LABELS[source] ?? source, chg, reference.label, reference.change),
    details,
  };
}

/** Search Console impressions within this fraction of baseline count as "still appearing". */
export const SEO_IMPRESSIONS_STEADY_BAND = 0.15;

/**
 * Organic search (Search Console) on the last day with final data. Organic
 * clicks falling against the same-weekday baseline raises an SEO alert;
 * impressions tell apart "fewer clicks" (rankings, snippets) from "shown
 * less" (indexing). Category traffic, so it's a warning, not critical.
 */
export function evaluateSearchConsole(reader: SeriesReader, date: LocalDate, t: Thresholds): Evaluation | null {
  const H = 23;
  const source: Source = "search_console";
  const metricKey = "seo_clicks:search_console";
  const base: Evaluation = { metricKey, date, status: "skipped" };
  const observed = reader(source, "organic_clicks", date, H);
  if (observed === null) return null; // not connected, or no final data for that day yet
  const baseline = countBaseline(reader, source, "organic_clicks", date, H, t);
  if (baseline === null) return { ...base, skipReason: "baseline_building" };
  if (baseline < t.seoMinBaselineClicks) return { ...base, skipReason: "low_volume", details: { baseline } };
  const chg = (observed - baseline) / baseline;
  const impressions = change(reader, source, "organic_impressions", date, H, t);
  const details = {
    source,
    impressions: impressions?.observed ?? null,
    impressionsChange: impressions?.change ?? null,
    ctr: impressions && impressions.observed > 0 ? observed / impressions.observed : null,
  };
  if (chg > -t.seoClicksDrop + EPS) return { ...base, status: "ok", observed, baseline, change: chg, details };
  return {
    ...base,
    status: "breach",
    observed,
    baseline,
    change: chg,
    category: "traffic",
    severity: "warning",
    ...seoCopy(chg, impressions?.change ?? null, SEO_IMPRESSIONS_STEADY_BAND),
    details,
  };
}

export interface RunInput {
  reader: SeriesReader;
  /** Shop-local date and hour of the run. */
  today: LocalDate;
  currentHour: number;
  thresholds: Thresholds;
  funnelSource?: Source;
  /** Run platform rules (on yesterday). The caller turns this off early in the day. */
  includePlatformRules: boolean;
  /**
   * Daily-plan stores check the previous full day instead of today so far.
   */
  mode: "hourly" | "daily";
  /**
   * Last day with final Search Console data (usually 3 days ago). The SEO
   * rule runs only when this is set (Search Console connected).
   */
  seoDate?: LocalDate | null;
}

/** All Phase 1 rules for one run. */
export function evaluateAll(input: RunInput): Evaluation[] {
  const { reader, today, currentHour, thresholds: t, mode } = input;
  const yesterday = addDays(today, -1);
  const funnelDate = mode === "daily" ? yesterday : today;
  // Hourly: compare through the last complete hour.
  const throughHour = mode === "daily" ? 23 : Math.max(0, currentHour - 1);

  const evaluations = [
    ...evaluateFunnel(reader, funnelDate, throughHour, t, input.funnelSource),
  ];
  const pixelSessions =
    (input.funnelSource ?? "shopify_pixel") === "shopify_pixel"
      ? evaluatePixelSessions(reader, funnelDate, throughHour, t)
      : null;
  if (pixelSessions) evaluations.push(pixelSessions);
  if (input.includePlatformRules) {
    // The early sessions alert already covers the app pixel for this run.
    const health = evaluatePixelHealth(reader, yesterday, t).filter(
      (e) => !(pixelSessions && e.metricKey === pixelSessions.metricKey),
    );
    const breached = new Set(health.filter((e) => e.status === "breach").map((e) => e.metricKey));
    evaluations.push(...health, ...evaluatePlatformRatio(reader, yesterday, t, undefined, breached));
    const sessions = evaluateSessionTracking(reader, yesterday, t);
    if (sessions) evaluations.push(sessions);
    if (input.seoDate) {
      const seo = evaluateSearchConsole(reader, input.seoDate, t);
      if (seo) evaluations.push(seo);
    }
  }
  return evaluations;
}
