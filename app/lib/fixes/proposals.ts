/**
 * Deterministic fix suggestions from a diagnosis. Pure. Nothing here writes:
 * a suggestion only becomes a change after the merchant approves it.
 */
import type { DiagnosisResult } from "../diagnosis/types";
import type { FixProposal } from "./types";

/** What the service looked up in the store when proposing. */
export interface ProposalContext {
  anomalyId: string;
  metricKey: string;
  /** Live theme now, and the theme that was live before the last publish in the window. */
  liveTheme: { id: string; name: string } | null;
  previousTheme: { id: string; name: string } | null;
  /** Whether Anomaly Tracker's own pixel is connected (null = unknown). */
  appPixelConnected: boolean | null;
  /** The storefront test product, when the product page step failed. */
  testProduct: { id: string; handle: string; title: string; status: string } | null;
  failedStep: string | null;
}

const AD_SOURCES: Record<string, string> = { meta: "Meta", tiktok: "TikTok", google_ads: "Google Ads", ga4: "GA4" };

export function proposeFixes(d: Pick<DiagnosisResult, "rootCause" | "evidence">, ctx: ProposalContext): FixProposal[] {
  const out: FixProposal[] = [];
  const codes = new Set(d.evidence.map((e) => e.code));
  const themeEvidence = [...codes].some((c) => c === "change:theme_published");

  // 1. Our own pixel is off (low risk, one click).
  if (d.rootCause === "tracking_break" && ctx.appPixelConnected === false) {
    out.push({
      type: "app_pixel_reconnect",
      title: "Reconnect the Anomaly Tracker pixel",
      description: "The app's own pixel is not connected, so funnel events stopped. Reconnecting it changes nothing else in the store.",
      target: { pixel: "anomaly-tracker" },
      proposed: { connected: true },
      expectedBefore: { connected: false },
      steps: ["After reconnecting, check Settings > Customer events in Shopify shows the app pixel as connected."],
      metricKey: ctx.metricKey,
      dedupeKey: `app_pixel_reconnect:${ctx.anomalyId}`,
    });
  }

  // 2. Storefront break after a theme publish: offer to republish the previous theme.
  if (d.rootCause === "storefront_break" && themeEvidence && ctx.previousTheme && ctx.liveTheme && ctx.previousTheme.id !== ctx.liveTheme.id) {
    out.push({
      type: "theme_rollback",
      title: `Republish "${ctx.previousTheme.name}"`,
      description: `"${ctx.liveTheme.name}" went live shortly before the drop. Preview "${ctx.previousTheme.name}" first; it goes live only after a second approval. "${ctx.liveTheme.name}" is kept, so this can be rolled back.`,
      target: { themeId: ctx.previousTheme.id, themeName: ctx.previousTheme.name },
      proposed: { liveThemeId: ctx.previousTheme.id },
      expectedBefore: { liveThemeId: ctx.liveTheme.id },
      steps: [
        "Open the preview and try the product page, add to cart and cart.",
        "Theme changes made since the previous theme went offline will not be on it; note them before publishing.",
      ],
      metricKey: ctx.metricKey,
      dedupeKey: `theme_rollback:${ctx.anomalyId}:${ctx.previousTheme.id}`,
    });
  }

  // 3. The test product is not active (product page step failed).
  if (ctx.failedStep === "product_page" && ctx.testProduct && ctx.testProduct.status !== "ACTIVE") {
    const p = ctx.testProduct;
    out.push({
      type: "product_status_restore",
      title: `Set "${p.title}" back to Active`,
      description: `The storefront test product is ${p.status.toLowerCase()}, so its page no longer loads. This changes only the product's status.`,
      target: { productId: p.id, handle: p.handle, title: p.title },
      proposed: { status: "ACTIVE" },
      expectedBefore: { status: p.status },
      steps: ["If the product was set to draft on purpose, choose another test product in Settings instead."],
      metricKey: ctx.metricKey,
      dedupeKey: `product_status_restore:${p.id}:${p.status}`,
    });
  }

  // 4. Ad platform tracking: steps only (connections are read-only).
  const adMatch = /^(pixel_health|platform_ratio):(meta|tiktok|google_ads|ga4)$/.exec(ctx.metricKey);
  if (d.rootCause === "tracking_break" && adMatch) {
    const name = AD_SOURCES[adMatch[2]];
    out.push({
      type: "ad_platform_setting",
      title: `Check the ${name} pixel setup`,
      description: `${name} reports fewer purchases than Shopify. The app's ${name} connection is read-only, so these steps are yours to do.`,
      target: { platform: adMatch[2] },
      proposed: {},
      expectedBefore: {},
      steps: [
        `In Shopify, open Settings > Customer events and check the ${name} app pixel is connected.`,
        `In ${name}, check the purchase event is still active and has fired in the last day.`,
        codes.has("consent_marketing_share")
          ? "Fewer visitors are allowing marketing cookies; check recent cookie banner changes."
          : "Check the purchase event's settings were not changed (deduplication, value, currency).",
      ],
      metricKey: ctx.metricKey,
      dedupeKey: `ad_platform_setting:${ctx.anomalyId}`,
    });
  }

  // 5. Checkout step failed: suggest, never apply.
  if (ctx.failedStep === "checkout_start") {
    out.push({
      type: "checkout_manual",
      title: "Check that checkout opens",
      description: "The storefront test could not reach checkout. The app never changes checkout; these steps are yours to do.",
      target: { area: "checkout" },
      proposed: {},
      expectedBefore: {},
      steps: [
        "Add a product to the cart yourself and press Checkout.",
        "In Shopify, open Settings > Checkout and check for recent changes or apps that customise checkout.",
        "Check Shopify's status page for checkout incidents.",
      ],
      metricKey: ctx.metricKey,
      dedupeKey: `checkout_manual:${ctx.anomalyId}`,
    });
  }
  return out;
}
