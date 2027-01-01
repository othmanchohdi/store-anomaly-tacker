/**
 * What may be applied, and how. Pure: the routes and services call these
 * before any write, so the rules hold in one place.
 */
import type { ApprovalMode, FixAction, FixStatus, FixType, Risk } from "./types";

export const FIX_POLICY: Record<FixType, { risk: Risk; mode: ApprovalMode; scopes: string[]; label: string }> = {
  app_pixel_reconnect: { risk: "low", mode: "one_click", scopes: ["write_pixels"], label: "Reconnect app pixel" },
  product_status_restore: { risk: "medium", mode: "per_change", scopes: ["write_products"], label: "Product status" },
  theme_rollback: { risk: "medium", mode: "preview_then_publish", scopes: ["write_themes"], label: "Theme rollback" },
  ad_platform_setting: { risk: "low", mode: "manual", scopes: [], label: "Ad platform setting" },
  checkout_manual: { risk: "high", mode: "manual", scopes: [], label: "Checkout" },
};

/** Days an applied fix can still be rolled back. TODO(open decision): roadmap proposes 90. */
export const ROLLBACK_WINDOW_DAYS = 90;

/** Anything that touches checkout is never automated, whatever its type says. */
export function touchesCheckout(p: { type: FixType; target: Record<string, unknown>; proposed: Record<string, unknown> }): boolean {
  if (p.type === "checkout_manual") return true;
  const text = JSON.stringify({ t: p.target, p: p.proposed }).toLowerCase();
  return /checkout/.test(text);
}

export function isAutomatable(p: { type: FixType; target: Record<string, unknown>; proposed: Record<string, unknown> }): boolean {
  return FIX_POLICY[p.type].mode !== "manual" && !touchesCheckout(p);
}

/** Global and per-store switches; both must be on for any write. */
export function fixesEnabled(env: { FIXES_ENABLED?: string }, shop: { fixesEnabled: boolean }): boolean {
  return env.FIXES_ENABLED === "true" && shop.fixesEnabled === true;
}

export function missingScopes(type: FixType, granted: string | null | undefined): string[] {
  const have = new Set((granted ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  // write_X implies read_X, never the other way round.
  return FIX_POLICY[type].scopes.filter((s) => !have.has(s));
}

/** Allowed transitions. Anything not listed is refused. */
const TRANSITIONS: Record<FixStatus, Partial<Record<FixAction, FixStatus>>> = {
  proposed: { approve: "applied", approve_preview: "preview_ready", dismiss: "dismissed", mark_done: "done_by_merchant", fail: "failed" },
  preview_ready: { approve_publish: "applied", dismiss: "dismissed", fail: "failed" },
  applied: { rollback: "rolled_back", fail: "failed" },
  failed: { approve: "applied", approve_preview: "preview_ready", dismiss: "dismissed" },
  rolled_back: {},
  dismissed: {},
  done_by_merchant: {},
};

export type Decision = { ok: true; next: FixStatus } | { ok: false; reason: string };

export interface DecideInput {
  fix: { type: FixType; status: FixStatus; target: Record<string, unknown>; proposed: Record<string, unknown>; appliedAt: Date | null };
  action: FixAction;
  enabled: boolean;
  /** The merchant ticked the confirmation for this exact change. */
  confirmed: boolean;
  grantedScopes: string | null | undefined;
  now: Date;
}

export function decide(i: DecideInput): Decision {
  const { fix, action } = i;
  const next = TRANSITIONS[fix.status]?.[action];
  if (!next) return { ok: false, reason: `This fix can't be ${action.replace("_", " ")} from its current state.` };
  if (action === "dismiss" || action === "fail") return { ok: true, next };

  const policy = FIX_POLICY[fix.type];
  if (action === "mark_done") {
    return policy.mode === "manual" ? { ok: true, next } : { ok: false, reason: "Only manual fixes are marked as done by hand." };
  }
  // Every remaining action writes to the store.
  if (!isAutomatable(fix)) return { ok: false, reason: "Checkout and manual fixes are never applied by the app." };
  if (!i.enabled) return { ok: false, reason: "Approved fixes are turned off for this app." };
  if (!i.confirmed) return { ok: false, reason: "Confirm the change before approving it." };
  const missing = missingScopes(fix.type, i.grantedScopes);
  if (missing.length) return { ok: false, reason: `The app needs the ${missing.join(", ")} permission for this fix.` };

  if (action === "approve" && policy.mode === "preview_then_publish") return { ok: false, reason: "This fix needs a preview first." };
  if ((action === "approve_preview" || action === "approve_publish") && policy.mode !== "preview_then_publish") {
    return { ok: false, reason: "This fix has no preview step." };
  }
  if (action === "rollback") {
    if (!fix.appliedAt) return { ok: false, reason: "This fix was never applied." };
    const ageDays = (i.now.getTime() - fix.appliedAt.getTime()) / 86400_000;
    if (ageDays > ROLLBACK_WINDOW_DAYS) return { ok: false, reason: `Rollback is available for ${ROLLBACK_WINDOW_DAYS} days after a fix.` };
  }
  return { ok: true, next };
}

/**
 * Before applying, the store must still look the way it did when the fix
 * was proposed. Otherwise someone changed it meanwhile and the fix is stale.
 */
export function staleReason(expected: Record<string, unknown>, current: Record<string, unknown>): string | null {
  for (const [k, v] of Object.entries(expected)) {
    if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) {
      return `The store changed since this fix was suggested (${k} is now ${JSON.stringify(current[k] ?? null)}). Review it again.`;
    }
  }
  return null;
}
