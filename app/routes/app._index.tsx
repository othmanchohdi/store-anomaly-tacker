import type React from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import {
  AnomalyList,
  EmptyBlock,
  GroupHeading,
  MetricCard,
  ResponsiveGrid,
  formatChange,
  formatCount,
  formatDay,
  timeAgo,
  type IconType,
} from "../components/ui";
import { SOURCE_LABELS } from "../lib/engine/copy";
import { cardFromEvaluation, evaluationsOf, pixelStartNote } from "../lib/summary";
import { addDays, toLocalParts } from "../lib/time";
import { getPlan } from "../lib/plans";
import { fixesEnabled } from "../lib/fixes/policy";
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
  { metric: "GA4 sessions vs. store sessions", source: "GA4 Data API and web pixel", phase: 1, needs: "ga4" },
  { metric: "Organic clicks and impressions", source: "Google Search Console", phase: 1, needs: "search_console" },
  { metric: "Pixel and event health", source: "GA4, Meta, TikTok, Google Ads", phase: 1, needs: "pixel" },
  { metric: "Product page step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Add-to-cart step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Cart step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Checkout start step test", source: "Synthetic storefront run", phase: 2 },
  { metric: "Consent and privacy signal rate", source: "App pixel and Shopify orders", phase: 2 },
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

  const [open, openCount, criticalCount, connections, yBuckets] = await Promise.all([
    prisma.anomaly.findMany({ where: { shopId: shop.id, status: "open" }, orderBy: { detectedAt: "desc" }, take: 5 }),
    prisma.anomaly.count({ where: { shopId: shop.id, status: "open" } }),
    prisma.anomaly.count({ where: { shopId: shop.id, status: "open", severity: "critical", NOT: { category: "tracking" } } }),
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
  const pixelNote = pixelStartNote({
    firstEventAt: shop.pixelFirstEventAt,
    coverageFrom: shop.pixelCoverageFrom,
    today,
  });
  const status = (needs?: string) => {
    if (!needs) return "Planned";
    if (needs === "pixel") return pixelLive ? "Live" : "Pixel not connected";
    if (needs === "orders") return shop.ordersCoverageFrom ? "Live" : "Syncing";
    if (needs === "ga4") return connected.has("ga4") ? "Live" : "Not connected";
    if (needs === "search_console") return connected.has("search_console") ? "Live" : "Not connected";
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
    baselineDays: shop.pixelCoverageFrom
      ? Math.max(0, Math.min(28, Math.round((Date.parse(today) - Date.parse(shop.pixelCoverageFrom)) / 86400_000)))
      : 0,
    checkFrequency: getPlan(shop.plan).checkFrequency,
    openCount,
    criticalCount,
    today,
    cards: [
      cardFromEvaluation("Add-to-cart rate", byKey("add_to_cart_rate"), { pixelNote }),
      cardFromEvaluation("Conversion rate", byKey("conversion_rate"), { pixelNote }),
      cardFromEvaluation("Reached checkout", byKey("reached_checkout_rate"), { pixelNote }),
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
        // Only GA4 reports sessions; the ad platforms show a dash.
        ...(connected.has("ga4")
          ? [
              {
                metric: "Sessions",
                shopify: sum("shopify_pixel", "sessions"),
                values: compareSources.map((s) => (s === "ga4" ? sum(s, "sessions") : null)),
              },
            ]
          : []),
      ],
    },
    tracked: TRACKED_METRICS.map((m) => ({
      ...m,
      status:
        m.phase === 1
          ? status(m.needs)
          : m.phase === 2
            ? pixelLive
              ? "Live"
              : "Pixel not connected"
            : fixesEnabled(process.env, shop)
              ? "Live"
              : "Suggestions only",
    })),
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

const CARD_ICONS: Record<string, IconType> = {
  "Add-to-cart rate": "cart",
  "Conversion rate": "target",
  "Reached checkout": "chart-funnel",
};

type StepState = "done" | "todo" | "running" | "failed";

function SetupStep({
  state,
  title,
  description,
  action,
  last,
}: {
  state: StepState;
  title: string;
  description: string;
  action?: React.ReactNode;
  last?: boolean;
}) {
  const icon: IconType =
    state === "done" ? "check-circle-filled" : state === "failed" ? "alert-circle" : state === "running" ? "clock" : "circle-dashed";
  const tone = state === "done" ? "success" : state === "failed" ? "critical" : undefined;
  return (
    <s-stack direction="block" gap="base">
      <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
        <s-icon type={icon} {...(tone ? { tone } : { color: "subdued" as const })} />
        <s-stack direction="block" gap="small-400">
          <s-text type="strong" color={state === "done" ? "subdued" : "base"}>
            {title}
          </s-text>
          {state === "done" ? null : (
            <s-text color="subdued" fontSize="small">
              {description}
            </s-text>
          )}
        </s-stack>
        {state === "done" ? <s-badge tone="success">Done</s-badge> : (action ?? null)}
      </s-grid>
      {last ? null : <s-divider />}
    </s-stack>
  );
}

function gapTone(value: number | null, shopify: number | null) {
  if (value === null || shopify === null || shopify === 0) return null;
  const change = value / shopify - 1;
  return { change, tone: Math.abs(change) > 0.3 ? ("warning" as const) : ("neutral" as const) };
}

export default function Overview() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const pending = fetcher.formData?.get("intent");
  const run = (intent: string) => fetcher.submit({ intent }, { method: "post" });

  const baselineReady = !!data.baselineReadyOn && data.today >= data.baselineReadyOn;
  const steps: { key: string; state: StepState; title: string; description: string; action?: React.ReactNode }[] = [
    {
      key: "pixel",
      state: data.shop.pixelLive ? "done" : "todo",
      title: "Connect the app pixel",
      description:
        "Funnel checks need it. It only counts sessions, add to cart, checkout starts and purchases, with no customer details.",
      action: (
        <s-button
          variant="primary"
          onClick={() => run("reconnect-pixel")}
          {...(busy && pending === "reconnect-pixel" ? { loading: true } : {})}
        >
          Connect pixel
        </s-button>
      ),
    },
    {
      key: "orders",
      state:
        data.shop.backfillStatus === "done"
          ? "done"
          : data.shop.backfillStatus === "failed"
            ? "failed"
            : data.shop.backfillStatus === "running"
              ? "running"
              : "todo",
      title: "Load your order history",
      description:
        data.shop.backfillStatus === "failed"
          ? "The last attempt failed. Try again, or it retries with the next scheduled check."
          : "Loads automatically so order checks have a baseline from day one.",
      action:
        data.shop.backfillStatus === "failed" ? (
          <s-button
            onClick={() => run("retry-backfill")}
            {...(busy && pending === "retry-backfill" ? { loading: true } : {})}
          >
            Try again
          </s-button>
        ) : (
          <s-badge tone="info">{data.shop.backfillStatus === "running" ? "Loading" : "Queued"}</s-badge>
        ),
    },
    {
      key: "email",
      state: data.shop.hasEmail ? "done" : "todo",
      title: "Choose where alerts go",
      description: "Add an email address so you hear about a problem as soon as a check finds it.",
      action: <s-button href="/app/settings">Add email</s-button>,
    },
    {
      key: "sources",
      state: data.compare.sources.length ? "done" : "todo",
      title: "Connect GA4 or an ad platform",
      description: "Compares their purchases with your Shopify orders to catch tracking breaks.",
      action: <s-button href="/app/connections">Connect</s-button>,
    },
    {
      key: "baseline",
      state: baselineReady ? "done" : "running",
      title: "Collect your baseline",
      description: data.baselineReadyOn
        ? `${data.baselineDays} of 21 days collected. Funnel alerts start around ${formatDay(data.baselineReadyOn)}.`
        : "Starts once the app pixel sees its first visit.",
      action: (
        <s-box inlineSize="auto">
          <s-text color="subdued" fontVariantNumeric="tabular-nums">
            {`${Math.min(data.baselineDays, 21)} / 21`}
          </s-text>
        </s-box>
      ),
    },
  ];
  const doneCount = steps.filter((s) => s.state === "done").length;
  const setupComplete = doneCount === steps.length;

  const healthy = data.openCount === 0;
  const headline = healthy
    ? "Your store looks healthy"
    : `${data.openCount} ${data.openCount === 1 ? "anomaly needs" : "anomalies need"} your attention`;

  return (
    <s-page heading="Overview">
      <s-button
        slot="primary-action"
        variant="primary"
        icon="refresh"
        onClick={() => run("run-check")}
        {...(busy && pending === "run-check" ? { loading: true } : {})}
      >
        Run check now
      </s-button>
      <s-button slot="secondary-actions" href="/app/anomalies">
        View anomalies
      </s-button>

      <s-stack direction="block" gap="large">
        {fetcher.data?.message ? (
          <s-banner tone={fetcher.data.ok ? "success" : "critical"} dismissible>
            {fetcher.data.message}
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

        {/* Store health summary */}
        <s-section accessibilityLabel="Store health">
          <s-stack direction="block" gap="base">
            <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
              <s-icon
                type={healthy ? "check-circle-filled" : data.criticalCount ? "alert-octagon" : "alert-triangle"}
                tone={healthy ? "success" : data.criticalCount ? "critical" : "warning"}
              />
              <s-stack direction="block" gap="small-400">
                <s-heading>{headline}</s-heading>
                <s-text color="subdued">
                  {data.shop.domain} · Last check {timeAgo(data.shop.lastCheckAt, data.nowIso)}
                </s-text>
              </s-stack>
              <s-badge tone={healthy ? "success" : data.criticalCount ? "critical" : "warning"} size="large">
                {healthy ? "All clear" : `${data.openCount} open`}
              </s-badge>
            </s-grid>
            <s-divider />
            <ResponsiveGrid wide="1fr 1fr 1fr 1fr" narrow="1fr 1fr" breakpoint={600} gap="base">
              <s-stack direction="block" gap="small-400">
                <s-text color="subdued" fontSize="small">
                  Critical
                </s-text>
                <s-text type="strong" fontVariantNumeric="tabular-nums">
                  {formatCount(data.criticalCount)}
                </s-text>
              </s-stack>
              <s-stack direction="block" gap="small-400">
                <s-text color="subdued" fontSize="small">
                  Sources compared
                </s-text>
                <s-text type="strong" fontVariantNumeric="tabular-nums">
                  {`${data.compare.sources.length} of 4`}
                </s-text>
              </s-stack>
              <s-stack direction="block" gap="small-400">
                <s-text color="subdued" fontSize="small">
                  Checks
                </s-text>
                <s-text type="strong">{data.checkFrequency === "hourly" ? "Every hour" : "Once a day"}</s-text>
              </s-stack>
              <s-stack direction="block" gap="small-400">
                <s-text color="subdued" fontSize="small">
                  Plan
                </s-text>
                <s-link href="/app/plans">{data.shop.plan}</s-link>
              </s-stack>
            </ResponsiveGrid>
          </s-stack>
        </s-section>

        {setupComplete ? null : (
          <s-section heading="Setup guide">
            <s-stack direction="block" gap="base">
              <s-stack direction="block" gap="small-200">
                <s-text color="subdued">Finish these steps so checks can catch problems early.</s-text>
                <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
                  <s-progress
                    value={doneCount}
                    max={steps.length}
                    tone="success"
                    accessibilityLabel={`${doneCount} of ${steps.length} steps complete`}
                  />
                  <s-text color="subdued" fontSize="small" fontVariantNumeric="tabular-nums">
                    {`${doneCount} of ${steps.length} complete`}
                  </s-text>
                </s-grid>
              </s-stack>
              <s-box paddingBlockStart="small-200">
                <s-stack direction="block" gap="base">
                  {steps.map((st, i) => (
                    <SetupStep
                      key={st.key}
                      state={st.state}
                      title={st.title}
                      description={st.description}
                      action={st.action}
                      last={i === steps.length - 1}
                    />
                  ))}
                </s-stack>
              </s-box>
            </s-stack>
          </s-section>
        )}

        <s-stack direction="block" gap="base">
          <GroupHeading
            title="Funnel health"
            description="From the latest check, compared with the same weekday over the last 28 days."
          />
          <ResponsiveGrid wide="1fr 1fr 1fr" breakpoint={640}>
            {data.cards.map((c) => (
              <MetricCard key={c.label} {...c} icon={CARD_ICONS[c.label]} />
            ))}
          </ResponsiveGrid>
        </s-stack>

        <s-section heading="Open anomalies">
          {data.open.length ? (
            <s-button slot="primary-action" variant="tertiary" href="/app/anomalies">
              View all
            </s-button>
          ) : null}
          {data.open.length === 0 ? (
            <EmptyBlock icon="check-circle" tone="success" heading="No open anomalies">
              Checks are watching your store. New anomalies show up here as soon as a check finds one.
            </EmptyBlock>
          ) : (
            <s-stack direction="block" gap="base">
              <AnomalyList items={data.open} />
              {data.openCount > data.open.length ? (
                <>
                  <s-divider />
                  <s-link href="/app/anomalies">{`See all ${data.openCount} open anomalies`}</s-link>
                </>
              ) : null}
            </s-stack>
          )}
        </s-section>

        <s-section heading="Sources compared">
          {data.compare.sources.length === 0 ? (
            <EmptyBlock
              icon="connect"
              heading="Compare Shopify with your other sources"
              action={<s-button href="/app/connections">Connect a source</s-button>}
            >
              Connect GA4 or an ad platform to check that its purchases and add-to-carts keep up with Shopify.
            </EmptyBlock>
          ) : (
            <s-stack direction="block" gap="base">
              <s-text color="subdued">{`Yesterday, ${formatDay(data.compare.date)}. Percentages show the gap with Shopify.`}</s-text>
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">Metric</s-table-header>
                  <s-table-header format="numeric">Shopify</s-table-header>
                  {data.compare.sources.map((s) => (
                    <s-table-header key={s} format="numeric">
                      {s}
                    </s-table-header>
                  ))}
                </s-table-header-row>
                <s-table-body>
                  {data.compare.rows.map((r) => (
                    <s-table-row key={r.metric}>
                      <s-table-cell>{r.metric}</s-table-cell>
                      <s-table-cell>
                        <s-text fontVariantNumeric="tabular-nums">{formatCount(r.shopify)}</s-text>
                      </s-table-cell>
                      {r.values.map((v, i) => {
                        const g = gapTone(v, r.shopify);
                        return (
                          <s-table-cell key={i}>
                            <s-stack direction="inline" gap="small-200" justifyContent="end" alignItems="center">
                              <s-text fontVariantNumeric="tabular-nums">{formatCount(v)}</s-text>
                              {g ? (
                                <s-text tone={g.tone} fontSize="small" fontVariantNumeric="tabular-nums">
                                  {formatChange(g.change) || "0%"}
                                </s-text>
                              ) : null}
                            </s-stack>
                          </s-table-cell>
                        );
                      })}
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            </s-stack>
          )}
        </s-section>

        <s-section heading="What Anomaly Tracker watches">
          <s-stack direction="block" gap="base">
            <s-text color="subdued">Alerts, diagnoses and fix suggestions. Changes are made only after your approval.</s-text>
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Metric</s-table-header>
                <s-table-header listSlot="secondary">Source</s-table-header>
                <s-table-header listSlot="inline">Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {data.tracked
                  .filter((m) => m.phase <= 3)
                  .map((m) => (
                    <s-table-row key={m.metric}>
                      <s-table-cell>
                        <s-text type="strong">{m.metric}</s-text>
                      </s-table-cell>
                      <s-table-cell>
                        <s-text color="subdued">{m.source}</s-text>
                      </s-table-cell>
                      <s-table-cell>
                        <s-badge tone={m.status === "Live" ? "success" : "warning"}>{m.status}</s-badge>
                      </s-table-cell>
                    </s-table-row>
                  ))}
              </s-table-body>
            </s-table>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
