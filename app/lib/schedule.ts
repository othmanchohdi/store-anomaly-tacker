import { DAILY_CHECK_LOCAL_HOUR, type PlanEntitlements } from "./plans";
import { toLocalParts } from "./time";

/** Whether a store's checks should run now (hourly plans, or the daily Free check). */
export function isCheckDue(
  plan: Pick<PlanEntitlements, "checkFrequency">,
  lastCheckAt: Date | null,
  now: Date,
  timeZone: string,
): boolean {
  if (plan.checkFrequency === "hourly") {
    return !lastCheckAt || now.getTime() - lastCheckAt.getTime() >= 50 * 60_000;
  }
  const local = toLocalParts(now, timeZone);
  if (local.hour < DAILY_CHECK_LOCAL_HOUR) return false;
  if (!lastCheckAt) return true;
  return toLocalParts(lastCheckAt, timeZone).date < local.date;
}

/** Ad-platform data is refreshed at most this often. */
export const CONNECTION_SYNC_EVERY_MS = 3 * 3600_000;

export function isSyncDue(lastSyncAt: Date | null, now: Date): boolean {
  return !lastSyncAt || now.getTime() - lastSyncAt.getTime() >= CONNECTION_SYNC_EVERY_MS;
}
