import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { AnomalyCard, MetricCard, formatCount, timeAgo } from "../components/ui";
import { SOURCE_LABELS } from "../lib/engine/copy";
import { cardFromEvaluation, evaluationsOf } from "../lib/summary";
import { addDays, toLocalParts } from "../lib/time";
import { getPlan } from "../lib/plans";
import { requireShop } from "../services/context.server";
import { runChecksForShop } from "../services/checks.server";
import { ensureWebPixel, runBackfill } from "../services/install.server";
import { syncOrders } from "../services/orders.server";

const TRACKED_METRICS = [
  { metric: "Sessions per day", source: "Shopify web pixel", phase: 1, needs: "pixel" },
  { metric: "Add-to-cart rate", source: "Shopify web pixel", phase: 1, needs: "pixel" },
  { metric: "Reached-checkout rate", source: "Shopify web pixel", phase: 1, needs: "pixel" },
  { metric: "Conversion rate", source: "Shopify", phase: 1, needs: "pixel" },
  { metric: "Shopify orders", source: "Admin API", phase: 1, needs: "orders" },
  { metric: "Orders vs. ad-platform purchases", source: "Shopify, Google Ads, Meta, TikTok", phase: 1, needs: "ads" },
  { metric: "GA4 purchases vs. Shopify orders", source: "GA4 Data API", phase: 1, needs: "ga4" },
  { metric: "Pixel and event health", source: "GA4, Meta, TikTok, Google Ads", phase: 1, needs: "pixel" },
  { metric: "Product page step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Add-to-cart step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Cart step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Checkout start step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Consent and privacy signal rate", source: "Storefront scan", phase: 2 },
  { metric: "Theme and app change events", source: "Shopify change history", phase: 2 },
  { metric: "Root-cause class and confidence", source: "Diagnosis engine", phase: 2 },
  { metric: "Fixes applied", source: "Fix log", phase: 3 },
  { metric: "Rollbacks executed", source: "Fix log", phase: 3 },
  { metric: "Metric recovery after fix", source: "Fix log and daily metrics", phase: 3 },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const now = new Date();
  const today = toLocalParts(now, shop.timezone).date;
  const yesterday = addDays(today, -1);

  const [open, connections, yBuckets] = await Promise.all([
    prisma.anomaly.findMany({ where: { shopId: shop.id, status: "open" }, orderBy: { detectedAt: "desc" }, take: 5 }),
    prisma.connection.findMany({ where: { shopId: shop.id } }),
    prisma.metricBucket.groupBy({
      by: ["source", "metric"],
      where: { shopId: shop.id, date: yesterday },
      _sum: { value: true },
    }),
  ]);
  const sum = (source: string, metric: string) =>
    yBuckets.find((b) => b.source === source && b.metric === metric)?._sum.value ?? null;

  const connected = new Set(connections.filter((c) => c.status === "connected").map((c) => c.provider));
  const compareSources = ["ga4", "meta", "google_ads", "tiktok"].filter((p) => connected.has(p));
  const evaluations = evaluationsOf(shop.lastCheckSummary);
  const byKey = (k: string) => evaluations.find((e) => e.metricKey === k);

  const pixelLive = !!shop.webPixelId;
  const status = (needs?: string) => {
    if (!needs) return "Planned";
    if (needs === "pixel") return pixelLive ? "Live" : "Pixel not connected";
    if (needs === "orders") return shop.ordersCoverageFrom ? "Live" : "Syncing";
    if (needs === "ga4") return connected.has("ga4") ? "Live" : "Not connected";
    return compareSources.length ? "Live" : "Not connected";
  };

  return {
    nowIso: now.toISOString(),
    shop: {
      domain: shop.domain,
      plan: getPlan(shop.plan).name,
      lastCheckAt: shop.lastCheckAt?.toISOString() ?? null,
      pixelLive,
      backfillStatus: shop.backfillStatus,
      backfillError: shop.backfillError,
      pixelCoverageFrom: shop.pixelCoverageFrom,
      hasEmail: !!(shop.alertEmail || shop.email) && shop.emailAlerts,
    },
    baselineReadyOn: shop.pixelCoverageFrom ? addDays(shop.pixelCoverageFrom, 21) : null,
    today,
    cards: [
      cardFromEvaluation("Add-to-cart rate", byKey("add_to_cart_rate")),
      cardFromEvaluation("Conversion rate", byKey("conversion_rate")),
      cardFromEvaluation("Reached checkout", byKey("reached_checkout_rate")),
    ],
    open: open.map((a) => ({
      id: a.id,
      title: a.title,
      severity: a.severity,
      category: a.category,
      status: a.status,
      likelyCause: a.likelyCause,
      nextCheck: a.nextCheck,
      when: `Detected ${timeAgo(a.detectedAt.toISOString(), now.toISOString())} · Baseline 28 days`,
    })),
    compare: {
      date: yesterday,
      sources: compareSources.map((s) => SOURCE_LABELS[s]),
      rows: [
        {
          metric: "Purchases",
          shopify: sum("shopify_orders", "orders"),
          values: compareSources.map((s) => sum(s, "purchase")),
        },
        {
          metric: "Add to cart",
          shopify: sum("shopify_pixel", "sessions_with_cart_additions"),
          values: compareSources.map((s) => sum(s, "add_to_cart")),
        },
      ],
    },
    tracked: TRACKED_METRICS.map((m) => ({ ...m, status: m.phase === 1 ? status(m.needs) : "Planned" })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, admin } = await requireShop(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "reconnect-pixel") {
    try {
      await ensureWebPixel(admin, shop);
      return { ok: true, message: "App pixel connected." };
    } catch (err) {
      console.error("Connect pixel failed", shop.domain, err);
      const msg = String((err as Error)?.message ?? err);
      if (/access denied|write_pixels|read_customer_events/i.test(msg)) {
        return {
          ok: false,
          message:
            "The app doesn't have the pixel permissions yet. Approve the updated permissions for Anomaly Tracker in your Shopify admin, then try again.",
        };
      }
      return { ok: false, message: "The app pixel couldn't be connected. Please try again in a minute." };
    }
  }
  if (intent === "retry-backfill") {
    await runBackfill(shop.id, admin);
    return { ok: true, message: "Order history synced." };
  }
  // run-check
  const today = toLocalParts(new Date(), shop.timezone).date;
  await syncOrders(admin, shop, [addDays(today, -1), today]);
  const summary = await runChecksForShop(shop.id, "manual");
  return {
    ok: true,
    message: summary.created
      ? `Check finished: ${summary.created} new ${summary.created === 1 ? "anomaly" : "anomalies"}.`
      : "Check finished: no new anomalies.",
  };
};

export default function Overview() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const run = (intent: string) => fetcher.submit({ intent }, { method: "post" });

  return (
    <s-page heading="Overview">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => run("run-check")}
        {...(busy ? { loading: true } : {})}
      >
        Run check now
      </s-button>

      <s-stack direction="block" gap="base">
        <s-text color="subdued">
          {data.shop.domain} · Last check {timeAgo(data.shop.lastCheckAt, data.nowIso)} · {data.shop.plan} plan
        </s-text>

        {fetcher.data?.message ? (
          <s-banner tone={fetcher.data.ok ? "success" : "critical"}>{fetcher.data.message}</s-banner>
        ) : null}

        {!data.shop.pixelLive ? (
          <s-banner tone="warning" heading="The app pixel is not connected">
            <s-paragraph>
              Funnel checks need Anomaly Tracker's app pixel. It only counts sessions, add to cart, checkout starts and
              purchases, with no customer details.
            </s-paragraph>
            <s-button slot="secondary-actions" onClick={() => run("reconnect-pixel")}>
              Connect the pixel
            </s-button>
          </s-banner>
        ) : null}

        {data.shop.backfillStatus === "failed" ? (
          <s-banner tone="critical" heading="Order history could not be loaded">
            <s-paragraph>{data.shop.backfillError}</s-paragraph>
            <s-button slot="secondary-actions" onClick={() => run("retry-backfill")}>
              Try again
            </s-button>
          </s-banner>
        ) : null}

        {data.baselineReadyOn && data.today < data.baselineReadyOn ? (
          <s-banner tone="info" heading="Building your baseline">
            <s-paragraph>
              Funnel alerts compare each day with the same weekday over the last 28 days. They start once three of
              those weeks are collected, around {data.baselineReadyOn}. Order and ad-platform checks use history that
              was loaded when you connected.
            </s-paragraph>
          </s-banner>
        ) : null}

        {!data.shop.hasEmail ? (
          <s-banner tone="warning" heading="Alerts have nowhere to go">
            <s-paragraph>
              Add an email address in <s-link href="/app/settings">Settings</s-link> to receive alerts.
            </s-paragraph>
          </s-banner>
        ) : null}

        <s-grid gridTemplateColumns="repeat(3, 1fr)" gap="base">
          {data.cards.map((c) => (
            <MetricCard key={c.label} {...c} />
          ))}
        </s-grid>

        <s-section heading="Open anomalies">
          {data.open.length === 0 ? (
            <s-paragraph color="subdued">No open anomalies. Checks are watching your store.</s-paragraph>
          ) : (
            <s-stack direction="block" gap="base">
              {data.open.map((a) => (
                <AnomalyCard key={a.id} a={a} />
              ))}
              <s-link href="/app/anomalies">See all anomalies</s-link>
            </s-stack>
          )}
        </s-section>

        <s-section heading={`Sources compared · ${data.compare.date}`}>
          {data.compare.sources.length === 0 ? (
            <s-paragraph color="subdued">
              Connect GA4 or an ad platform in <s-link href="/app/connections">Connections</s-link> to compare its
              numbers with Shopify.
            </s-paragraph>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header>Metric</s-table-header>
                <s-table-header>Shopify</s-table-header>
                {data.compare.sources.map((s) => (
                  <s-table-header key={s}>{s}</s-table-header>
                ))}
              </s-table-header-row>
              <s-table-body>
                {data.compare.rows.map((r) => (
                  <s-table-row key={r.metric}>
                    <s-table-cell>{r.metric}</s-table-cell>
                    <s-table-cell>{formatCount(r.shopify)}</s-table-cell>
                    {r.values.map((v, i) => (
                      <s-table-cell key={i}>{formatCount(v)}</s-table-cell>
                    ))}
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-section>

        <s-section heading="All tracked metrics">
          <s-paragraph color="subdued">Phase 1 metrics are live. Later phases are shown as planned.</s-paragraph>
          <s-table>
            <s-table-header-row>
              <s-table-header>Metric</s-table-header>
              <s-table-header>Source</s-table-header>
              <s-table-header>Phase</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {data.tracked.map((m) => (
                <s-table-row key={m.metric}>
                  <s-table-cell>{m.metric}</s-table-cell>
                  <s-table-cell>{m.source}</s-table-cell>
                  <s-table-cell>{m.phase}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={m.status === "Live" ? "success" : m.status === "Planned" ? "neutral" : "warning"}>
                      {m.status}
                    </s-badge>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
