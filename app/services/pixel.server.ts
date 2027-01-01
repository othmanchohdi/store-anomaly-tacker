import prisma from "../db.server";
import { safeEqual } from "../lib/crypto.server";
import type { PixelPayload } from "../lib/pixel-payload";
import { addDays, toLocalParts } from "../lib/time";
import { incrementBuckets } from "./buckets.server";

interface CachedShop {
  id: string;
  ingestKey: string;
  timezone: string;
  active: boolean;
  hasFirstEvent: boolean;
  at: number;
}

// Per-instance cache so most pixel hits need no shop lookup. Serverless
// instances each keep their own copy; a 5-minute TTL keeps keys fresh.
const cache = new Map<string, CachedShop>();
const TTL = 5 * 60_000;

// Best-effort rate limit per shop per instance.
const windowCounts = new Map<string, { minute: number; count: number }>();
export const MAX_EVENTS_PER_MINUTE = Number(process.env.PIXEL_MAX_EVENTS_PER_MINUTE || 6000);

async function lookup(domain: string): Promise<CachedShop | null> {
  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < TTL) return hit;
  const shop = await prisma.shop.findUnique({
    where: { domain },
    select: { id: true, ingestKey: true, timezone: true, uninstalledAt: true, pixelFirstEventAt: true },
  });
  if (!shop) return null;
  const entry: CachedShop = {
    id: shop.id,
    ingestKey: shop.ingestKey,
    timezone: shop.timezone,
    active: !shop.uninstalledAt,
    hasFirstEvent: !!shop.pixelFirstEventAt,
    at: Date.now(),
  };
  cache.set(domain, entry);
  return entry;
}

export type IngestResult = "ok" | "unknown_shop" | "bad_key" | "inactive" | "rate_limited" | "empty";

export async function ingestPixelEvents(payload: PixelPayload, now = new Date()): Promise<IngestResult> {
  if (payload.events.length === 0) return "empty";
  const shop = await lookup(payload.shop);
  if (!shop) return "unknown_shop";
  if (!safeEqual(shop.ingestKey, payload.key)) return "bad_key";
  if (!shop.active) return "inactive";

  const minute = Math.floor(now.getTime() / 60_000);
  const w = windowCounts.get(shop.id);
  if (w && w.minute === minute) {
    if (w.count + payload.events.length > MAX_EVENTS_PER_MINUTE) return "rate_limited";
    w.count += payload.events.length;
  } else {
    windowCounts.set(shop.id, { minute, count: payload.events.length });
  }

  const deltas = payload.events.map((e) => {
    const local = toLocalParts(e.at, shop.timezone);
    return { source: "shopify_pixel", metric: e.metric, date: local.date, hour: local.hour, value: 1 };
  });
  await incrementBuckets(shop.id, deltas);

  if (!shop.hasFirstEvent) {
    // Coverage starts on the first FULL local day after the first event.
    const today = toLocalParts(now, shop.timezone).date;
    await prisma.shop.updateMany({
      where: { id: shop.id, pixelFirstEventAt: null },
      data: { pixelFirstEventAt: now, pixelCoverageFrom: addDays(today, 1) },
    });
    shop.hasFirstEvent = true;
  }
  return "ok";
}
