import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { AnomalyCard, timeAgo } from "../components/ui";
import { getPlan } from "../lib/plans";
import { requireShop } from "../services/context.server";

const FILTERS = ["all", "critical", "warning", "tracking", "resolved"] as const;
type Filter = (typeof FILTERS)[number];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const url = new URL(request.url);
  const f = (url.searchParams.get("filter") as Filter) || "all";
  const filter: Filter = FILTERS.includes(f) ? f : "all";
  const now = new Date();
  // Resolved history follows the plan's history window (3, 7 or 30 days).
  const historyFrom = new Date(now.getTime() - getPlan(shop.plan).activityHistoryDays * 86400_000);

  const open = await prisma.anomaly.findMany({
    where: { shopId: shop.id, status: "open" },
    orderBy: { detectedAt: "desc" },
  });
  const resolved = await prisma.anomaly.findMany({
    where: { shopId: shop.id, status: "resolved", resolvedAt: { gte: historyFrom } },
    orderBy: { resolvedAt: "desc" },
    take: 100,
  });
  const counts = {
    all: open.length,
    critical: open.filter((a) => a.category !== "tracking" && a.severity === "critical").length,
    warning: open.filter((a) => a.category !== "tracking" && a.severity === "warning").length,
    tracking: open.filter((a) => a.category === "tracking").length,
    resolved: resolved.length,
  };
  const pick =
    filter === "resolved"
      ? resolved
      : open.filter((a) =>
          filter === "all"
            ? true
            : filter === "tracking"
              ? a.category === "tracking"
              : a.category !== "tracking" && a.severity === filter,
        );
  const nowIso = now.toISOString();
  return {
    filter,
    counts,
    domain: shop.domain,
    items: pick.map((a) => ({
      id: a.id,
      title: a.title,
      severity: a.severity,
      category: a.category,
      status: a.status,
      likelyCause: a.status === "resolved" ? "The alert closed after 2 consecutive days within the rule." : a.likelyCause,
      nextCheck: a.status === "resolved" ? a.likelyCause : a.nextCheck,
      when:
        a.status === "resolved"
          ? `Closed ${timeAgo(a.resolvedAt?.toISOString(), nowIso)}`
          : `Detected ${timeAgo(a.detectedAt.toISOString(), nowIso)} · Baseline 28 days`,
    })),
  };
};

const LABELS: Record<Filter, string> = {
  all: "All",
  critical: "Critical",
  warning: "Warning",
  tracking: "Tracking",
  resolved: "Resolved",
};

export default function Anomalies() {
  const { filter, counts, items, domain } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Anomalies">
      <s-stack direction="block" gap="base">
        <s-text color="subdued">{domain}</s-text>
        <s-stack direction="inline" gap="small-200">
          {(Object.keys(LABELS) as Filter[]).map((f) => (
            <s-button key={f} href={`/app/anomalies?filter=${f}`} variant={f === filter ? "primary" : "secondary"}>
              {`${LABELS[f]} (${counts[f]})`}
            </s-button>
          ))}
        </s-stack>
        <s-section>
          {items.length === 0 ? (
            <s-paragraph color="subdued">Nothing here.</s-paragraph>
          ) : (
            <s-stack direction="block" gap="base">
              {items.map((a) => (
                <AnomalyCard key={a.id} a={a} />
              ))}
            </s-stack>
          )}
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
