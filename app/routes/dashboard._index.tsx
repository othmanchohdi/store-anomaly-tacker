import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { timeAgo } from "../components/ui";
import { AnomalyItem, BarChart, LineChart, Tile, fmtCount, fmtRate } from "../dashboard/components";
import { requireDashboardClient } from "../services/client-auth.server";
import { getDailyMetrics, getOverview } from "../services/client-data.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireDashboardClient(request);
  const [overview, metrics] = await Promise.all([getOverview(shop), getDailyMetrics(shop, 14)]);
  return { overview, metrics };
};

export default function DashboardOverview() {
  const { overview: o, metrics: m } = useLoaderData<typeof loader>();
  const tone = !o.shop.lastCheckAt ? "neutral" : o.counts.openCritical ? "critical" : o.counts.open ? "warning" : "ok";
  const dates = m.days.map((d) => d.date);
  return (
    <>
      <h1 className="sat-h1">Overview</h1>
      <p className="sat-sub">
        {o.shop.domain} · Last check {timeAgo(o.shop.lastCheckAt, o.generatedAt)} · {o.shop.plan} plan
      </p>

      <div className="sat-headline" data-tone={tone} role="status">
        <span className="sat-dot" aria-hidden="true" />
        {o.headline}
      </div>

      {!o.shop.pixelConnected ? (
        <p className="sat-card" style={{ marginTop: 16 }}>
          The app pixel is not connected, so funnel checks are paused. Connect it from the Overview page of the app in
          Shopify admin.
        </p>
      ) : null}

      <div className="sat-tiles">
        {o.tiles.map((t) => (
          <Tile key={t.key} t={t} />
        ))}
      </div>

      <section className="sat-section" aria-labelledby="open-h">
        <h2 id="open-h" className="sat-h2">
          Open anomalies
        </h2>
        {o.open.length === 0 ? (
          <p className="sat-muted">No open anomalies. Checks are watching your store.</p>
        ) : (
          <>
            <ul className="sat-list">
              {o.open.map((a) => (
                <AnomalyItem key={a.id} a={a} nowIso={o.generatedAt} />
              ))}
            </ul>
            {o.counts.open > o.open.length ? (
              <p>
                <Link to="/dashboard/anomalies">See all {o.counts.open} open anomalies</Link>
              </p>
            ) : null}
          </>
        )}
      </section>

      <section className="sat-section" aria-labelledby="trend-h">
        <h2 id="trend-h" className="sat-h2">
          Last 14 days
        </h2>
        <div className="sat-charts">
          <BarChart title="Sessions" dates={dates} values={m.days.map((d) => d.sessions)} format={fmtCount} partialLast />
          <BarChart title="Orders" dates={dates} values={m.days.map((d) => d.orders)} format={fmtCount} partialLast />
          <LineChart title="Add-to-cart rate" dates={dates} values={m.days.map((d) => d.addToCartRate)} format={fmtRate} />
          <LineChart title="Conversion rate" dates={dates} values={m.days.map((d) => d.conversionRate)} format={fmtRate} />
        </div>
        <p className="sat-muted">Today is counted so far, in the store's time zone ({m.timezone}).</p>
      </section>
    </>
  );
}
