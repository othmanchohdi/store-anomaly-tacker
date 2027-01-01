import { Prisma } from "@prisma/client";
import prisma from "../db.server";
import type { BucketRow } from "../lib/engine/series";

export interface BucketDelta {
  source: string;
  metric: string;
  date: string;
  hour: number;
  value: number;
}

/** Add to hourly counters (pixel events). One SQL statement per call. */
export async function incrementBuckets(shopId: string, deltas: BucketDelta[]) {
  const merged = new Map<string, BucketDelta>();
  for (const d of deltas) {
    const k = `${d.source}|${d.metric}|${d.date}|${d.hour}`;
    const cur = merged.get(k);
    if (cur) cur.value += d.value;
    else merged.set(k, { ...d });
  }
  if (merged.size === 0) return;
  const values = [...merged.values()].map(
    (d) => Prisma.sql`(${shopId}, ${d.source}, ${d.metric}, ${d.date}, ${d.hour}, ${d.value})`,
  );
  await prisma.$executeRaw`
    INSERT INTO "MetricBucket" ("shopId", "source", "metric", "date", "hour", "value")
    VALUES ${Prisma.join(values)}
    ON CONFLICT ("shopId", "source", "metric", "date", "hour")
    DO UPDATE SET "value" = "MetricBucket"."value" + EXCLUDED."value"`;
}

/**
 * Replace a source's buckets for whole dates (orders sync, ad-platform sync).
 * Idempotent: re-running a sync for the same dates gives the same result.
 */
export async function replaceBuckets(
  shopId: string,
  source: string,
  dates: string[],
  rows: BucketDelta[],
  metrics?: string[],
) {
  if (dates.length === 0) return;
  await prisma.$transaction([
    prisma.metricBucket.deleteMany({
      where: { shopId, source, date: { in: dates }, ...(metrics ? { metric: { in: metrics } } : {}) },
    }),
    prisma.metricBucket.createMany({
      data: rows
        .filter((r) => r.value !== 0 && dates.includes(r.date))
        .map((r) => ({ shopId, source, metric: r.metric, date: r.date, hour: r.hour, value: r.value })),
      skipDuplicates: true,
    }),
  ]);
}

export async function loadBuckets(shopId: string, dates: string[]): Promise<BucketRow[]> {
  const rows = await prisma.metricBucket.findMany({
    where: { shopId, date: { in: [...new Set(dates)] } },
    select: { source: true, metric: true, date: true, hour: true, value: true },
  });
  return rows;
}
