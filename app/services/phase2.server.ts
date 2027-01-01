import prisma from "../db.server";
import type { AdminGraphql } from "../shopify.server";
import { pollAppEvents, pollLiveTheme } from "./changes.server";
import type { CheckSummary } from "./checks.server";
import { diagnoseOpenAnomalies } from "./diagnoses.server";
import { checkRecoveries, proposeFixesForShop } from "./fixes.server";
import { isSyntheticDue, runSyntheticTest } from "./synthetic.server";

/** Theme polling is skipped until the store has granted read_themes. */
function missingScope(err: unknown) {
  return /access denied|read_themes|ACCESS_DENIED|not approved/i.test(String((err as Error)?.message ?? err));
}

/**
 * Steps after a store's checks: change history, storefront test, a
 * diagnosis for each open anomaly (Phase 2), then fix suggestions and
 * recovery tracking (Phase 3). Nothing here changes the store.
 */
export async function runDiagnosisStepsForShop(
  shopId: string,
  admin: AdminGraphql,
  checks: Pick<CheckSummary, "created">,
  now = new Date(),
) {
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
  const notes: string[] = [];

  await pollLiveTheme(admin, shop, now).catch((err) => {
    if (!missingScope(err)) notes.push(`theme poll: ${(err as Error).message}`);
  });
  await pollAppEvents(admin, shopId, new Date(now.getTime() - 26 * 3600_000)).catch((err) =>
    notes.push(`events: ${(err as Error).message}`),
  );

  const openCount = await prisma.anomaly.count({ where: { shopId, status: "open" } });
  // A new alert gets a fresh storefront test, so the diagnosis sees the store as it is now.
  const wantTest = shop.syntheticEnabled && ((checks.created > 0 && openCount > 0) || isSyntheticDue(shop, now));
  if (wantTest) {
    await runSyntheticTest(shopId, checks.created > 0 ? "anomaly" : "schedule").catch((err) =>
      notes.push(`storefront test: ${(err as Error).message}`),
    );
  }
  if (openCount > 0) await diagnoseOpenAnomalies(shopId, { withAi: true, maxAiCalls: 3, now });

  // Phase 3: suggestions only (reads the store). Applying always waits for the merchant's approval.
  if (openCount > 0) {
    await proposeFixesForShop(shopId, admin).catch((err) => notes.push(`fix suggestions: ${(err as Error).message}`));
  }
  await checkRecoveries(shopId, now).catch((err) => notes.push(`fix recovery: ${(err as Error).message}`));
  return notes;
}
