/**
 * Phase 3: fixes. Suggested fixes become changes only after the merchant
 * approves them. Every applied change keeps its before-state and a rollback.
 * Checkout is never changed automatically.
 */
export type FixType =
  | "app_pixel_reconnect" // reconnect Anomaly Tracker's own web pixel
  | "theme_rollback" // republish the theme that was live before the drop
  | "product_status_restore" // set the storefront test product back to Active
  | "ad_platform_setting" // pixel or tag setting on an ad platform: steps only for now
  | "checkout_manual"; // checkout fixes: always manual

export type Risk = "low" | "medium" | "high";

/**
 * How a fix is approved (roadmap table):
 * - one_click: low risk, one approval applies it
 * - per_change: approval of the exact before and after
 * - preview_then_publish: a preview first, then a second approval to go live
 * - manual: the app suggests steps; the merchant makes the change
 */
export type ApprovalMode = "one_click" | "per_change" | "preview_then_publish" | "manual";

export type FixStatus =
  | "proposed"
  | "preview_ready"
  | "applied"
  | "rolled_back"
  | "failed"
  | "dismissed"
  | "done_by_merchant";

export type FixAction =
  | "approve" // one_click / per_change: apply now
  | "approve_preview" // preview_then_publish: step 1
  | "approve_publish" // preview_then_publish: step 2
  | "rollback"
  | "dismiss"
  | "mark_done" // manual fixes: the merchant made the change
  | "fail";

export interface FixProposal {
  type: FixType;
  title: string;
  description: string;
  /** What the fix acts on, e.g. { productId, handle } or { themeId }. */
  target: Record<string, unknown>;
  /** The state the fix will set. */
  proposed: Record<string, unknown>;
  /** The state seen when proposing; re-checked before applying. */
  expectedBefore: Record<string, unknown>;
  /** Steps for manual fixes, or what the merchant should check after. */
  steps: string[];
  /** Alert metric the fix is meant to bring back, for recovery tracking. */
  metricKey: string | null;
  /** Stable key so the same suggestion is not created twice. */
  dedupeKey: string;
}

export type RecoveryStatus = "pending" | "recovered" | "not_recovered" | "unknown";
