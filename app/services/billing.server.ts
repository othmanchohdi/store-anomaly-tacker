import type { Shop } from "@prisma/client";
import prisma from "../db.server";
import { BILLING_PLAN_NAMES, planFromBillingName, type PlanId } from "../lib/plans";
import { BILLING_IS_TEST } from "../shopify.server";

type Billing = {
  check: (opts: { plans?: (typeof BILLING_PLAN_NAMES)[keyof typeof BILLING_PLAN_NAMES][]; isTest?: boolean }) => Promise<{
    hasActivePayment: boolean;
    appSubscriptions: { id: string; name: string; status?: string }[];
  }>;
};

/** Reads the active Shopify subscription and stores the plan on the shop. */
export async function syncPlan(shop: Shop, billing: Billing): Promise<PlanId> {
  const res = await billing.check({ plans: Object.values(BILLING_PLAN_NAMES), isTest: BILLING_IS_TEST });
  const sub = res.appSubscriptions.find((s) => !s.status || s.status === "ACTIVE") ?? null;
  const plan = sub ? planFromBillingName(sub.name) : "FREE";
  if (plan !== shop.plan || (sub?.id ?? null) !== shop.subscriptionId) {
    await prisma.shop.update({
      where: { id: shop.id },
      data: {
        plan,
        subscriptionId: sub?.id ?? null,
        // One trial per store domain: remember that a paid plan was started.
        ...(sub && !shop.trialUsedAt ? { trialUsedAt: new Date() } : {}),
      },
    });
  }
  return plan;
}
