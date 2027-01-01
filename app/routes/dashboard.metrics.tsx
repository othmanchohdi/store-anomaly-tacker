import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { formatCount, formatRate } from "../components/ui";
import { BarChart, LineChart, fmtCount, fmtRate } from "../dashboard/components";
import { shortDate } from "../dashboard/chart";
import { requireDashboardClient } from "../services/client-auth.server";
import { getDailyMetrics } from "../services/client-data.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireDashboardClient(request);
  return getDailyMetrics(shop, 28);
};

export default function DashboardMetrics() {
  const m = useLoaderData<typeof loader>();
  const dates = m.days.map((d) => d.date);
  const rows = [...m.days].reverse();
  return (
    <>
      <h1 className="sat-h1">Daily numbers</h1>
      <p className="sat-sub">
        Last 28 days in the store's time zone ({m.timezone}). Funnel steps come from the app pixel, orders from
        Shopify. Today is counted so far.
      </p>
      <div className="sat-charts">
        <BarChart title="Sessions" dates={dates} values={m.days.map((d) => d.sessions)} format={fmtCount} partialLast />
        <LineChart
          title="Reached-checkout rate"
          dates={dates}
          values={m.days.map((d) => d.reachedCheckoutRate)}
          format={fmtRate}
        />
      </div>
      <section className="sat-section sat-scroll">
        <table className="sat-table">
          <thead>
            <tr>
              <th>Day</th>
              <th className="num">Sessions</th>
              <th className="num">Added to cart</th>
              <th className="num">Reached checkout</th>
              <th className="num">Orders</th>
              <th className="num">Add-to-cart rate</th>
              <th className="num">Conversion rate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.date}>
                <td>
                  {shortDate(d.date)}
                  {d.date === m.today ? " (today)" : ""}
                </td>
                <td className="num">{formatCount(d.sessions)}</td>
                <td className="num">{formatCount(d.addToCart)}</td>
                <td className="num">{formatCount(d.reachedCheckout)}</td>
                <td className="num">{formatCount(d.orders)}</td>
                <td className="num">{formatRate(d.addToCartRate)}</td>
                <td className="num">{formatRate(d.conversionRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
