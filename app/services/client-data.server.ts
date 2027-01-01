import type { Prisma, Shop } from "@prisma/client";
import prisma from "../db.server";
import { formatRate } from "../components/ui";
import {
  CLIENT_API_VERSION,
  buildDailySeries,
  dateRange,
  decodeCursor,
  encodeCursor,
  healthHeadline,
  metricTiles,
  toAnomalyDTO,
  type StatusFilter,
} from "../lib/client-views";
import { evaluationsOf, skipNote } from "../lib/summary";
import { getPlan } from "../lib/plans";
import { toLocalParts } from "../lib/time";
import { shopifyqlEnabled } from "./shopifyql.server";

/**
 * Phase 4-5 read layer, shared by the online dashboard (server loaders) and the
 * phone app (/api/v1). Read-only: nothing here changes the store or the app.
 */

export async function getOverview(shop: Shop, now = new Date()) {
  const [openRows, openCritical, openTotal, connections] = await Promise.all([
    prisma.anomaly.findMany({
      where: { shopId: shop.id, status: "open" },
      orderBy: { detectedAt: "desc" },
      take: 5,
    }),
    prisma.anomaly.count({ where: { shopId: shop.id, status: "open", severity: "critical" } }),
    prisma.anomaly.count({ where: { shopId: shop.id, status: "open" } }),
    prisma.connection.findMany({ where: { shopId: shop.id }, select: { provider: true, status: true, lastSyncAt: true } }),
  ]);
  const evaluations = evaluationsOf(shop.lastCheckSummary);
  return {
    apiVersion: CLIENT_API_VERSION,
    generatedAt: now.toISOString(),
    shop: {
      domain: shop.domain,
      name: shop.name || shop.domain,
      plan: getPlan(shop.plan).name,
      timezone: shop.timezone,
      currency: shop.currency,
      today: toLocalParts(now, shop.timezone).date,
      lastCheckAt: shop.lastCheckAt?.toISOString() ?? null,
      pixelConnected: !!shop.webPixelId,
      baselineFrom: shop.pixelCoverageFrom,
    },
    headline: healthHeadline(openCritical, openTotal - openCritical, shop.lastCheckAt),
    counts: { open: openTotal, openCritical },
    tiles: metricTiles(evaluations, skipNote, (v) => formatRate(v)),
    open: openRows.map(toAnomalyDTO),
    connections: connections.map((c) => ({
      provider: c.provider,
      status: c.status,
      lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
    })),
  };
}

export type Overview = Awaited<ReturnType<typeof getOverview>>;

export async function listAnomalies(
  shop: Shop,
  opts: { status: StatusFilter; limit: number; cursor?: string | null },
) {
  const where: Prisma.AnomalyWhereInput = { shopId: shop.id };
  if (opts.status !== "all") where.status = opts.status;
  const c = decodeCursor(opts.cursor);
  if (c) {
    where.OR = [{ detectedAt: { lt: c.detectedAt } }, { detectedAt: c.detectedAt, id: { lt: c.id } }];
  }
  const rows = await prisma.anomaly.findMany({
    where,
    orderBy: [{ detectedAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
  });
  const page = rows.slice(0, opts.limit);
  const last = page[page.length - 1];
  return {
    apiVersion: CLIENT_API_VERSION,
    items: page.map(toAnomalyDTO),
    nextCursor: rows.length > opts.limit && last ? encodeCursor(last.detectedAt, last.id) : null,
  };
}

export async function getAnomaly(shop: Shop, id: string) {
  const a = await prisma.anomaly.findFirst({ where: { id, shopId: shop.id } });
  if (!a) return null;
  const deliveries = await prisma.alertDelivery.findMany({
    where: { shopId: shop.id, anomalyId: a.id },
    orderBy: { sentAt: "asc" },
    select: { channel: true, status: true, sentAt: true },
  });
  return {
    apiVersion: CLIENT_API_VERSION,
    anomaly: toAnomalyDTO(a),
    alerts: deliveries.map((d) => ({ channel: d.channel, status: d.status, sentAt: d.sentAt.toISOString() })),
  };
}

/** Daily funnel numbers for the last `days` local days (today included, so far). */
export async function getDailyMetrics(shop: Shop, days: number, now = new Date()) {
  const today = toLocalParts(now, shop.timezone).date;
  const dates = dateRange(today, days);
  // Same choice as the check engine (checks.server.ts).
  const funnelSource = shopifyqlEnabled() && shop.analyticsCoverageFrom ? "shopify_analytics" : "shopify_pixel";
  const grouped = await prisma.metricBucket.groupBy({
    by: ["source", "metric", "date"],
    where: {
      shopId: shop.id,
      date: { gte: dates[0], lte: today },
      source: { in: [funnelSource, "shopify_orders"] },
    },
    _sum: { value: true },
  });
  const rows = grouped.map((g) => ({ source: g.source, metric: g.metric, date: g.date, value: g._sum.value ?? 0 }));
  return {
    apiVersion: CLIENT_API_VERSION,
    today,
    timezone: shop.timezone,
    funnelSource,
    days: buildDailySeries(rows, dates, funnelSource),
  };
}

export type DailyMetrics = Awaited<ReturnType<typeof getDailyMetrics>>;
