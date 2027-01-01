/**
 * OPTIONAL: backfill funnel history from Shopify's own analytics (ShopifyQL),
 * so funnel alerts work on day one instead of after the pixel has collected
 * 3 weeks of data.
 *
 * Off by default. It needs the read_reports scope AND Shopify's approval for
 * Level 2 protected customer data, which is a heavier review. Turn it on with
 * ENABLE_SHOPIFYQL_BACKFILL=true once that approval is granted.
 * TODO(verify): run once against a dev store and check the column names.
 */
import type { AdminGraphql } from "../shopify.server";
import { parseSessionsTable } from "../lib/shopifyql";
import { replaceBuckets } from "./buckets.server";
import { gql } from "./gql.server";

export function shopifyqlEnabled(): boolean {
  return process.env.ENABLE_SHOPIFYQL_BACKFILL === "true";
}

const Q = `#graphql
  query AnomalyShopifyql($query: String!) {
    shopifyqlQuery(query: $query) {
      tableData { columns { name } rows }
      parseErrors
    }
  }`;

/** Returns the first date with data, or null. */
export async function backfillShopifyAnalytics(
  admin: AdminGraphql,
  shop: { id: string },
  dates: string[],
): Promise<string | null> {
  if (dates.length === 0) return null;
  const since = dates[0];
  const until = dates[dates.length - 1];
  const query =
    `FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, ` +
    `sessions_that_completed_checkout WHERE human_or_bot_session = 'human' ` +
    `TIMESERIES hour SINCE ${since} UNTIL ${until}`;
  const data: any = await gql(admin, Q, { query });
  const res = data.shopifyqlQuery;
  if (res.parseErrors?.length) throw new Error(`ShopifyQL: ${res.parseErrors.join("; ")}`);
  if (!res.tableData) return null;
  const rows = parseSessionsTable(res.tableData).map((r) => ({ ...r, source: "shopify_analytics" }));
  await replaceBuckets(shop.id, "shopify_analytics", dates, rows);
  return rows.length ? dates[0] : null;
}
