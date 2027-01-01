/**
 * Parse ShopifyQL `FROM sessions ... TIMESERIES hour` results into bucket rows.
 * Rows may come back as objects keyed by column name or as arrays; both are handled.
 */
export interface ShopifyqlTable {
  columns: { name: string }[];
  rows: unknown;
}

export const SESSIONS_COLUMN_METRIC: Record<string, string> = {
  sessions: "sessions",
  sessions_with_cart_additions: "sessions_with_cart_additions",
  sessions_that_reached_checkout: "sessions_reached_checkout",
  sessions_that_completed_checkout: "checkout_completed",
};

export function parseSessionsTable(
  table: ShopifyqlTable,
): { metric: string; date: string; hour: number; value: number }[] {
  const names = table.columns.map((c) => c.name);
  const rows = Array.isArray(table.rows) ? table.rows : [];
  const out: { metric: string; date: string; hour: number; value: number }[] = [];
  for (const row of rows) {
    const get = (col: string): unknown =>
      Array.isArray(row) ? row[names.indexOf(col)] : (row as Record<string, unknown>)?.[col];
    const stamp = String(get("hour") ?? get("day") ?? "");
    // "2027-01-19T13:00:00" or "2027-01-19 13:00:00" or "2027-01-19"
    const m = stamp.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}))?/);
    if (!m) continue;
    const date = m[1];
    const hour = m[2] ? Number(m[2]) : 0;
    for (const [col, metric] of Object.entries(SESSIONS_COLUMN_METRIC)) {
      const raw = get(col);
      const value = Math.round(Number(raw ?? 0));
      if (Number.isFinite(value) && value > 0) out.push({ metric, date, hour, value });
    }
  }
  return out;
}
