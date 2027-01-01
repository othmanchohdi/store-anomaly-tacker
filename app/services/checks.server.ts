import type { Anomaly, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { reconcile } from "../lib/engine/reconcile";
import { evaluateAll } from "../lib/engine/rules";
import { createSeriesReader } from "../lib/engine/series";
import { resolveThresholds } from "../lib/engine/thresholds";
import { sameWeekdayBaselineDates } from "../lib/engine/baseline";
import type { Evaluation, Source } from "../lib/engine/types";
import { getPlan } from "../lib/plans";
import { addDays, toLocalParts } from "../lib/time";
import { loadBuckets } from "./buckets.server";
import { deliverAlerts } from "./alerts.server";
import { shopifyqlEnabled } from "./shopifyql.server";
import { seoDateFor } from "../lib/connectors/seo-date";

/** Platform rules look at yesterday; wait until this local hour so data is complete. */
export const PLATFORM_CHECK_LOCAL_HOUR = 6;

export interface CheckSummary {
  ranAt: string;
  mode: "hourly" | "daily";
  evaluations: Evaluation[];
  created: number;
  notified: number;
  resolved: number;
}

/** First complete local date per source (null = not covered). */
export function coverageFor(shop: {
  pixelCoverageFrom: string | null;
  ordersCoverageFrom: string | null;
  analyticsCoverageFrom: string | null;
  connections: { provider: string; status: string; coverageFrom: string | null }[];
}): Partial<Record<Source, string | null>> {
  const coverage: Partial<Record<Source, string | null>> = {
    shopify_pixel: shop.pixelCoverageFrom,
    shopify_orders: shop.ordersCoverageFrom,
    shopify_analytics: shop.analyticsCoverageFrom,
  };
  for (const c of shop.connections) {
    if (c.status === "connected") coverage[c.provider as Source] = c.coverageFrom;
  }
  return coverage;
}

export async function runChecksForShop(
  shopId: string,
  trigger: "cron" | "manual" | "install",
  now = new Date(),
): Promise<CheckSummary> {
  const shop = await prisma.shop.findUniqueOrThrow({
    where: { id: shopId },
    include: { connections: true },
  });
  const run = await prisma.checkRun.create({ data: { shopId, trigger } });
  try {
    const plan = getPlan(shop.plan);
    const t = resolveThresholds(shop.thresholds);
    const local = toLocalParts(now, shop.timezone);
    const today = local.date;
    const yesterday = addDays(today, -1);
    const seoDate = seoDateFor(shop.connections, today);
    const dates = [today, yesterday, ...sameWeekdayBaselineDates(today), ...sameWeekdayBaselineDates(yesterday)];
    if (seoDate) dates.push(seoDate, ...sameWeekdayBaselineDates(seoDate));

    const coverage = coverageFor(shop);
    const reader = createSeriesReader(await loadBuckets(shopId, dates), coverage);
    const funnelSource: Source =
      shopifyqlEnabled() && shop.analyticsCoverageFrom ? "shopify_analytics" : "shopify_pixel";

    const mode = plan.checkFrequency === "hourly" ? "hourly" : "daily";
    const evaluations = evaluateAll({
      reader,
      today,
      currentHour: local.hour,
      thresholds: t,
      funnelSource,
      includePlatformRules: local.hour >= PLATFORM_CHECK_LOCAL_HOUR || mode === "daily",
      mode,
      seoDate,
    });

    const open = await prisma.anomaly.findMany({ where: { shopId, status: "open" } });
    const since = new Date(now.getTime() - t.cooldownHours * 3600_000);
    const recent = await prisma.alertDelivery.groupBy({
      by: ["metricKey"],
      where: { shopId, status: "sent", sentAt: { gte: since } },
      _max: { sentAt: true },
    });
    const lastNotifiedAt = Object.fromEntries(recent.map((r) => [r.metricKey, r._max.sentAt ?? undefined]));

    const actions = reconcile({ evaluations, open, lastNotifiedAt, now, thresholds: t });

    const toNotify: Anomaly[] = [];
    for (const { evaluation: ev, notify } of actions.create) {
      const a = await prisma.anomaly.create({
        data: {
          shopId,
          metricKey: ev.metricKey,
          severity: ev.severity ?? "warning",
          category: ev.category ?? "unknown",
          title: ev.title ?? ev.metricKey,
          likelyCause: ev.likelyCause ?? "",
          nextCheck: ev.nextCheck ?? "",
          observed: ev.observed,
          baseline: ev.baseline,
          change: ev.change,
          date: ev.date,
          details: (ev.details ?? {}) as Prisma.InputJsonValue,
          detectedAt: now,
          lastSeenAt: now,
        },
      });
      if (notify) toNotify.push(a);
    }
    for (const { id, evaluation: ev } of actions.update) {
      await prisma.anomaly.update({
        where: { id },
        data: {
          title: ev.title,
          likelyCause: ev.likelyCause,
          nextCheck: ev.nextCheck,
          severity: ev.severity,
          category: ev.category,
          observed: ev.observed,
          baseline: ev.baseline,
          change: ev.change,
          date: ev.date,
          details: (ev.details ?? {}) as Prisma.InputJsonValue,
          lastSeenAt: now,
          okStreak: 0,
          lastOkDate: null,
        },
      });
    }
    for (const p of actions.okProgress) {
      await prisma.anomaly.update({ where: { id: p.id }, data: { okStreak: p.okStreak, lastOkDate: p.lastOkDate } });
    }
    for (const r of actions.resolve) {
      await prisma.anomaly.update({
        where: { id: r.id },
        data: { status: "resolved", resolvedAt: now, lastOkDate: r.date },
      });
    }

    await deliverAlerts(shop, toNotify);

    const summary: CheckSummary = {
      ranAt: now.toISOString(),
      mode,
      evaluations,
      created: actions.create.length,
      notified: toNotify.length,
      resolved: actions.resolve.length,
    };
    const json = JSON.parse(JSON.stringify(summary)) as Prisma.InputJsonValue;
    await prisma.$transaction([
      prisma.shop.update({ where: { id: shopId }, data: { lastCheckAt: now, lastCheckSummary: json } }),
      prisma.checkRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), summary: json } }),
    ]);
    return summary;
  } catch (err) {
    await prisma.checkRun.update({
      where: { id: run.id },
      data: { finishedAt: new Date(), error: String((err as Error).message ?? err).slice(0, 1000) },
    });
    throw err;
  }
}
