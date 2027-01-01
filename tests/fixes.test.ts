import { describe, expect, it } from "vitest";
import { decide, FIX_POLICY, fixesEnabled, isAutomatable, missingScopes, ROLLBACK_WINDOW_DAYS, staleReason, touchesCheckout } from "../app/lib/fixes/policy";
import { proposeFixes, type ProposalContext } from "../app/lib/fixes/proposals";
import { evaluateRecovery } from "../app/lib/fixes/recovery";
import { buttonsFor } from "../app/lib/fixes/view";
import type { EvidenceItem } from "../app/lib/diagnosis/types";
import type { FixAction, FixStatus, FixType } from "../app/lib/fixes/types";

const NOW = new Date("2027-01-20T12:00:00Z");
const ALL_SCOPES = "read_orders,write_pixels,read_customer_events,read_themes,write_themes,write_products";

function fix(type: FixType, status: FixStatus = "proposed", over: Partial<{ target: any; proposed: any; appliedAt: Date | null }> = {}) {
  return { type, status, target: over.target ?? {}, proposed: over.proposed ?? {}, appliedAt: over.appliedAt ?? null };
}

function run(type: FixType, action: FixAction, over: Partial<{ status: FixStatus; enabled: boolean; confirmed: boolean; scopes: string; appliedAt: Date; target: any }> = {}) {
  return decide({
    fix: fix(type, over.status ?? "proposed", { appliedAt: over.appliedAt ?? null, target: over.target }),
    action,
    enabled: over.enabled ?? true,
    confirmed: over.confirmed ?? true,
    grantedScopes: over.scopes ?? ALL_SCOPES,
    now: NOW,
  });
}

describe("fix policy", () => {
  it("needs both the app switch and the store switch", () => {
    expect(fixesEnabled({ FIXES_ENABLED: "true" }, { fixesEnabled: true })).toBe(true);
    expect(fixesEnabled({ FIXES_ENABLED: "true" }, { fixesEnabled: false })).toBe(false);
    expect(fixesEnabled({}, { fixesEnabled: true })).toBe(false);
  });

  it("applies a one-click fix only when enabled, confirmed and permitted", () => {
    expect(run("app_pixel_reconnect", "approve")).toEqual({ ok: true, next: "applied" });
    expect(run("app_pixel_reconnect", "approve", { enabled: false })).toMatchObject({ ok: false });
    expect(run("app_pixel_reconnect", "approve", { confirmed: false })).toMatchObject({ ok: false });
    const noScope = run("product_status_restore", "approve", { scopes: "read_orders" });
    expect(noScope).toMatchObject({ ok: false });
    expect((noScope as any).reason).toContain("write_products");
  });

  it("makes theme rollbacks go through a preview, then a second approval", () => {
    expect(run("theme_rollback", "approve")).toMatchObject({ ok: false });
    expect(run("theme_rollback", "approve_preview")).toEqual({ ok: true, next: "preview_ready" });
    expect(run("theme_rollback", "approve_publish")).toMatchObject({ ok: false }); // not from proposed
    expect(run("theme_rollback", "approve_publish", { status: "preview_ready" })).toEqual({ ok: true, next: "applied" });
    expect(run("app_pixel_reconnect", "approve_preview")).toMatchObject({ ok: false });
  });

  it("never applies checkout or manual fixes, even when enabled and confirmed", () => {
    expect(run("checkout_manual", "approve")).toMatchObject({ ok: false });
    expect(run("ad_platform_setting", "approve")).toMatchObject({ ok: false });
    expect(run("checkout_manual", "mark_done")).toEqual({ ok: true, next: "done_by_merchant" });
    expect(run("app_pixel_reconnect", "mark_done")).toMatchObject({ ok: false });
    // A theme fix whose target mentions checkout is treated as checkout.
    expect(touchesCheckout(fix("theme_rollback", "proposed", { target: { file: "layout/checkout.liquid" } }))).toBe(true);
    expect(isAutomatable(fix("theme_rollback", "proposed", { target: { file: "sections/checkout-banner.liquid" } }))).toBe(false);
    expect(run("theme_rollback", "approve_preview", { target: { themeName: "Checkout test" } })).toMatchObject({ ok: false });
  });

  it("limits rollbacks to applied fixes inside the window", () => {
    const applied = new Date(NOW.getTime() - 86400_000);
    expect(run("product_status_restore", "rollback", { status: "applied", appliedAt: applied })).toEqual({ ok: true, next: "rolled_back" });
    expect(run("product_status_restore", "rollback", { status: "proposed" })).toMatchObject({ ok: false });
    const old = new Date(NOW.getTime() - (ROLLBACK_WINDOW_DAYS + 1) * 86400_000);
    expect(run("product_status_restore", "rollback", { status: "applied", appliedAt: old })).toMatchObject({ ok: false });
    expect(run("product_status_restore", "rollback", { status: "rolled_back", appliedAt: applied })).toMatchObject({ ok: false });
  });

  it("lets anyone dismiss without a switch or confirmation, but not twice", () => {
    expect(run("theme_rollback", "dismiss", { enabled: false, confirmed: false })).toEqual({ ok: true, next: "dismissed" });
    expect(run("theme_rollback", "dismiss", { status: "dismissed" })).toMatchObject({ ok: false });
  });

  it("spots stale fixes", () => {
    expect(staleReason({ status: "DRAFT" }, { status: "DRAFT" })).toBeNull();
    expect(staleReason({ status: "DRAFT" }, { status: "ACTIVE" })).toContain("changed");
    expect(staleReason({ liveThemeId: "a" }, {})).toContain("null");
  });

  it("lists the scopes each fix needs", () => {
    expect(missingScopes("theme_rollback", "read_themes")).toEqual(["write_themes"]);
    expect(missingScopes("checkout_manual", "")).toEqual([]);
    expect(FIX_POLICY.app_pixel_reconnect.risk).toBe("low");
  });
});

