/** Labels and the buttons each fix shows. Pure. */
import { FIX_POLICY, isAutomatable } from "./policy";
import type { FixAction, FixStatus, FixType, RecoveryStatus } from "./types";

export const STATUS_LABELS: Record<FixStatus, string> = {
  proposed: "Suggested",
  preview_ready: "Preview ready",
  applied: "Applied",
  rolled_back: "Rolled back",
  failed: "Failed",
  dismissed: "Dismissed",
  done_by_merchant: "Done by you",
};

export const RECOVERY_LABELS: Record<RecoveryStatus, string> = {
  pending: "Watching the metric",
  recovered: "Metric recovered",
  not_recovered: "Not recovered",
  unknown: "Recovery unknown",
};

export const RISK_LABELS = { low: "Low risk", medium: "Medium risk", high: "High risk" } as const;

export interface ButtonSpec {
  action: FixAction;
  label: string;
  primary: boolean;
  /** The merchant must tick a confirmation first. */
  needsConfirm: boolean;
  tone?: "critical";
}

/** Which buttons a fix offers in its current state. Writes only when enabled. */
export function buttonsFor(
  fix: { type: FixType; status: FixStatus; target: Record<string, unknown>; proposed: Record<string, unknown> },
  enabled: boolean,
): ButtonSpec[] {
  const mode = FIX_POLICY[fix.type].mode;
  const auto = isAutomatable(fix);
  const out: ButtonSpec[] = [];
  if (fix.status === "proposed" || fix.status === "failed") {
    if (!auto) out.push({ action: "mark_done", label: "I've done this", primary: true, needsConfirm: false });
    else if (enabled && mode === "preview_then_publish") out.push({ action: "approve_preview", label: "Approve preview", primary: true, needsConfirm: true });
    else if (enabled) out.push({ action: "approve", label: mode === "one_click" ? "Approve and apply" : "Approve this change", primary: true, needsConfirm: true });
    out.push({ action: "dismiss", label: "Dismiss", primary: false, needsConfirm: false });
  } else if (fix.status === "preview_ready") {
    if (enabled) out.push({ action: "approve_publish", label: "Publish", primary: true, needsConfirm: true });
    out.push({ action: "dismiss", label: "Dismiss", primary: false, needsConfirm: false });
  } else if (fix.status === "applied" && enabled) {
    out.push({ action: "rollback", label: "Roll back", primary: false, needsConfirm: true, tone: "critical" });
  }
  return out;
}

export const FIX_ACTIONS: FixAction[] = ["approve", "approve_preview", "approve_publish", "rollback", "dismiss", "mark_done"];
