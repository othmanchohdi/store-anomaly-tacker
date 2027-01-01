import prisma from "../db.server";
import type { AdminGraphql } from "../shopify.server";
import { addDays, startOfLocalDayUtc, toLocalParts } from "../lib/time";
import { replaceBuckets, type BucketDelta } from "./buckets.server";
import { gql } from "./gql.server";

const ORDERS_QUERY = `#graphql
  query AnomalyOrders($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      nodes { createdAt }
      pageInfo { hasNextPage endCursor }
    }
  }`;

const PAGE_SIZE = 250;
const MAX_PAGES_PER_DAY = 80; // 20,000 orders a day; above that, the day is marked partial

export interface OrdersDayResult {
  date: string;
  orders: number;
  complete: boolean;
}

/**
 * Count orders per local hour for one shop-local date, using only the order's
 * creation time (no customer data is requested).
 */
export async function countOrdersForDate(
  admin: AdminGraphql,
  date: string,
  timeZone: string,
): Promise<{ hourly: number[]; complete: boolean }> {
  const from = startOfLocalDayUtc(date, timeZone).toISOString();
  const to = startOfLocalDayUtc(addDays(date, 1), timeZone).toISOString();
  const query = `created_at:>='${from}' AND created_at:<'${to}'`;
  const hourly = new Array(24).fill(0);
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES_PER_DAY; page++) {
    const data: any = await gql(admin, ORDERS_QUERY, { first: PAGE_SIZE, after, query });
    for (const node of data.orders.nodes as { createdAt: string }[]) {
      const local = toLocalParts(new Date(node.createdAt), timeZone);
      if (local.date === date) hourly[local.hour]++;
    }
    if (!data.orders.pageInfo.hasNextPage) return { hourly, complete: true };
    after = data.orders.pageInfo.endCursor;
  }
  return { hourly, complete: false };
}

/** Sync whole dates of orders into buckets (idempotent). */
export async function syncOrders(
  admin: AdminGraphql,
  shop: { id: string; timezone: string },
  dates: string[],
  concurrency = 4,
): Promise<OrdersDayResult[]> {
  const results: OrdersDayResult[] = [];
  const queue = [...dates];
  async function worker() {
    for (let date = queue.shift(); date; date = queue.shift()) {
      const { hourly, complete } = await countOrdersForDate(admin, date, shop.timezone);
      const rows: BucketDelta[] = hourly.map((value, hour) => ({
        source: "shopify_orders",
        metric: "orders",
        date,
        hour,
        value,
      }));
      await replaceBuckets(shop.id, "shopify_orders", [date], rows, ["orders"]);
      results.push({ date, orders: hourly.reduce((a, b) => a + b, 0), complete });
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, dates.length) }, worker));
  await prisma.shop.update({ where: { id: shop.id }, data: { lastOrdersSyncAt: new Date() } });
  return results.sort((a, b) => a.date.localeCompare(b.date));
}

/** Dates for a backfill: the 28-day baseline for yesterday plus today. */
export function backfillDates(today: string, days = 29): string[] {
  const out: string[] = [];
  for (let i = days; i >= 0; i--) out.push(addDays(today, -i));
  return out;
}
