import { register } from "@shopify/web-pixels-extension";
import { createFunnel } from "./funnel";

/**
 * Counts, per browser session and per local day:
 *   session  - first page view
 *   cart     - first add to cart
 *   checkout - first checkout start
 *   purchase - every completed checkout
 *   consent_m - first page view of a session where the visitor allows
 *               marketing cookies (Phase 2 consent signal; no identifiers)
 * Each event is sent at once with sendBeacon (see funnel.ts). No customer
 * data, product data or identifiers leave the browser.
 */
register(({ analytics, browser, settings, init }) => {
  const endpoint = settings.endpoint as string;
  const key = settings.ingestKey as string;
  const shop = settings.shop as string;
  if (!endpoint || !key || !shop) return;

  const funnel = createFunnel({
    shop,
    key,
    send: (body) => browser.sendBeacon(endpoint, body),
    storage: browser.sessionStorage,
  });

  const marketingAllowed = (): boolean => {
    try {
      return !!(init as any)?.customerPrivacy?.marketingAllowed;
    } catch {
      return false;
    }
  };

  analytics.subscribe("page_viewed", (event) => {
    void funnel.once("session", event.timestamp);
    if (marketingAllowed()) void funnel.once("consent_m", event.timestamp);
  });
  analytics.subscribe("product_added_to_cart", (event) => void funnel.once("cart", event.timestamp));
  analytics.subscribe("checkout_started", (event) => void funnel.once("checkout", event.timestamp));
  analytics.subscribe("checkout_completed", (event) => void funnel.purchase(event.timestamp));
});
