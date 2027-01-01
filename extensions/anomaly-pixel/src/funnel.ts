/**
 * Funnel counting for the app pixel, kept free of Shopify imports so it can be
 * unit tested (tests/pixel-funnel.test.ts).
 *
 * Every event is sent at once with sendBeacon. An add to cart often reloads the
 * page or opens /cart, which tears the pixel sandbox down; an event waiting in
 * a timer was lost then. The per-session flag is written only after the browser
 * accepted the beacon, so a lost send is retried on the next matching event.
 */
export type Kind = "session" | "cart" | "checkout" | "purchase" | "consent_m";

export interface FunnelDeps {
  shop: string;
  key: string;
  /** Resolves true when the browser queued the request. */
  send: (body: string) => Promise<boolean>;
  storage: {
    getItem: (k: string) => Promise<string | null>;
    setItem: (k: string, v: string) => Promise<void>;
  };
}

export function createFunnel({ shop, key, send, storage }: FunnelDeps) {
  const inFlight = new Set<string>();

  const post = async (type: Kind, ts: string): Promise<boolean> => {
    try {
      return await send(JSON.stringify({ v: 1, shop, key, events: [{ type, ts }] }));
    } catch {
      return false;
    }
  };

  /** Count a step once per browser session and local day. */
  const once = async (step: Exclude<Kind, "purchase">, ts: string): Promise<void> => {
    const day = ts.slice(0, 10);
    const flag = `sat_${step}`;
    let seen: string | null = null;
    try {
      seen = await storage.getItem(flag);
    } catch {
      // Storage blocked: count anyway (may overcount slightly).
    }
    if (seen === day || inFlight.has(flag)) return;
    inFlight.add(flag);
    try {
      if (await post(step, ts)) {
        try {
          await storage.setItem(flag, day);
        } catch {
          // Storage blocked: the next event may count again.
        }
      }
    } finally {
      inFlight.delete(flag);
    }
  };

  /** Every completed checkout counts. */
  const purchase = async (ts: string): Promise<void> => {
    await post("purchase", ts);
  };

  return { once, purchase };
}
