/**
 * Plain-language alert text. Deterministic templates: every alert names one
 * likely cause and one next check (roadmap success criterion). Phase 2 adds
 * AI-written diagnoses on top; these stay as the fallback.
 */
import type { Category } from "./types";

export const SOURCE_LABELS: Record<string, string> = {
  shopify_pixel: "Shopify web pixel",
  shopify_orders: "Shopify orders",
  shopify_analytics: "Shopify analytics",
  ga4: "GA4",
  google_ads: "Google Ads",
  meta: "Meta",
  tiktok: "TikTok",
  search_console: "Search Console",
};

export const METRIC_LABELS: Record<string, string> = {
  add_to_cart_rate: "Add-to-cart rate",
  reached_checkout_rate: "Reached-checkout rate",
  conversion_rate: "Conversion rate",
};

export function pct(fraction: number): string {
  return `${Math.round(Math.abs(fraction) * 100)}%`;
}

export function signedPct(fraction: number): string {
  const n = Math.round(fraction * 100);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
}

export function funnelCopy(
  metricKey: "add_to_cart_rate" | "reached_checkout_rate" | "conversion_rate",
  category: Category,
  change: number,
  ordersChange: number | null,
  sessionsChange: number | null,
): { title: string; likelyCause: string; nextCheck: string } {
  const label = METRIC_LABELS[metricKey];
  const title = `${label} dropped ${pct(change)}`;
  const ordersText =
    ordersChange === null
      ? "Order data is not available for comparison."
      : Math.abs(ordersChange) < 0.005
        ? "Shopify orders match their baseline."
        : `Shopify orders are ${ordersChange < 0 ? "down" : "up"} ${pct(ordersChange)} against their baseline.`;

  if (category === "tracking") {
    return {
      title,
      likelyCause: `Likely cause: tracking issue. ${ordersText}`,
      nextCheck:
        metricKey === "add_to_cart_rate"
          ? "Next check: confirm add-to-cart events still fire, including from quick-add buttons and slide-out carts."
          : "Next check: confirm checkout-started events still fire, including from accelerated checkout buttons.",
    };
  }
  if (category === "traffic") {
    return {
      title,
      likelyCause: `Likely cause: traffic mix change. Sessions are up ${pct(sessionsChange ?? 0)} against the baseline while orders did not follow.`,
      nextCheck: "Next check: compare conversion by traffic source for the last 7 days.",
    };
  }
  // storefront
  const step =
    metricKey === "add_to_cart_rate"
      ? "add to cart on a product page"
      : metricKey === "reached_checkout_rate"
        ? "going from the cart to checkout"
        : "a full purchase from product page to checkout";
  return {
    title,
    likelyCause: `Likely cause: storefront break. ${ordersText}`,
    nextCheck: `Next check: review theme publishes and app changes in the last 24 hours, then test ${step}.`,
  };
}

export function pixelHealthCopy(
  platformLabel: string,
  change: number,
  ordersChange: number,
  platform: string,
): { title: string; likelyCause: string; nextCheck: string } {
  const where =
    platform === "shopify_pixel"
      ? "Check that Anomaly Tracker's app pixel is still connected under Settings > Customer events in Shopify."
      : `Confirm the ${platformLabel} tag fires on the order confirmation page.`;
  return {
    title: `${platformLabel} purchase events down ${pct(change)}, orders steady`,
    likelyCause: `Likely cause: tracking issue. Shopify orders are within ${pct(ordersChange)} of their baseline.`,
    nextCheck: `Next check: ${where.charAt(0).toLowerCase()}${where.slice(1)}`,
  };
}

export function ratioCopy(
  platformLabel: string,
  ratio: number,
  high: boolean,
): { title: string; likelyCause: string; nextCheck: string } {
  const r = ratio.toFixed(2);
  if (high) {
    return {
      title: `${platformLabel} reports ${r} purchases per Shopify order`,
      likelyCause:
        "Likely cause: duplicate tracking. The purchase event may fire twice, for example from both an app pixel and a theme snippet.",
      nextCheck: `Next check: look for a second ${platformLabel} tag or a duplicate purchase event on the order status page.`,
    };
  }
  return {
    title: `${platformLabel} reports only ${r} purchases per Shopify order`,
    likelyCause: `Likely cause: tracking gap. Fewer purchases reach ${platformLabel} than Shopify records.`,
    nextCheck: `Next check: confirm ${platformLabel} receives a purchase event for every completed checkout.`,
  };
}

export function sessionTrackingCopy(
  platformLabel: string,
  change: number,
  referenceLabel: string,
  referenceChange: number,
): { title: string; likelyCause: string; nextCheck: string } {
  return {
    title: `${platformLabel} sessions down ${pct(change)}, ${referenceLabel} steady`,
    likelyCause: `Likely cause: tracking issue. ${referenceLabel.charAt(0).toUpperCase()}${referenceLabel.slice(1)} ${
      Math.abs(referenceChange) < 0.005
        ? "match their baseline"
        : `are ${referenceChange < 0 ? "down only" : "up"} ${pct(referenceChange)} against their baseline`
    }, so visitors are still arriving.`,
    nextCheck: `Next check: confirm the ${platformLabel} tag still loads on every page, and that the cookie banner or consent mode has not changed.`,
  };
}

export function seoCopy(
  clicksChange: number,
  impressionsChange: number | null,
  impressionsSteadyBand: number,
): { title: string; likelyCause: string; nextCheck: string } {
  const title = `Organic search clicks down ${pct(clicksChange)}`;
  if (impressionsChange !== null && impressionsChange > -impressionsSteadyBand) {
    return {
      title,
      likelyCause: `Likely cause: rankings or search snippets. The store still appears in Google as often as usual (impressions ${signedPct(impressionsChange)}), but fewer people click.`,
      nextCheck:
        "Next check: in Search Console, compare average position and click-through rate by page for the last 7 days, and look for title or meta description changes.",
    };
  }
  return {
    title,
    likelyCause: `Likely cause: the store shows up in Google less often${impressionsChange === null ? "" : ` (impressions ${signedPct(impressionsChange)})`}, which points to indexing or a ranking loss.`,
    nextCheck:
      "Next check: in Search Console, open Pages and Sitemaps for new errors, then check recent theme or app changes for noindex tags, robots.txt changes or removed pages.",
  };
}
