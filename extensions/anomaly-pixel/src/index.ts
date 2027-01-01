import { register } from "@shopify/web-pixels-extension";

/**
 * Counts, per browser session and per local day:
 *   session  - first page view
 *   cart     - first add to cart
 *   checkout - first checkout start
 *   purchase - every completed checkout
 *   consent_m - first page view of a session where the visitor allows
 *               marketing cookies (Phase 2 consent signal; no identifiers)
 * Events are queued and sent in small batches with sendBeacon. No customer
 * data, product data or identifiers leave the browser.
 */
register(({ analytics, browser, settings, init }) => {
  const endpoint = settings.endpoint as string;
  const key = settings.ingestKey as string;
  const shop = settings.shop as string;
  if (!endpoint || !key || !shop) return;

  type Kind = "session" | "cart" | "checkout" | "purchase" | "consent_m";
  let queue: { type: Kind; ts: string }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = async () => {
    timer = null;
    if (queue.length === 0) return;
    const events = queue.splice(0, 50);
    const body = JSON.stringify({ v: 1, shop, key, events });
    try {
      await browser.sendBeacon(endpoint, body);
    } catch {
      // Dropped on network errors; the checks tolerate small gaps.
    }
    if (queue.length) timer = setTimeout(flush, 0);
  };

  const push = (type: Kind, ts: string) => {
    queue.push({ type, ts });
    if (type === "purchase" || queue.length >= 20) {
      void flush();
    } else if (!timer) {
      timer = setTimeout(flush, 3000);
    }
  };

  // One flag per session and step, reset when the local day changes.
  const once = async (step: Exclude<Kind, "purchase">, ts: string) => {
    const day = ts.slice(0, 10);
    const flag = `sat_${step}`;
    try {
      if ((await browser.sessionStorage.getItem(flag)) === day) return;
      await browser.sessionStorage.setItem(flag, day);
    } catch {
      // Storage blocked: count anyway (may overcount slightly).
    }
    push(step, ts);
  };

  const marketingAllowed = (): boolean => {
    try {
      return !!(init as any)?.customerPrivacy?.marketingAllowed;
    } catch {
      return false;
    }
  };

  analytics.subscribe("page_viewed", (event) => {
    void once("session", event.timestamp);
    if (marketingAllowed()) void once("consent_m", event.timestamp);
  });
  analytics.subscribe("product_added_to_cart", (event) => void once("cart", event.timestamp));
  analytics.subscribe("checkout_started", (event) => void once("checkout", event.timestamp));
  analytics.subscribe("checkout_completed", (event) => push("purchase", event.timestamp));
});
