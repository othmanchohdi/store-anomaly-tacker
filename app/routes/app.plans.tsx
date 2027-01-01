import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { BILLING_PLAN_NAMES, PLANS, getPlan, type PlanId } from "../lib/plans";
import { BILLING_IS_TEST } from "../shopify.server";
import { requireShop } from "../services/context.server";
import { syncPlan } from "../services/billing.server";
import { adminAppUrl } from "../lib/alert-message";

const FEATURES: Record<PlanId, string[]> = {
  FREE: ["1 Shopify store", "1 ad account", "Daily check", "Email alerts", "3 days of activity history", "No AI diagnoses or fix steps"],
  STARTER: ["1 Shopify store", "2 ad accounts", "Hourly check", "Email alerts", "7 days of activity history", "Anomaly alerts for sales and tracking"],
  GROWTH: ["1 Shopify store", "6 ad accounts", "Hourly check", "Email and Slack alerts", "AI diagnoses with likely cause (Phase 2)", "30 days of activity history"],
  AGENCY: ["1 Shopify store", "Unlimited ad accounts", "Hourly check", "Email and Slack alerts", "Team seats with roles (later phase)", "Priority support"],
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop, billing } = await requireShop(request);
  const plan = await syncPlan(shop, billing);
  const fresh = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
  return {
    current: plan,
    trialAvailable: !fresh.trialUsedAt,
    plans: (Object.keys(PLANS) as PlanId[]).map((id) => ({ ...PLANS[id], maxAdAccounts: 0, features: FEATURES[id] })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, billing } = await requireShop(request);
  const form = await request.formData();
  const target = String(form.get("plan")) as PlanId;
  if (!(target in PLANS)) return { error: "Unknown plan." };

  if (target === "FREE") {
    if (shop.subscriptionId) {
      await billing.cancel({ subscriptionId: shop.subscriptionId, isTest: BILLING_IS_TEST, prorate: true });
    }
    await prisma.shop.update({ where: { id: shop.id }, data: { plan: "FREE", subscriptionId: null } });
    return { ok: "You are on the Free plan." };
  }
  const p = getPlan(target);
  // Redirects the merchant to Shopify's approval page; Shopify handles the trial and charges.
  return billing.request({
    plan: BILLING_PLAN_NAMES[target as Exclude<PlanId, "FREE">],
    isTest: BILLING_IS_TEST,
    trialDays: shop.trialUsedAt ? 0 : p.trialDays,
    returnUrl: adminAppUrl(shop.domain, "/app/plans"),
  });
};

export default function Plans() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok?: string; error?: string }>();
  return (
    <s-page heading="Plans">
      <s-stack direction="block" gap="base">
        <s-banner tone="info">Proposed prices, not final. Prices in USD, shown before tax. Every plan covers one Shopify store.</s-banner>
        {fetcher.data?.ok ? <s-banner tone="success">{fetcher.data.ok}</s-banner> : null}
        {fetcher.data?.error ? <s-banner tone="critical">{fetcher.data.error}</s-banner> : null}
        <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
          {d.plans.map((p) => {
            const current = p.id === d.current;
            return (
              <s-box key={p.id} padding="base" borderWidth="base" borderRadius="large">
                <s-stack direction="block" gap="small-200">
                  <s-stack direction="inline" gap="small-200" alignItems="center">
                    <s-heading>{p.name}</s-heading>
                    {p.id === "GROWTH" ? <s-badge tone="info">Most chosen</s-badge> : null}
                    {current ? <s-badge tone="success">Current</s-badge> : null}
                  </s-stack>
                  <s-text type="strong">{p.priceUsd === 0 ? "$0" : `$${p.priceUsd} / month`}</s-text>
                  <s-unordered-list>
                    {p.features.map((f) => (
                      <s-list-item key={f}>{f}</s-list-item>
                    ))}
                  </s-unordered-list>
                  {current ? null : (
                    <s-button
                      variant={p.id === "GROWTH" ? "primary" : "secondary"}
                      onClick={() => fetcher.submit({ plan: p.id }, { method: "post" })}
                    >
                      {p.id === "FREE" ? "Switch to Free" : d.trialAvailable ? "Start 7-day free trial" : `Choose ${p.name}`}
                    </s-button>
                  )}
                </s-stack>
              </s-box>
            );
          })}
        </s-grid>
        <s-section heading="Trial and limits">
          <s-paragraph>
            Each paid plan starts with a 7-day trial, once per store. Trials include the limits of the plan you choose.
            After the trial, Shopify bills the plan monthly through your Shopify invoice unless you switch to Free.
          </s-paragraph>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