const ev = (code: string, supports: EvidenceItem["supports"] = "storefront_break"): EvidenceItem => ({ code, supports, weight: 1, text: code });
const baseCtx: ProposalContext = {
  anomalyId: "a1",
  metricKey: "add_to_cart_rate",
  liveTheme: { id: "gid://shopify/OnlineStoreTheme/2", name: "New" },
  previousTheme: { id: "gid://shopify/OnlineStoreTheme/1", name: "Old" },
  appPixelConnected: true,
  testProduct: null,
  failedStep: null,
};

describe("fix suggestions", () => {
  it("offers a theme rollback after a publish that broke the store", () => {
    const [p] = proposeFixes({ rootCause: "storefront_break", evidence: [ev("change:theme_published")] }, baseCtx);
    expect(p.type).toBe("theme_rollback");
    expect(p.expectedBefore).toEqual({ liveThemeId: "gid://shopify/OnlineStoreTheme/2" });
    expect(p.proposed).toEqual({ liveThemeId: "gid://shopify/OnlineStoreTheme/1" });
  });

  it("does not offer a rollback without a publish in the evidence or without a previous theme", () => {
    expect(proposeFixes({ rootCause: "storefront_break", evidence: [] }, baseCtx)).toEqual([]);
    expect(proposeFixes({ rootCause: "storefront_break", evidence: [ev("change:theme_published")] }, { ...baseCtx, previousTheme: null })).toEqual([]);
  });

  it("offers a pixel reconnect only when the app pixel is off", () => {
    const off = proposeFixes({ rootCause: "tracking_break", evidence: [] }, { ...baseCtx, appPixelConnected: false });
    expect(off.map((p) => p.type)).toEqual(["app_pixel_reconnect"]);
    expect(proposeFixes({ rootCause: "tracking_break", evidence: [] }, { ...baseCtx, appPixelConnected: null })).toEqual([]);
  });

  it("restores a draft test product", () => {
    const [p] = proposeFixes(
      { rootCause: "storefront_break", evidence: [] },
      { ...baseCtx, failedStep: "product_page", testProduct: { id: "gid://shopify/Product/9", handle: "tee", title: "Tee", status: "DRAFT" } },
    );
    expect(p.type).toBe("product_status_restore");
    expect(p.expectedBefore).toEqual({ status: "DRAFT" });
    expect(p.dedupeKey).toBe("product_status_restore:gid://shopify/Product/9:DRAFT");
  });

  it("gives manual steps for ad platforms and checkout", () => {
    const ad = proposeFixes({ rootCause: "tracking_break", evidence: [ev("consent_marketing_share", "tracking_break")] }, { ...baseCtx, metricKey: "pixel_health:meta" });
    expect(ad[0].type).toBe("ad_platform_setting");
    expect(ad[0].steps.join(" ")).toContain("cookie banner");
    const co = proposeFixes({ rootCause: "storefront_break", evidence: [] }, { ...baseCtx, failedStep: "checkout_start" });
    expect(co[0].type).toBe("checkout_manual");
    expect(isAutomatable(co[0])).toBe(false);
  });
});

describe("recovery after a fix", () => {
  const appliedAt = new Date("2027-01-18T12:00:00Z");
  it("is recovered when the alert closed after the fix", () => {
    const r = evaluateRecovery({ appliedAt, now: NOW, anomaly: { status: "resolved", resolvedAt: new Date("2027-01-20T00:00:00Z") }, latest: null });
    expect(r.status).toBe("recovered");
    expect(r.note).toContain("36 hours");
  });
  it("is not recovered after 72 hours open", () => {
    expect(evaluateRecovery({ appliedAt: new Date("2027-01-16T12:00:00Z"), now: NOW, anomaly: { status: "open", resolvedAt: null }, latest: null }).status).toBe(
      "not_recovered",
    );
  });
  it("is pending meanwhile, and unknown without the alert", () => {
    expect(evaluateRecovery({ appliedAt, now: NOW, anomaly: { status: "open", resolvedAt: null }, latest: { status: "ok" } }).note).toContain("two days");
    expect(evaluateRecovery({ appliedAt, now: NOW, anomaly: null, latest: null }).status).toBe("unknown");
  });
  it("does not count an alert that closed before the fix", () => {
    const r = evaluateRecovery({ appliedAt, now: NOW, anomaly: { status: "resolved", resolvedAt: new Date("2027-01-17T00:00:00Z") }, latest: null });
    expect(r.status).toBe("pending");
  });
});

describe("fix buttons", () => {
  it("shows write buttons only when enabled", () => {
    expect(buttonsFor(fix("app_pixel_reconnect"), true).map((b) => b.action)).toEqual(["approve", "dismiss"]);
    expect(buttonsFor(fix("app_pixel_reconnect"), false).map((b) => b.action)).toEqual(["dismiss"]);
    expect(buttonsFor(fix("theme_rollback"), true)[0].action).toBe("approve_preview");
    expect(buttonsFor(fix("theme_rollback", "preview_ready"), true)[0].action).toBe("approve_publish");
    expect(buttonsFor(fix("checkout_manual"), true).map((b) => b.action)).toEqual(["mark_done", "dismiss"]);
    expect(buttonsFor(fix("product_status_restore", "applied"), true)).toEqual([
      { action: "rollback", label: "Roll back", primary: false, needsConfirm: true, tone: "critical" },
    ]);
    expect(buttonsFor(fix("product_status_restore", "applied"), false)).toEqual([]);
    expect(buttonsFor(fix("app_pixel_reconnect", "rolled_back"), true)).toEqual([]);
  });
});
