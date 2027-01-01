/**
 * Payload the app pixel (extensions/anomaly-pixel) sends to /api/pixel.
 * Parsing is strict: unknown event types are dropped, sizes are capped.
 * No customer data is accepted or stored: only event type and time.
 */
import type { BucketMetric } from "./engine/types";

export const PIXEL_EVENT_METRIC: Record<string, BucketMetric> = {
  session: "sessions", // first page view of a browser session (per local day)
  cart: "sessions_with_cart_additions", // first add to cart in that session
  checkout: "sessions_reached_checkout", // first checkout start in that session
  purchase: "checkout_completed", // checkout_completed event
  consent_m: "sessions_marketing_allowed", // Phase 2: session where marketing cookies are allowed
};

export interface PixelPayload {
  shop: string;
  key: string;
  events: { metric: BucketMetric; at: Date }[];
}

export const MAX_EVENTS_PER_REQUEST = 50;
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const MAX_SKEW_MS = 2 * 24 * 3600_000;

export function parsePixelPayload(raw: string, now = new Date()): PixelPayload | null {
  if (!raw || raw.length > 20_000) return null;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const shop = typeof b.shop === "string" ? b.shop.toLowerCase() : "";
  const key = typeof b.key === "string" ? b.key : "";
  if (!SHOP_RE.test(shop) || key.length < 16 || key.length > 128) return null;
  if (!Array.isArray(b.events)) return null;

  const events: PixelPayload["events"] = [];
  for (const e of b.events.slice(0, MAX_EVENTS_PER_REQUEST)) {
    if (!e || typeof e !== "object") continue;
    const ev = e as Record<string, unknown>;
    const metric = typeof ev.type === "string" ? PIXEL_EVENT_METRIC[ev.type] : undefined;
    if (!metric) continue;
    let at = typeof ev.ts === "string" ? new Date(ev.ts) : now;
    if (Number.isNaN(at.getTime()) || Math.abs(at.getTime() - now.getTime()) > MAX_SKEW_MS) at = now;
    events.push({ metric, at });
  }
  return { shop, key, events };
}
