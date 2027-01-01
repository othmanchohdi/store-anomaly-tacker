import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { BILLING_PLAN_NAMES, PLANS, getPlan, type PlanId } from "../lib/plans";
import { BILLING_IS_TEST } from "../shopify.server";
import { requireShop } from "../services/context.server";
import { syncPlan } from "../services/billing.server";
import { adminAppUrl } from "../lib/alert-message";
import { FeatureLine, ResponsiveGrid } from "../components/ui";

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

const TAGLINES: Record<PlanId, string> = {
  FREE: "A daily check for one store",
  STARTER: "Hourly checks for growing stores",
  GROWTH: "Slack alerts and AI diagnoses",
  AGENCY: "Unlimited ad accounts and priority support",
};

const isNegative = (f: string) => f.startsWith("No ");

export default function Plans() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok?: string; error?: string }>();
  const choosing = fetcher.state !== "idle" ? String(fetcher.formData?.get("plan") ?? "") : "";
  return (
    <s-page heading="Plans">
      <s-stack direction="block" gap="large">
        <s-text color="subdued">Every plan covers one Shopify store and is billed through your Shopify invoice.</s-text>
        {fetcher.data?.ok ? (
          <s-banner tone="success" dismissible>
            {fetcher.data.ok}
          </s-banner>
        ) : null}
        {fetcher.data?.error ? <s-banner tone="critical">{fetcher.data.error}</s-banner> : null}

        <ResponsiveGrid wide="1fr 1fr 1fr 1fr" narrow="1fr" breakpoint={860} alignItems="stretch">
          {d.plans.map((p) => {
            const current = p.id === d.current;
            const featured = p.id === "GROWTH";
            const price = "$" + String(p.priceUsd);
            return (
              <s-box
                key={p.id}
                background="base"
                padding="base"
                borderRadius="large"
                borderWidth={featured ? "large" : "base"}
                borderColor={featured ? "strong" : "base"}
              >
                <s-stack direction="block" gap="base">
                  <s-stack direction="block" gap="small-200">
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-heading>{p.name}</s-heading>
                      {current ? (
                        <s-badge tone="success">Current plan</s-badge>
                      ) : featured ? (
                        <s-badge tone="info">Most chosen</s-badge>
                      ) : null}
                    </s-stack>
                    <s-text color="subdued">{TAGLINES[p.id]}</s-text>
                  </s-stack>
                  <s-stack direction="inline" gap="small-300" alignItems="baseline">
                    <s-heading fontSize="large-300" accessibilityRole="none">
                      {price}
                    </s-heading>
                    <s-text color="subdued">{p.priceUsd === 0 ? "forever" : "/ month"}</s-text>
                  </s-stack>
                  {current ? (
                    <s-button disabled inlineSize="fill">
                      Your current plan
                    </s-button>
                  ) : (
                    <s-button
                      inlineSize="fill"
                      variant={featured ? "primary" : "secondary"}
                      onClick={() => fetcher.submit({ plan: p.id }, { method: "post" })}
                      {...(choosing === p.id ? { loading: true } : {})}
                    >
                      {p.id === "FREE" ? "Switch to Free" : d.trialAvailable ? "Start 7-day free trial" : `Choose ${p.name}`}
                    </s-button>
                  )}
                  <s-divider />
                  <s-stack direction="block" gap="small-200">
                    {p.features.map((f) => (
                      <FeatureLine key={f} included={!isNegative(f)}>
                        {f}
                      </FeatureLine>
                    ))}
                  </s-stack>
                </s-stack>
              </s-box>
            );
          })}
        </ResponsiveGrid>

        <s-section heading="Trial and billing">
          <ResponsiveGrid wide="1fr 1fr 1fr" breakpoint={720} gap="large">
            <s-stack direction="block" gap="small-200">
              <s-icon type="calendar" color="subdued" />
              <s-text type="strong">7-day free trial</s-text>
              <s-text color="subdued">
                Each paid plan starts with a trial, once per store. Trials include the limits of the plan you choose.
              </s-text>
            </s-stack>
            <s-stack direction="block" gap="small-200">
              <s-icon type="receipt" color="subdued" />
              <s-text type="strong">Billed by Shopify</s-text>
              <s-text color="subdued">
                After the trial, Shopify bills the plan monthly on your Shopify invoice unless you switch to Free.
              </s-text>
            </s-stack>
            <s-stack direction="block" gap="small-200">
              <s-icon type="info" color="subdued" />
              <s-text type="strong">Prices are proposed</s-text>
              <s-text color="subdued">Prices in USD, shown before tax, and not final yet.</s-text>
            </s-stack>
          </ResponsiveGrid>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
