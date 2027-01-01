import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { EmptyBlock, MetricCard, ResponsiveGrid, formatCount, formatDay } from "../components/ui";
import { SOURCE_LABELS } from "../lib/engine/copy";
import { evaluationsOf, skipNote } from "../lib/summary";
import { addDays, toLocalParts } from "../lib/time";
import { requireShop } from "../services/context.server";

const PLATFORMS = ["ga4", "meta", "tiktok", "google_ads"] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const today = toLocalParts(new Date(), shop.timezone).date;
  const yesterday = addDays(today, -1);
  const [connections, buckets, todayBuckets] = await Promise.all([
    prisma.connection.findMany({ where: { shopId: shop.id, status: "connected" } }),
    prisma.metricBucket.groupBy({
      by: ["source", "metric"],
      where: { shopId: shop.id, date: yesterday },
      _sum: { value: true },
    }),
    // Today so far, so a test visit shows up without waiting for tomorrow's table.
    prisma.metricBucket.groupBy({
      by: ["metric"],
      where: { shopId: shop.id, date: today, source: "shopify_pixel" },
      _sum: { value: true },
    }),
  ]);
  const todayVal = (m: string) => todayBuckets.find((b) => b.metric === m)?._sum.value ?? 0;
  const connected = new Set(connections.map((c) => c.provider));
  const val = (s: string, m: string) => buckets.find((b) => b.source === s && b.metric === m)?._sum.value ?? null;
  const evaluations = evaluationsOf(shop.lastCheckSummary);

  const cards = PLATFORMS.filter((p) => connected.has(p)).map((p) => {
    const ev = evaluations.find((e) => e.metricKey === `pixel_health:${p}`);
    const label = `${SOURCE_LABELS[p]} purchases`;
    const value = formatCount(val(p, "purchase"));
    if (!ev || ev.status === "skipped") return { label, value, status: "waiting" as const, note: skipNote(ev?.skipReason) };
    if (ev.status === "breach") return { label, value, status: "critical" as const, change: ev.change ?? null };
    const warn = (ev.change ?? 0) <= -0.1; // TODO(open decision): early-warning level for the card only
    return { label, value, status: warn ? ("warning" as const) : ("healthy" as const), change: ev.change ?? null };
  });

  const sources = ["shopify", ...PLATFORMS.filter((p) => connected.has(p))];
  const cell = (source: string, event: string) => {
    if (source === "shopify") {
      if (event === "purchase") return val("shopify_orders", "orders");
      if (event === "add_to_cart") return val("shopify_pixel", "sessions_with_cart_additions");
      return val("shopify_pixel", "sessions_reached_checkout");
    }
    return val(source, event);
  };
  return {
    domain: shop.domain,
    pixelLive: !!shop.webPixelId,
    firstEventAt: shop.pixelFirstEventAt?.toISOString() ?? null,
    today: {
      sessions: todayVal("sessions"),
      carts: todayVal("sessions_with_cart_additions"),
      checkouts: todayVal("sessions_reached_checkout"),
      purchases: todayVal("checkout_completed"),
    },
    platformsConnected: PLATFORMS.filter((p) => connected.has(p)).length,
    date: yesterday,
    cards,
    headers: sources.map((s) => (s === "shopify" ? "Shopify" : SOURCE_LABELS[s])),
    rows: ["purchase", "add_to_cart", "begin_checkout"].map((event) => ({
      event,
      values: sources.map((s) => cell(s, event)),
    })),
  };
};

const EVENT_LABELS: Record<string, { label: string; hint: string }> = {
  purchase: { label: "Purchases", hint: "Shopify: orders" },
  add_to_cart: { label: "Add to cart", hint: "Shopify: sessions with an add to cart" },
  begin_checkout: { label: "Checkout started", hint: "Shopify: sessions that reached checkout" },
};

