import type React from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { DetailRows, ResponsiveGrid, formatDay, timeAgo } from "../components/ui";
import { CONNECTORS } from "../lib/engine/types";
import { getPlan } from "../lib/plans";
import { addDays, toLocalParts } from "../lib/time";
import { requireShop } from "../services/context.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const plan = getPlan(shop.plan);
  const connected = await prisma.connection.count({
    where: { shopId: shop.id, status: { in: ["connected", "pending"] }, provider: { in: CONNECTORS } },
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
    adConnected: connected,
    adMax: Number.isFinite(plan.maxAdAccounts) ? plan.maxAdAccounts : null,
    historyDays: plan.activityHistoryDays,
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

function StatCard({
  label,
  value,
  hint,
  children,
}: {
  label: string;
  value: string;
  hint: string;
  children?: React.ReactNode;
}) {
  return (
    <s-section accessibilityLabel={label}>
      <s-stack direction="block" gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading fontSize="large-100" accessibilityRole="none">
          {value}
        </s-heading>
        {children}
        <s-text color="subdued" fontSize="small">
          {hint}
        </s-text>
      </s-stack>
    </s-section>
  );
}

export default function StorePage() {
  const d = useLoaderData<typeof loader>();
  const initials = (d.name || d.handle).slice(0, 2).toUpperCase();
  return (
    <s-page heading="Store">
      <s-stack direction="block" gap="large">
        <s-section accessibilityLabel="Connected store">
          <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
            <s-avatar initials={initials} size="large" alt={d.name || d.domain} />
            <s-stack direction="block" gap="small-400">
              <s-heading>{d.name || d.domain}</s-heading>
              <s-text color="subdued">{`${d.domain} · Signed in with your Shopify admin account`}</s-text>
            </s-stack>
            <s-badge tone="success" icon="check-circle">
              Connected
            </s-badge>
          </s-grid>
        </s-section>

        <ResponsiveGrid wide="1fr 1fr 1fr 1fr" narrow="1fr 1fr" breakpoint={760}>
          <StatCard
            label="Plan"
            value={d.plan}
            hint={d.isFree ? "Start a 7-day trial to unlock hourly checks" : `${d.frequency} checks included`}
          >
            <s-link href="/app/plans">{d.isFree ? "Compare plans" : "Change plan"}</s-link>
          </StatCard>
          <StatCard
            label="Baseline"
            value={`${d.baselineDays} / 28 days`}
            hint={d.baselineReady ? "Funnel alerts are active" : `Funnel alerts start around ${formatDay(d.readyOn)}`}
          >
            <s-progress
              value={d.baselineDays}
              max={28}
              tone={d.baselineReady ? "success" : "info"}
              accessibilityLabel={`${d.baselineDays} of 28 baseline days collected`}
            />
          </StatCard>
          <StatCard
            label="Last check"
            value={timeAgo(d.lastCheckAt, d.nowIso)}
            hint="Hourly on Starter and above, daily on Free"
          />
          <StatCard label="Connected accounts" value={d.adAccounts} hint={`${d.plan} plan limit`}>
            {d.adMax ? (
              <s-progress
                value={Math.min(d.adConnected, d.adMax)}
                max={d.adMax}
                tone={d.adConnected >= d.adMax ? "warning" : "info"}
                accessibilityLabel={`${d.adConnected} of ${d.adMax} ad accounts connected`}
              />
            ) : null}
          </StatCard>
        </ResponsiveGrid>

        <ResponsiveGrid wide="3fr 2fr" breakpoint={760} gap="base" alignItems="start">
          <s-section heading="Store details">
            <DetailRows
              rows={[
                { label: "Store name", value: d.name || "—" },
                { label: "Currency", value: d.currency },
                { label: "Time zone", value: d.timezone },
                { label: "Installed", value: formatDay(d.installedAt) },
                { label: "Activity history kept", value: `${d.historyDays} days on ${d.plan}` },
              ]}
            />
          </s-section>

          <s-section heading="Your data">
            <s-stack direction="block" gap="base">
              <s-grid gridTemplateColumns="auto 1fr" gap="small-200" alignItems="start">
                <s-icon type="shield-check-mark" tone="success" size="small" />
                <s-text color="subdued">
                  Phase 1 is read-only. Anomaly Tracker never edits your store, ads or pixels.
                </s-text>
              </s-grid>
              <s-grid gridTemplateColumns="auto 1fr" gap="small-200" alignItems="start">
                <s-icon type="lock" color="subdued" size="small" />
                <s-text color="subdued">
                  History is kept 3 days on Free, 7 on Starter and 30 on Growth and Agency.
                </s-text>
              </s-grid>
              <s-divider />
              <s-stack direction="block" gap="small-200">
                <s-text type="strong">Remove the app</s-text>
                <s-text color="subdued">
                  Alerts stop at once, and your data is deleted once Shopify confirms the removal.
                </s-text>
                <s-box paddingBlockStart="small-200">
                  <s-button
                    href={`https://admin.shopify.com/store/${d.handle}/settings/apps`}
                    target="_top"
                    tone="critical"
                  >
                    Uninstall in Shopify
                  </s-button>
                </s-box>
              </s-stack>
            </s-stack>
          </s-section>
        </ResponsiveGrid>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
