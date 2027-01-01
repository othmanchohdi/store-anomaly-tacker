/**
 * Phase 4-5 sign-in, read API data and phone alerts against a real PostgreSQL
 * database. Runs only when TEST_DATABASE_URL is set (see integration.db.test.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
if (url) {
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
}

run("client access (dashboard and phone)", () => {
  let prisma: typeof import("../app/db.server").default;
  let auth: typeof import("../app/services/client-auth.server");
  let data: typeof import("../app/services/client-data.server");
  let push: typeof import("../app/services/push.server");
  const domain = "client-access-test.myshopify.com";
  let shopId = "";
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ status: "ok", id: "t" }] }), { status: 200 }));

  const bearer = (token: string) => new Request("https://app.test/api/v1/overview", { headers: { Authorization: `Bearer ${token}` } });
  const cookie = (token: string) => new Request("https://app.test/dashboard", { headers: { Cookie: `sat_dash=${token}` } });

  beforeAll(async () => {
    prisma = (await import("../app/db.server")).default;
    auth = await import("../app/services/client-auth.server");
    data = await import("../app/services/client-data.server");
    push = await import("../app/services/push.server");
    vi.stubGlobal("fetch", fetchMock);
  });

  beforeEach(async () => {
    await prisma.shop.deleteMany({ where: { domain } });
    const shop = await prisma.shop.create({
      data: { domain, name: "Client Access", timezone: "America/New_York", ingestKey: "client-access-key-abcdefgh" },
    });
    shopId = shop.id;
    fetchMock.mockClear();
  });

  afterAll(async () => {
    await prisma?.shop.deleteMany({ where: { domain } });
    await prisma?.$disconnect();
    vi.unstubAllGlobals();
  });

  it("pairs a phone once, then authenticates its bearer token", async () => {
    const { code } = await auth.issueAccessCode(shopId, "mobile");
    const typed = code.toLowerCase().replace("-", " ");
    const paired = await auth.redeemAccessCode("mobile", typed, { label: "Test phone", platform: "ios" });
    expect(paired).not.toBeNull();
    expect(await auth.redeemAccessCode("mobile", code)).toBeNull(); // one-time

    const client = await auth.authenticateClient(bearer(paired!.token), "mobile");
    expect(client?.shop.id).toBe(shopId);
    // A phone token is not a dashboard cookie.
    expect(await auth.authenticateClient(cookie(paired!.token), "web")).toBeNull();
    const row = await prisma.clientSession.findFirstOrThrow({ where: { shopId } });
    expect(row.tokenHash).not.toContain(paired!.token);
  });

  it("refuses expired codes and the wrong kind of code", async () => {
    const past = new Date(Date.now() - 60 * 60_000);
    const { code } = await auth.issueAccessCode(shopId, "mobile", past);
    expect(await auth.redeemAccessCode("mobile", code)).toBeNull();
    const web = await auth.issueAccessCode(shopId, "web");
    expect(await auth.redeemAccessCode("mobile", web.code)).toBeNull();
    expect(await auth.redeemAccessCode("web", web.code)).not.toBeNull();
  });

  it("stops working after revoke and after uninstall", async () => {
    const a = await auth.redeemAccessCode("web", (await auth.issueAccessCode(shopId, "web")).code);
    const b = await auth.redeemAccessCode("mobile", (await auth.issueAccessCode(shopId, "mobile")).code);
    expect(await auth.revokeClientSession(shopId, a!.session.id)).toBe(true);
    expect(await auth.authenticateClient(cookie(a!.token), "web")).toBeNull();

    await prisma.shop.update({ where: { id: shopId }, data: { uninstalledAt: new Date() } });
    expect(await auth.authenticateClient(bearer(b!.token), "mobile")).toBeNull();
    const { code } = await auth.issueAccessCode(shopId, "mobile");
    expect(await auth.redeemAccessCode("mobile", code)).toBeNull();
  });

  it("serves the overview, a page of anomalies and daily numbers", async () => {
    const base = { shopId, severity: "critical", category: "storefront", likelyCause: "c", nextCheck: "n", date: "2027-01-20" };
    for (let i = 0; i < 3; i++) {
      await prisma.anomaly.create({
        data: { ...base, metricKey: `k${i}`, title: `A${i}`, detectedAt: new Date(Date.UTC(2027, 0, 20, i)) },
      });
    }
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    const o = await data.getOverview(shop);
    expect(o.counts).toEqual({ open: 3, openCritical: 3 });
    expect(o.open[0].title).toBe("A2");

    const p1 = await data.listAnomalies(shop, { status: "open", limit: 2 });
    expect(p1.items.map((a) => a.title)).toEqual(["A2", "A1"]);
    const p2 = await data.listAnomalies(shop, { status: "open", limit: 2, cursor: p1.nextCursor });
    expect(p2.items.map((a) => a.title)).toEqual(["A0"]);
    expect(p2.nextCursor).toBeNull();

    const other = await data.getAnomaly({ ...shop, id: "someone-else" }, p1.items[0].id);
    expect(other).toBeNull(); // scoped to the store

    const now = new Date("2027-01-20T17:00:00Z");
    await prisma.metricBucket.createMany({
      data: [
        { shopId, source: "shopify_pixel", metric: "sessions", date: "2027-01-20", hour: 9, value: 60 },
        { shopId, source: "shopify_pixel", metric: "sessions", date: "2027-01-20", hour: 10, value: 40 },
        { shopId, source: "shopify_orders", metric: "orders", date: "2027-01-20", hour: 10, value: 2 },
      ],
    });
    const m = await data.getDailyMetrics(shop, 3, now);
    expect(m.days.map((d) => d.date)).toEqual(["2027-01-18", "2027-01-19", "2027-01-20"]);
    expect(m.days[2]).toMatchObject({ sessions: 100, orders: 2, conversionRate: 0.02 });
    expect(m.days[0].sessions).toBeNull();
  });

  it("sends phone alerts only to paired phones with notifications on, and drops dead tokens", async () => {
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    const anomaly = await prisma.anomaly.create({
      data: { shopId, metricKey: "k", title: "T", severity: "critical", category: "storefront", likelyCause: "c", nextCheck: "n", date: "2027-01-20" },
    });
    expect(await push.deliverPush(shop, [anomaly])).toBeNull(); // no phone yet

    const on = await auth.redeemAccessCode("mobile", (await auth.issueAccessCode(shopId, "mobile")).code, {
      pushToken: "ExponentPushToken[onononononononon]",
    });
    const off = await auth.redeemAccessCode("mobile", (await auth.issueAccessCode(shopId, "mobile")).code, {
      pushToken: "ExponentPushToken[offoffoffoffoffo]",
    });
    await prisma.clientSession.update({ where: { id: off!.session.id }, data: { pushAlerts: false } });

    fetchMock.mockImplementationOnce(
      async () =>
        new Response(JSON.stringify({ data: [{ status: "error", message: "x", details: { error: "DeviceNotRegistered" } }] }), {
          status: 200,
        }),
    );
    const r = await push.deliverPush(shop, [anomaly]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.map((m: { to: string }) => m.to)).toEqual(["ExponentPushToken[onononononononon]"]);
    expect(r?.invalidTokens).toEqual(["ExponentPushToken[onononononononon]"]);
    const after = await prisma.clientSession.findUniqueOrThrow({ where: { id: on!.session.id } });
    expect(after.pushToken).toBeNull();
  });

  it("moves a push token to the newest session of the same phone", async () => {
    const token = "ExponentPushToken[samephonesamephone]";
    const first = await auth.redeemAccessCode("mobile", (await auth.issueAccessCode(shopId, "mobile")).code, { pushToken: token });
    const second = await auth.redeemAccessCode("mobile", (await auth.issueAccessCode(shopId, "mobile")).code, { pushToken: token });
    const a = await prisma.clientSession.findUniqueOrThrow({ where: { id: first!.session.id } });
    const b = await prisma.clientSession.findUniqueOrThrow({ where: { id: second!.session.id } });
    expect(a.pushToken).toBeNull();
    expect(b.pushToken).toBe(token);
  });
});
