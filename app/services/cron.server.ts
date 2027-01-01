import prisma from "../db.server";
import { DIAGNOSIS_HISTORY_DAYS, getPlan, METRIC_RETENTION_DAYS, UNINSTALL_DELETE_AFTER_DAYS } from "../lib/plans";
import { isCheckDue, isSyncDue } from "../lib/schedule";
import { addDays, toLocalParts } from "../lib/time";
import { unauthenticated } from "../shopify.server";
import { runChecksForShop } from "./checks.server";
import { runDiagnosisStepsForShop } from "./phase2.server";
import { syncConnection } from "./connectors/connections.server";
import { runBackfill } from "./install.server";
import { syncOrders } from "./orders.server";

export interface CronReport {
  shopsSeen: number;
  checked: number;
  errors: { shop: string; error: string }[];
  stoppedEarly: boolean;
  purged: { shops: number; buckets: number };
}

/**
 * Hourly job (Vercel Cron -> /api/cron). Processes stores in order of the
 * oldest check first and stops before the function time limit; stores not
 * reached run next hour. For many stores, move this to a queue (see SETUP.md).
 */
export async function runScheduled(now = new Date(), budgetMs = 240_000): Promise<CronReport> {
  const started = Date.now();
  const report: CronReport = { shopsSeen: 0, checked: 0, errors: [], stoppedEarly: false, purged: { shops: 0, buckets: 0 } };
  const shops = await prisma.shop.findMany({
    where: { uninstalledAt: null },
    orderBy: [{ lastCheckAt: { sort: "asc", nulls: "first" } }],
    include: { connections: true },
  });

  for (const shop of shops) {
    if (Date.now() - started > budgetMs) {
      report.stoppedEarly = true;
      break;
    }
    report.shopsSeen++;
    const plan = getPlan(shop.plan);
    const due = isCheckDue(plan, shop.lastCheckAt, now, shop.timezone);
    const needsBackfill = shop.backfillStatus === "pending" || shop.backfillStatus === "failed";
    if (!due && !needsBackfill) continue;
    try {
      const { admin } = await unauthenticated.admin(shop.domain);
      if (needsBackfill) await runBackfill(shop.id, admin);
      if (!due) continue;
      const today = toLocalParts(now, shop.timezone).date;
      await syncOrders(admin, shop, [addDays(today, -1), today]);
      for (const c of shop.connections) {
        if (c.status === "connected" && isSyncDue(c.lastSyncAt, now)) {
          await syncConnection(c.id, { now }).catch((err) =>
            report.errors.push({ shop: shop.domain, error: `${c.provider}: ${(err as Error).message}` }),
          );
        }
      }
      const summary = await runChecksForShop(shop.id, "cron", now);
      report.checked++;
      // Phase 2: change history, storefront test, diagnoses (report only).
      const notes = await runDiagnosisStepsForShop(shop.id, admin, summary, now).catch((err) => [
        `diagnosis: ${(err as Error).message}`,
      ]);
      for (const n of notes) report.errors.push({ shop: shop.domain, error: n.slice(0, 300) });
    } catch (err) {
      report.errors.push({ shop: shop.domain, error: String((err as Error).message ?? err).slice(0, 300) });
    }
  }

  report.purged = await purgeOldData(now);
  return report;
}

/** Retention: raw buckets, uninstalled stores, expired OAuth states. */
export async function purgeOldData(now = new Date()) {
  const cutoffDate = addDays(now.toISOString().slice(0, 10), -METRIC_RETENTION_DAYS);
  const buckets = await prisma.metricBucket.deleteMany({ where: { date: { lt: cutoffDate } } });
  const goneBefore = new Date(now.getTime() - UNINSTALL_DELETE_AFTER_DAYS * 86400_000);
  const oldShops = await prisma.shop.findMany({
    where: { uninstalledAt: { lt: goneBefore } },
    select: { id: true, domain: true },
  });
  for (const s of oldShops) await deleteShopData(s.domain);
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: now } } });
  // Phase 2 history: storefront test runs and change events older than the longest plan history.
  const historyCutoff = new Date(now.getTime() - DIAGNOSIS_HISTORY_DAYS * 86400_000);
  await prisma.syntheticRun.deleteMany({ where: { startedAt: { lt: historyCutoff } } });
  await prisma.changeEvent.deleteMany({ where: { occurredAt: { lt: historyCutoff } } });

  // Phase 4-5: stale one-time codes, and client sessions ended over 30 days ago.
  await prisma.accessCode.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 86400_000) } } });
  const sessionCutoff = new Date(now.getTime() - 30 * 86400_000);
  await prisma.clientSession.deleteMany({
    where: { OR: [{ revokedAt: { lt: sessionCutoff } }, { expiresAt: { lt: sessionCutoff } }] },
  });
  return { shops: oldShops.length, buckets: buckets.count };
}

/** Deletes everything stored for a store (uninstall retention, shop/redact). */
export async function deleteShopData(domain: string) {
  await prisma.session.deleteMany({ where: { shop: domain } });
  await prisma.shop.deleteMany({ where: { domain } }); // cascades to all shop tables
}
