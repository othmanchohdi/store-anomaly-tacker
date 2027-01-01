/**
 * Pure parsers for ad-platform API responses. Kept separate from the network
 * code so they can be unit-tested with recorded response shapes.
 *
 * Every parser returns daily (or hourly) counts in this normal form:
 *   { date: "YYYY-MM-DD", hour: 0-23, metric: "purchase" | "add_to_cart" | "begin_checkout", value }
 */
import { toLocalParts } from "../time";

export interface PlatformCount {
  date: string;
  hour: number;
  metric: "purchase" | "add_to_cart" | "begin_checkout";
  value: number;
}

function add(out: Map<string, PlatformCount>, c: PlatformCount) {
  if (!Number.isFinite(c.value) || c.value <= 0) return;
  const k = `${c.date}|${c.hour}|${c.metric}`;
  const cur = out.get(k);
  if (cur) cur.value += c.value;
  else out.set(k, { ...c });
}

/** GA4 Data API runReport with dimensions [date, eventName] and metric eventCount. */
export function parseGa4Report(json: any): PlatformCount[] {
  const map: Record<string, PlatformCount["metric"]> = {
    purchase: "purchase",
    add_to_cart: "add_to_cart",
    begin_checkout: "begin_checkout",
  };
  const out = new Map<string, PlatformCount>();
  for (const row of json?.rows ?? []) {
    const raw = row.dimensionValues?.[0]?.value as string | undefined; // "20270119"
    const event = row.dimensionValues?.[1]?.value as string | undefined;
    const metric = event ? map[event] : undefined;
    if (!raw || !metric || !/^\d{8}$/.test(raw)) continue;
    const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    add(out, { date, hour: 0, metric, value: Math.round(Number(row.metricValues?.[0]?.value ?? 0)) });
  }
  return [...out.values()];
}

/** GA4 Admin API accountSummaries -> selectable properties. */
export function parseGa4Properties(json: any): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  for (const acc of json?.accountSummaries ?? []) {
    for (const p of acc.propertySummaries ?? []) {
      const id = String(p.property ?? "").replace(/^properties\//, "");
      if (id) out.push({ id, name: `${p.displayName ?? id} (${acc.displayName ?? "account"})` });
    }
  }
  return out;
}

/**
 * Google Ads searchStream for
 *   SELECT segments.date, segments.conversion_action_category, metrics.conversions FROM customer
 * The stream is an array of batches, each with `results`.
 */
export function parseGoogleAdsStream(json: any): PlatformCount[] {
  const map: Record<string, PlatformCount["metric"]> = {
    PURCHASE: "purchase",
    ADD_TO_CART: "add_to_cart",
    BEGIN_CHECKOUT: "begin_checkout",
  };
  const out = new Map<string, PlatformCount>();
  const batches = Array.isArray(json) ? json : [json];
  for (const batch of batches) {
    for (const r of batch?.results ?? []) {
      const date = r.segments?.date as string | undefined;
      const metric = map[r.segments?.conversionActionCategory as string];
      if (!date || !metric) continue;
      add(out, { date, hour: 0, metric, value: Math.round(Number(r.metrics?.conversions ?? 0)) });
    }
  }
  return [...out.values()];
}

export function parseGoogleAdsCustomers(json: any): { id: string; name: string }[] {
  return (json?.resourceNames ?? []).map((rn: string) => {
    const id = rn.replace(/^customers\//, "");
    return { id, name: `Google Ads ${id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")}` };
  });
}

/**
 * Meta pixel stats (GET /{pixel-id}/stats?aggregation=event): hourly buckets of
 * events the pixel received, independent of ad attribution.
 * TODO(verify): confirm the response shape against a live pixel.
 */
export function parseMetaPixelStats(json: any, timeZone: string): PlatformCount[] {
  const map: Record<string, PlatformCount["metric"]> = {
    Purchase: "purchase",
    AddToCart: "add_to_cart",
    InitiateCheckout: "begin_checkout",
  };
  const out = new Map<string, PlatformCount>();
  for (const bucket of json?.data ?? []) {
    const start = new Date(String(bucket.start_time ?? "").replace(/\+0000$/, "Z"));
    if (Number.isNaN(start.getTime())) continue;
    const local = toLocalParts(start, timeZone);
    for (const d of bucket.data ?? []) {
      const metric = map[d.value as string];
      if (!metric) continue;
      add(out, { date: local.date, hour: local.hour, metric, value: Math.round(Number(d.count ?? 0)) });
    }
  }
  return [...out.values()];
}

export function parseMetaPixels(
  accounts: { id: string; name: string; pixels: any }[],
): { id: string; name: string; extra: { adAccountId: string } }[] {
  const out: { id: string; name: string; extra: { adAccountId: string } }[] = [];
  for (const acc of accounts) {
    for (const p of acc.pixels?.data ?? []) {
      out.push({ id: String(p.id), name: `${p.name ?? p.id} (${acc.name})`, extra: { adAccountId: acc.id } });
    }
  }
  return out;
}

/**
 * TikTok Business API report/integrated/get with dimension stat_time_day.
 * TODO(verify): metric names for the advertiser's events can differ by
 * optimization setup; complete_payment is the standard purchase metric.
 */
export function parseTikTokReport(json: any): PlatformCount[] {
  const out = new Map<string, PlatformCount>();
  if (json?.code !== undefined && json.code !== 0) {
    throw new Error(`TikTok API error ${json.code}: ${json.message ?? ""}`);
  }
  for (const row of json?.data?.list ?? []) {
    const stamp = String(row.dimensions?.stat_time_day ?? "");
    const date = stamp.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    add(out, { date, hour: 0, metric: "purchase", value: Math.round(Number(row.metrics?.complete_payment ?? 0)) });
    add(out, { date, hour: 0, metric: "add_to_cart", value: Math.round(Number(row.metrics?.web_event_add_to_cart ?? 0)) });
    add(out, { date, hour: 0, metric: "begin_checkout", value: Math.round(Number(row.metrics?.initiate_checkout ?? 0)) });
  }
  return [...out.values()];
}
