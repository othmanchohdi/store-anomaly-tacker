import { addDays } from "../time";

/** Search Console data older than this many days is too stale to alert on. */
export const SEO_MAX_LAG_DAYS = 7;

/**
 * The day the SEO rule checks: the last day Search Console returned final
 * data for (stored by the sync), if it's recent enough.
 */
export function seoDateFor(
  connections: { provider: string; status: string; extra: unknown }[],
  today: string,
): string | null {
  const c = connections.find((x) => x.provider === "search_console" && x.status === "connected");
  const latest = (c?.extra as Record<string, unknown> | null)?.latestDataDate;
  if (typeof latest !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(latest)) return null;
  if (latest > today || latest < addDays(today, -SEO_MAX_LAG_DAYS)) return null;
  return latest;
}
