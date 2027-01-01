import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { KeyValue, timeAgo } from "../components/ui";
import { AD_PLATFORMS } from "../lib/engine/types";
import { getPlan } from "../lib/plans";
import { addDays, toLocalParts } from "../lib/time";
import { requireShop } from "../services/context.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const plan = getPlan(shop.plan);
  const connected = await prisma.connection.count({
    where: { shopId: shop.id, status: { in: ["connected", "pending"] }, provider: { in: AD_PLATFORMS } },
  });
  const today = toLocalParts(new Date(), shop.timezone).date;
  const start = shop.pixelCoverageFrom ?? today;
  const days = Math.max(0, Math.min(28, Math.round((Date.parse(today) - Date.parse(start)) / 86400_000)));
  return {
    nowIso: new Date().toISOString(),
    domain: shop.domain,
    name: shop.name,
    plan: plan.name,
    isFree: plan.id === "FREE",
    frequency: plan.checkFrequency === "hourly" ? "Hourly" : "Daily",
    adAccounts: `${connected} / ${Number.isFinite(plan.maxAdAccounts) ? plan.maxAdAccounts : "Unlimited"}`,
    baselineDays: days,
    baselineReady: days >= 21,
    lastCheckAt: shop.lastCheckAt?.toISOString() ?? null,
    currency: shop.currency,
    timezone: shop.timezone,
    installedAt: shop.installedAt.toISOString().slice(0, 10),
    handle: shop.domain.replace(/\.myshopify\.com$/, ""),
    readyOn: addDays(start, 21),
  };
};

export default function StorePage() {
  const d = useLoaderData<typeof loader>();
  return (
    <s-page heading="Store">
      <s-stack direction="block" gap="base">
        <s-section>
          <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
            <s-stack direction="block" gap="small-100">
              <s-heading>{d.domain}</s-heading>
              <s-text color="subdued">Installed through Shopify. Signed in with your Shopify admin account.</s-text>
            </s-stack>
            <s-badge tone="success">Connected</s-badge>
          </s-stack>
        </s-section>

        <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="large">
            <KeyValue
              label="Plan"
              value={d.plan}
              hint={d.isFree ? "Start a 7-day trial to unlock more" : undefined}
            />
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="large">
            <KeyValue
              label="Baseline"
              value={`${d.baselineDays} / 28 days`}
              hint={d.baselineReady ? "Alerts are active" : `Funnel alerts start around ${d.readyOn}`}
            />
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="large">
            <KeyValue
              label="Last check"
              value={timeAgo(d.lastCheckAt, d.nowIso)}
              hint="Hourly on Starter and above, daily on Free"
            />
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="large">
            <KeyValue label="Ad accounts" value={d.adAccounts} hint={`${d.plan} plan limit`} />
          </s-box>
        </s-grid>

        <s-section heading="Store details">
          <s-grid gridTemplateColumns="repeat(2, 1fr)" gap="base">
            <KeyValue label="Currency" value={d.currency} />
            <KeyValue label="Time zone" value={d.timezone} />
            <KeyValue label="Installed" value={d.installedAt} />
            <KeyValue label="Activity history kept" value="3 days on Free, 7 on Starter, 30 on Growth and Agency" />
          </s-grid>
        </s-section>

        <s-section heading="Remove the app">
          <s-paragraph>
            Uninstall Anomaly Tracker from your Shopify admin. Alerts stop at once, and your data is deleted once
            Shopify confirms the removal.
          </s-paragraph>
          <s-button href={`https://admin.shopify.com/store/${d.handle}/settings/apps`} target="_top" tone="critical">
            Uninstall in Shopify
          </s-button>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
