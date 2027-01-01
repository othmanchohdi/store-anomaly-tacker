/**
 * End-to-end tests against a real PostgreSQL database.
 * Runs only when TEST_DATABASE_URL is set, for example:
 *   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/sat_test npm test
 * The database is reset with `prisma migrate reset` semantics by the test itself
 * (it deletes rows it created). Never point this at production.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, toLocalParts } from "../app/lib/time";

const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
if (url) {
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.RESEND_API_KEY = "test";
  process.env.ALERT_FROM_EMAIL = "alerts@example.com";
}

run("database integration", () => {
  let prisma: typeof import("../app/db.server").default;
  let ingestPixelEvents: typeof import("../app/services/pixel.server").ingestPixelEvents;
  let runChecksForShop: typeof import("../app/services/checks.server").runChecksForShop;
  let incrementBuckets: typeof import("../app/services/buckets.server").incrementBuckets;
  let replaceBuckets: typeof import("../app/services/buckets.server").replaceBuckets;
  const domain = "integration-test.myshopify.com";
  const key = "integration-key-abcdefghijklmnop";
  let shopId = "";
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

  beforeAll(async () => {
    prisma = (await import("../app/db.server")).default;
    ({ ingestPixelEvents } = await import("../app/services/pixel.server"));
    ({ runChecksForShop } = await import("../app/services/checks.server"));
    ({ incrementBuckets, replaceBuckets } = await import("../app/services/buckets.server"));
    vi.stubGlobal("fetch", fetchMock);
  });

  beforeEach(async () => {
    await prisma.shop.deleteMany({ where: { domain } });
    const shop = await prisma.shop.create({
      data: { domain, name: "Integration", email: "owner@example.com", timezone: "America/New_York", ingestKey: key, plan: "STARTER" },
    });
    shopId = shop.id;
    fetchMock.mockClear();
  });

  afterAll(async () => {
    await prisma?.shop.deleteMany({ where: { domain } });
    await prisma?.$disconnect();
    vi.unstubAllGlobals();
  });

  it("ingests pixel events into local-time hourly buckets and sets coverage", async () => {
    const now = new Date("2027-01-20T15:10:00Z"); // 10:10 in New York
    const res = await ingestPixelEvents(
      {
        shop: domain,
        key,
        events: [
          { metric: "sessions", at: now },
          { metric: "sessions", at: now },
          { metric: "sessions_with_cart_additions", at: now },
        ],
      },
      now,
    );
    expect(res).toBe("ok");
    const rows = await prisma.metricBucket.findMany({ where: { shopId }, orderBy: { metric: "asc" } });
    expect(rows.map((r) => [r.metric, r.date, r.hour, r.value])).toEqual([
      ["sessions", "2027-01-20", 10, 2],
      ["sessions_with_cart_additions", "2027-01-20", 10, 1],
    ]);
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    expect(shop.pixelCoverageFrom).toBe("2027-01-21");
    expect(await ingestPixelEvents({ shop: domain, key: "wrong-key-abcdefghijk", events: [{ metric: "sessions", at: now }] }, now)).toBe("bad_key");
  });

  it("runs checks end to end: opens, emails once, updates, then resolves", async () => {
    const now = new Date("2027-01-20T17:30:00Z"); // 12:30 local, hourly plan -> through hour 11
    const today = toLocalParts(now, "America/New_York").date;
    const history = 30;
    const start = addDays(today, -history);
    await prisma.shop.update({
      where: { id: shopId },
      data: { pixelCoverageFrom: start, ordersCoverageFrom: start, webPixelId: "gid://shopify/WebPixel/1" },
    });

    const seedDay = async (date: string, atcPerHour: number, ordersPerHour: number) => {
      const rows = [];
      for (let h = 0; h < 24; h++) {
        rows.push({ source: "shopify_pixel", metric: "sessions", date, hour: h, value: 100 });
        rows.push({ source: "shopify_pixel", metric: "sessions_with_cart_additions", date, hour: h, value: atcPerHour });
        rows.push({ source: "shopify_pixel", metric: "sessions_reached_checkout", date, hour: h, value: 4 });
        rows.push({ source: "shopify_orders", metric: "orders", date, hour: h, value: ordersPerHour });
      }
      await incrementBuckets(shopId, rows);
    };
    for (let i = history; i >= 1; i--) await seedDay(addDays(today, -i), 10, 2);
    await seedDay(today, 6, 2); // add-to-cart rate -40%, orders steady -> tracking

    const first = await runChecksForShop(shopId, "manual", now);
    expect(first.created).toBe(1);
    expect(first.notified).toBe(1);
    const open = await prisma.anomaly.findMany({ where: { shopId, status: "open" } });
    expect(open).toHaveLength(1);
    expect(open[0].metricKey).toBe("add_to_cart_rate");
    expect(open[0].category).toBe("tracking");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("https://api.resend.com/emails");
    expect(JSON.parse(String(init.body)).to).toEqual(["owner@example.com"]);

    // An hour later the breach continues: same anomaly updated, no second email.
    const second = await runChecksForShop(shopId, "cron", new Date(now.getTime() + 3600_000));
    expect(second.created).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Today recovers, then tomorrow is fine too -> resolved after 2 OK days.
    await replaceBuckets(shopId, "shopify_pixel", [today], [], ["sessions_with_cart_additions"]);
    await incrementBuckets(
      shopId,
      Array.from({ length: 24 }, (_, h) => ({ source: "shopify_pixel", metric: "sessions_with_cart_additions", date: today, hour: h, value: 10 })),
    );
    await runChecksForShop(shopId, "cron", new Date(now.getTime() + 2 * 3600_000));
    let a = await prisma.anomaly.findFirstOrThrow({ where: { shopId } });
    expect(a.status).toBe("open");
    expect(a.okStreak).toBe(1);

    await seedDay(addDays(today, 1), 10, 2);
    await runChecksForShop(shopId, "cron", new Date(now.getTime() + 24 * 3600_000));
    a = await prisma.anomaly.findFirstOrThrow({ where: { shopId } });
    expect(a.status).toBe("resolved");

    const runs = await prisma.checkRun.count({ where: { shopId, error: null } });
    expect(runs).toBe(4);
  });

  it("skips the rules for a store below the minimum traffic", async () => {
    const now = new Date("2027-01-20T17:30:00Z");
    const today = toLocalParts(now, "America/New_York").date;
    await prisma.shop.update({ where: { id: shopId }, data: { pixelCoverageFrom: addDays(today, -30), ordersCoverageFrom: addDays(today, -30) } });
    await incrementBuckets(shopId, [{ source: "shopify_pixel", metric: "sessions", date: today, hour: 1, value: 20 }]);
    const s = await runChecksForShop(shopId, "manual", now);
    expect(s.created).toBe(0);
    expect(s.evaluations.find((e) => e.metricKey === "add_to_cart_rate")?.skipReason).toBe("low_traffic");
  });
});
