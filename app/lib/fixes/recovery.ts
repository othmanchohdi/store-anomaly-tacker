/**
 * Metric recovery after a fix. Pure. A fix "worked" when the alert it was
 * meant to fix closed (the Phase 1 rule's two consecutive OK days) after the
 * fix was applied.
 */
import type { RecoveryStatus } from "./types";

/** Hours after applying before an alert that is still open counts as "not recovered". */
export const RECOVERY_WINDOW_HOURS = 72;

export interface RecoveryInput {
  appliedAt: Date;
  now: Date;
  anomaly: { status: string; resolvedAt: Date | null } | null;
  /** Latest evaluation of the fix's metric, from the last check. */
  latest: { status: string; change?: number | null } | null;
}

export function evaluateRecovery(i: RecoveryInput): { status: RecoveryStatus; note: string } {
  if (!i.anomaly) return { status: "unknown", note: "The alert this fix was for no longer exists." };
  if (i.anomaly.status === "resolved" && i.anomaly.resolvedAt && i.anomaly.resolvedAt >= i.appliedAt) {
    const h = Math.round((i.anomaly.resolvedAt.getTime() - i.appliedAt.getTime()) / 3600_000);
    return { status: "recovered", note: `The metric recovered and the alert closed ${h} hours after the fix.` };
  }
  const hours = (i.now.getTime() - i.appliedAt.getTime()) / 3600_000;
  if (hours >= RECOVERY_WINDOW_HOURS) {
    return { status: "not_recovered", note: `The alert is still open ${Math.round(hours)} hours after the fix. Consider rolling it back.` };
  }
  if (i.latest?.status === "ok") return { status: "pending", note: "The metric is back within the rule; the alert closes after two days in a row." };
  return { status: "pending", note: "Waiting for new data after the fix." };
}
