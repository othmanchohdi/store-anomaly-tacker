/**
 * Phase 4-5: data shapes shared by the read API (mobile app) and the online
 * dashboard. Pure functions, unit-tested. No relative imports so the file can
 * run on its own in tests.
 */

/** Version of the JSON shapes below. Bump when a field changes meaning. */
export const CLIENT_API_VERSION = 1;

export interface AnomalyRow {
  id: string;
  metricKey: string;
  status: string;
  severity: string;
  category: string;
  title: string;
  likelyCause: string;
  nextCheck: string;
  observed: number | null;
  baseline: number | null;
  change: number | null;
  date: string;
  detectedAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
}

export interface AnomalyDTO {
  id: string;
  metricKey: string;
  status: "open" | "resolved";
  severity: "critical" | "warning";
  category: "storefront" | "tracking" | "traffic" | "unknown";
  /** Badge text shown in Shopify admin: Critical, Warning or Tracking. */
  label: string;
  title: string;
  likelyCause: string;
  nextCheck: string;
  observed: number | null;
  baseline: number | null;
  change: number | null;
  date: string;
  detectedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export function anomalyLabel(category: string, severity: string): string {
  if (category === "tracking") return "Tracking";
  return severity === "critical" ? "Critical" : "Warning";
}

const CATEGORIES = ["storefront", "tracking", "traffic", "unknown"] as const;

export function toAnomalyDTO(a: AnomalyRow): AnomalyDTO {
  const category = (CATEGORIES as readonly string[]).includes(a.category)
    ? (a.category as AnomalyDTO["category"])
    : "unknown";
  return {
    id: a.id,
    metricKey: a.metricKey,
    status: a.status === "resolved" ? "resolved" : "open",
    severity: a.severity === "critical" ? "critical" : "warning",
    category,
    label: anomalyLabel(category, a.severity),
    title: a.title,
    likelyCause: a.likelyCause,
    nextCheck: a.nextCheck,
    observed: finiteOrNull(a.observed),
    baseline: finiteOrNull(a.baseline),
    change: finiteOrNull(a.change),
    date: a.date,
    detectedAt: a.detectedAt.toISOString(),
    lastSeenAt: a.lastSeenAt.toISOString(),
    resolvedAt: a.resolvedAt ? a.resolvedAt.toISOString() : null,
  };
}

function finiteOrNull(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Cursor for "anomalies newer first": detectedAt + id, opaque to clients. */
export function encodeCursor(detectedAt: Date, id: string): string {
  return Buffer.from(`${detectedAt.toISOString()}|${id}`, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string | null | undefined): { detectedAt: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const d = new Date(iso);
    if (!id || Number.isNaN(d.getTime()) || id.length > 64) return null;
    return { detectedAt: d, id };
  } catch {
    return null;
  }
}

export type StatusFilter = "open" | "resolved" | "all";

export function parseStatusFilter(v: string | null | undefined): StatusFilter {
  return v === "resolved" || v === "all" ? v : "open";
}

export function parseLimit(v: string | null | undefined, def = 20, max = 50): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) return def;
  return Math.min(n, max);
}

/** Inclusive list of local dates ending at `today`, oldest first. */
export function dateRange(today: string, days: number): string[] {
  const [y, m, d] = today.split("-").map(Number);
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  }
  return out;
}

export interface BucketSum {
  source: string;
  metric: string;
  date: string;
  value: number;
}

export interface DailyPoint {
  date: string;
  /** null = no data for this day (source not connected yet). */
  sessions: number | null;
  addToCart: number | null;
  reachedCheckout: number | null;
  orders: number | null;
  addToCartRate: number | null;
  reachedCheckoutRate: number | null;
  conversionRate: number | null;
}

/**
 * Daily funnel numbers from bucket sums (already grouped by date). Days with no
 * pixel rows have null sessions; days with no order rows have null orders.
 * `funnelSource` follows the check engine (pixel, or Shopify analytics backfill).
 */
export function buildDailySeries(
  rows: BucketSum[],
  dates: string[],
  funnelSource = "shopify_pixel",
): DailyPoint[] {
  const get = (source: string, metric: string, date: string): number | null => {
    let found = false;
    let total = 0;
    for (const r of rows) {
      if (r.source === source && r.metric === metric && r.date === date) {
        found = true;
        total += r.value;
      }
    }
    return found ? total : null;
  };
  const hasSource = (source: string, date: string) => rows.some((r) => r.source === source && r.date === date);
  const rate = (num: number | null, den: number | null) =>
    num === null || den === null || den <= 0 ? null : num / den;

  return dates.map((date) => {
    const funnelCovered = hasSource(funnelSource, date);
    const ordersCovered = hasSource("shopify_orders", date);
    const sessions = funnelCovered ? (get(funnelSource, "sessions", date) ?? 0) : null;
    const addToCart = funnelCovered ? (get(funnelSource, "sessions_with_cart_additions", date) ?? 0) : null;
    const reachedCheckout = funnelCovered ? (get(funnelSource, "sessions_reached_checkout", date) ?? 0) : null;
    const orders = ordersCovered ? (get("shopify_orders", "orders", date) ?? 0) : null;
    return {
      date,
      sessions,
      addToCart,
      reachedCheckout,
      orders,
      addToCartRate: rate(addToCart, sessions),
      reachedCheckoutRate: rate(reachedCheckout, sessions),
      conversionRate: rate(orders, sessions),
    };
  });
}

export interface EvaluationLike {
  metricKey: string;
  status: "breach" | "ok" | "skipped";
  skipReason?: string;
  observed?: number;
  baseline?: number;
  change?: number;
  severity?: string;
}

export interface MetricTile {
  key: string;
  label: string;
  status: "critical" | "warning" | "healthy" | "waiting";
  observed: number | null;
  baseline: number | null;
  change: number | null;
  note: string;
}

export const TILE_METRICS: { key: string; label: string }[] = [
  { key: "add_to_cart_rate", label: "Add-to-cart rate" },
  { key: "reached_checkout_rate", label: "Reached checkout" },
  { key: "conversion_rate", label: "Conversion rate" },
];

/** Same reading of the last check as the Overview cards in Shopify admin. */
export function metricTiles(
  evaluations: EvaluationLike[],
  skipNote: (reason?: string) => string,
  formatBaseline: (v: number | null | undefined) => string,
): MetricTile[] {
  return TILE_METRICS.map(({ key, label }) => {
    const ev = evaluations.find((e) => e.metricKey === key);
    const observed = finiteOrNull(ev?.observed);
    if (!ev || ev.status === "skipped") {
      return { key, label, status: "waiting", observed, baseline: null, change: null, note: skipNote(ev?.skipReason) };
    }
    const status: MetricTile["status"] =
      ev.status === "breach" ? (ev.severity === "critical" ? "critical" : "warning") : "healthy";
    return {
      key,
      label,
      status,
      observed,
      baseline: finiteOrNull(ev.baseline),
      change: finiteOrNull(ev.change),
      note: `Baseline ${formatBaseline(ev.baseline)}`,
    };
  });
}

/** One-line health summary for the top of the dashboard and the phone app. */
export function healthHeadline(openCritical: number, openOther: number, lastCheckAt: Date | null): string {
  if (!lastCheckAt) return "Waiting for the first check.";
  if (openCritical > 0) {
    return openCritical === 1 ? "1 critical anomaly needs a look." : `${openCritical} critical anomalies need a look.`;
  }
  if (openOther > 0) return openOther === 1 ? "1 open anomaly to review." : `${openOther} open anomalies to review.`;
  return "No open anomalies. Checks are watching your store.";
}
