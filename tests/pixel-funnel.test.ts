import { describe, expect, it } from "vitest";
import { createFunnel } from "../extensions/anomaly-pixel/src/funnel";

function setup(opts: { accept?: boolean[] } = {}) {
  const sent: any[] = [];
  const store = new Map<string, string>();
  const accept = [...(opts.accept ?? [])];
  const funnel = createFunnel({
    shop: "demo.myshopify.com",
    key: "k".repeat(24),
    send: async (body) => {
      const ok = accept.length ? accept.shift()! : true;
      if (ok) sent.push(JSON.parse(body));
      return ok;
    },
    storage: {
      getItem: async (k) => store.get(k) ?? null,
      setItem: async (k, v) => void store.set(k, v),
    },
  });
  return { funnel, sent, store };
}

const TS = "2027-01-01T22:40:00.000Z";

describe("app pixel funnel", () => {
  it("sends an add to cart at once, without waiting for a timer", async () => {
    const { funnel, sent } = setup();
    await funnel.once("cart", TS);
    expect(sent).toEqual([{ v: 1, shop: "demo.myshopify.com", key: "k".repeat(24), events: [{ type: "cart", ts: TS }] }]);
  });

  it("counts each step once per session and day", async () => {
    const { funnel, sent } = setup();
    await funnel.once("cart", TS);
    await funnel.once("cart", "2027-01-01T22:41:00.000Z");
    await funnel.once("checkout", TS);
    expect(sent.map((b) => b.events[0].type)).toEqual(["cart", "checkout"]);
    await funnel.once("cart", "2027-01-02T09:00:00.000Z");
    expect(sent).toHaveLength(3);
  });

  it("retries a step when the browser refused the beacon", async () => {
    const { funnel, sent, store } = setup({ accept: [false, true] });
    await funnel.once("cart", TS);
    expect(sent).toHaveLength(0);
    expect(store.has("sat_cart")).toBe(false);
    await funnel.once("cart", TS);
    expect(sent).toHaveLength(1);
    expect(store.get("sat_cart")).toBe("2027-01-01");
  });

  it("does not double count two events fired together", async () => {
    const { funnel, sent } = setup();
    await Promise.all([funnel.once("cart", TS), funnel.once("cart", TS)]);
    expect(sent).toHaveLength(1);
  });

  it("sends every purchase", async () => {
    const { funnel, sent } = setup();
    await funnel.purchase(TS);
    await funnel.purchase(TS);
    expect(sent.map((b) => b.events[0].type)).toEqual(["purchase", "purchase"]);
  });
});
