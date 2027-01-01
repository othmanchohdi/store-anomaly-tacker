import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { MetricCard, formatCount } from "../components/ui";
import { SOURCE_LABELS } from "../lib/engine/copy";
import { evaluationsOf, skipNote } from "../lib/summary";
import { addDays, toLocalParts } from "../lib/time";
import { requireShop } from "../services/context.server";

const PLATFORMS = ["ga4", "meta", "tiktok", "google_ads"] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const yesterday = addDays(toLocalParts(new Date(), shop.timezone).date, -1);
  const [connections, buckets] = await Promise.all([
    prisma.connection.findMany({ where: { shopId: shop.id, status: "connected" } }),
    prisma.metricBucket.groupBy({
      by: ["source", "metric"],
      where: { shopId: shop.id, date: yesterday },
      _sum: { value: true },
    }),
  ]);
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
    date: yesterday,
    cards,
    headers: sources.map((s) => (s === "shopify" ? "Shopify" : SOURCE_LABELS[s])),
    rows: ["purchase", "add_to_cart", "begin_checkout"].map((event) => ({
      event,
      values: sources.map((s) => cell(s, event)),
    })),
  };
};

export default function Pixels() {
  const d = useLoaderData<typeof loader>();
  return (
    <s-page heading="Pixels and events">
      <s-stack direction="block" gap="base">
        <s-text color="subdued">{d.domain}</s-text>
        {d.cards.length === 0 ? (
          <s-banner tone="info" heading="No ad platforms connected">
            <s-paragraph>
              Connect GA4, Meta, Google Ads or TikTok in <s-link href="/app/connections">Connections</s-link> to check
              that their purchase events keep up with your Shopify orders.
            </s-paragraph>
          </s-banner>
        ) : (
          <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
            {d.cards.map((c) => (
              <MetricCard key={c.label} {...c} />
            ))}
          </s-grid>
        )}
        <s-section heading={`Events by source · ${d.date}`}>
          <s-table>
            <s-table-header-row>
              <s-table-header>Event</s-table-header>
              {d.headers.map((h) => (
                <s-table-header key={h}>{h}</s-table-header>
              ))}
            </s-table-header-row>
            <s-table-body>
              {d.rows.map((r) => (
                <s-table-row key={r.event}>
                  <s-table-cell>{r.event}</s-table-cell>
                  {r.values.map((v, i) => (
                    <s-table-cell key={i}>{v === null ? "—" : formatCount(v)}</s-table-cell>
                  ))}
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
          <s-paragraph color="subdued">
            A dash means the source does not send that event. Shopify purchases are orders; Shopify add to cart and
            checkout are sessions counted by the app pixel.
          </s-paragraph>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
