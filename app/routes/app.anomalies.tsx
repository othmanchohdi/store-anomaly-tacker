import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { AnomalyList, EmptyBlock, timeAgo } from "../components/ui";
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
    historyDays: getPlan(shop.plan).activityHistoryDays,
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

const EMPTY: Record<Filter, { heading: string; body: string }> = {
  all: {
    heading: "No open anomalies",
    body: "Your store is within its baselines. New anomalies show up here as soon as a check finds one.",
  },
  critical: { heading: "No critical anomalies", body: "Nothing is breaking sales right now." },
  warning: { heading: "No warnings", body: "No metric is drifting outside its usual range." },
  tracking: {
    heading: "No tracking issues",
    body: "GA4 and your ad platforms are keeping up with Shopify orders.",
  },
  resolved: { heading: "Nothing resolved yet", body: "Anomalies move here once they have been back to normal for 2 days." },
};

export default function Anomalies() {
  const { filter, counts, items, domain, historyDays } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading = navigation.state === "loading" && navigation.location?.pathname === "/app/anomalies";
  const empty = EMPTY[filter];

  return (
    <s-page heading="Anomalies">
      <s-stack direction="block" gap="base">
        <s-text color="subdued">
          {`${domain} · Open anomalies stay here until the metric is back to normal for 2 days.`}
        </s-text>

        <s-section padding="none" accessibilityLabel="Anomalies">
          <s-box padding="base">
            <s-stack direction="inline" gap="small-200" accessibilityRole="navigation" accessibilityLabel="Filter anomalies">
              {(Object.keys(LABELS) as Filter[]).map((f) => (
                <s-press-button
                  key={f}
                  {...(f === filter ? { pressed: true } : {})}
                  onClick={() => navigate(`/app/anomalies?filter=${f}`)}
                >
                  {`${LABELS[f]} · ${counts[f]}`}
                </s-press-button>
              ))}
            </s-stack>
          </s-box>
          <s-divider />
          <s-box padding="base">
            {loading ? (
              <s-box paddingBlock="large-200">
                <s-stack direction="block" alignItems="center">
                  <s-spinner accessibilityLabel="Loading anomalies" />
                </s-stack>
              </s-box>
            ) : items.length === 0 ? (
              <EmptyBlock
                icon={filter === "resolved" ? "clock" : "check-circle"}
                tone={filter === "resolved" ? undefined : "success"}
                heading={empty.heading}
              >
                {empty.body}
              </EmptyBlock>
            ) : (
              <AnomalyList items={items} />
            )}
          </s-box>
        </s-section>

        <s-text color="subdued" fontSize="small">
          {`Resolved anomalies are kept for ${historyDays} days on your plan. Every alert compares with the same weekday over the last 28 days.`}
        </s-text>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