export default function Pixels() {
  const d = useLoaderData<typeof loader>();
  return (
    <s-page heading="Pixels and events">
      <s-button slot="secondary-actions" href="/app/connections">
        Manage connections
      </s-button>
      <s-stack direction="block" gap="large">
        <s-text color="subdued">
          Checks that each platform's purchase events keep up with your Shopify orders, so a broken pixel shows up before
          it costs you ad spend.
        </s-text>

        <s-section accessibilityLabel="App pixel">
          <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
            <s-icon type={d.pixelLive ? "check-circle-filled" : "alert-circle"} tone={d.pixelLive ? "success" : "warning"} />
            <s-stack direction="block" gap="small-400">
              <s-text type="strong">Anomaly Tracker app pixel</s-text>
              <s-text color="subdued">
                {d.pixelLive
                  ? "Counting sessions, add to cart, checkout starts and purchases. No customer details."
                  : "Not connected yet. Funnel checks and Shopify event counts need it."}
              </s-text>
              {d.pixelLive ? (
                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                  {d.firstEventAt
                    ? `Today so far: ${formatCount(d.today.sessions)} sessions, ${formatCount(d.today.carts)} with an add to cart, ${formatCount(d.today.checkouts)} reached checkout, ${formatCount(d.today.purchases)} purchases.`
                    : "No events received yet. Visit your storefront to send the first one."}
                </s-text>
              ) : null}
            </s-stack>
            {d.pixelLive ? (
              <s-badge tone={d.firstEventAt ? "success" : "info"}>{d.firstEventAt ? "Live" : "Waiting for first event"}</s-badge>
            ) : (
              <s-button variant="primary" href="/app">
                Set up on Overview
              </s-button>
            )}
          </s-grid>
        </s-section>

        {d.cards.length === 0 ? (
          <s-section heading="Platform health">
            <EmptyBlock
              icon="connect"
              heading="No ad platforms connected"
              action={
                <s-button variant="primary" href="/app/connections">
                  Connect a platform
                </s-button>
              }
            >
              Connect GA4, Meta, Google Ads or TikTok to check that their purchase events keep up with your Shopify
              orders.
            </EmptyBlock>
          </s-section>
        ) : (
          <s-stack direction="block" gap="base">
            <s-stack direction="block" gap="small-300">
              <s-heading fontSize="large">Platform health</s-heading>
              <s-text color="subdued">{`Purchases reported yesterday, ${formatDay(d.date)}, compared with each platform's baseline.`}</s-text>
            </s-stack>
            <ResponsiveGrid
              wide={d.cards.length >= 4 ? "1fr 1fr 1fr 1fr" : d.cards.length === 3 ? "1fr 1fr 1fr" : "1fr 1fr"}
              narrow="1fr"
              breakpoint={640}
            >
              {d.cards.map((c) => (
                <MetricCard key={c.label} {...c} icon="data-presentation" />
              ))}
            </ResponsiveGrid>
          </s-stack>
        )}

        <s-section heading="Events by source">
          <s-stack direction="block" gap="base">
            <s-text color="subdued">{`Yesterday, ${formatDay(d.date)}.`}</s-text>
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Event</s-table-header>
                {d.headers.map((h) => (
                  <s-table-header key={h} format="numeric">
                    {h}
                  </s-table-header>
                ))}
              </s-table-header-row>
              <s-table-body>
                {d.rows.map((r) => (
                  <s-table-row key={r.event}>
                    <s-table-cell>
                      <s-stack direction="block" gap="small-500">
                        <s-text type="strong">{EVENT_LABELS[r.event]?.label ?? r.event}</s-text>
                        <s-text color="subdued" fontSize="small">
                          {EVENT_LABELS[r.event]?.hint ?? ""}
                        </s-text>
                      </s-stack>
                    </s-table-cell>
                    {r.values.map((v, i) => (
                      <s-table-cell key={i}>
                        <s-text fontVariantNumeric="tabular-nums" color={v === null ? "subdued" : "base"}>
                          {v === null ? "—" : formatCount(v)}
                        </s-text>
                      </s-table-cell>
                    ))}
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
            <s-text color="subdued" fontSize="small">
              A dash means the source does not send that event. Shopify add to cart and checkout are sessions counted by
              the app pixel.
            </s-text>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
