import { describe, expect, it } from "vitest";
import {
  parseGa4Properties,
  parseGa4Report,
  parseGoogleAdsCustomers,
  parseGoogleAdsStream,
  parseMetaPixelStats,
  parseTikTokReport,
} from "../app/lib/connectors/parsers";
import { parsePixelPayload } from "../app/lib/pixel-payload";
import { buildAlertEmail, buildSlackMessage, isSlackWebhookUrl } from "../app/lib/alert-message";
import { parseSessionsTable } from "../app/lib/shopifyql";
import { isCheckDue } from "../app/lib/schedule";
import { PLANS, planFromBillingName } from "../app/lib/plans";

describe("ad platform parsers", () => {
  it("parses a GA4 report", () => {
    const rows = parseGa4Report({
      rows: [
        { dimensionValues: [{ value: "20270119" }, { value: "purchase" }], metricValues: [{ value: "176" }] },
        { dimensionValues: [{ value: "20270119" }, { value: "add_to_cart" }], metricValues: [{ value: "1198" }] },
        { dimensionValues: [{ value: "20270119" }, { value: "page_view" }], metricValues: [{ value: "9" }] },
      ],
    });
    expect(rows).toEqual([
      { date: "2027-01-19", hour: 0, metric: "purchase", value: 176 },
      { date: "2027-01-19", hour: 0, metric: "add_to_cart", value: 1198 },
    ]);
    expect(parseGa4Report({})).toEqual([]);
  });

  it("lists GA4 properties", () => {
    expect(
      parseGa4Properties({
        accountSummaries: [
          { displayName: "Brand", propertySummaries: [{ property: "properties/123", displayName: "Store" }] },
        ],
      }),
    ).toEqual([{ id: "123", name: "Store (Brand)" }]);
  });

  it("sums Google Ads conversions by category and date", () => {
    const rows = parseGoogleAdsStream([
      {
        results: [
          { segments: { date: "2027-01-19", conversionActionCategory: "PURCHASE" }, metrics: { conversions: 100.4 } },
          { segments: { date: "2027-01-19", conversionActionCategory: "PURCHASE" }, metrics: { conversions: 67.6 } },
          { segments: { date: "2027-01-19", conversionActionCategory: "PAGE_VIEW" }, metrics: { conversions: 5 } },
        ],
      },
    ]);
    expect(rows).toEqual([{ date: "2027-01-19", hour: 0, metric: "purchase", value: 168 }]);
    expect(parseGoogleAdsCustomers({ resourceNames: ["customers/1234567890"] })[0]).toEqual({
      id: "1234567890",
      name: "Google Ads 123-456-7890",
    });
  });

  it("maps Meta pixel hourly stats to the store's local date", () => {
    const rows = parseMetaPixelStats(
      {
        data: [
          {
            start_time: "2027-01-20T04:00:00+0000",
            data: [
              { value: "Purchase", count: 3 },
              { value: "PageView", count: 400 },
            ],
          },
          { start_time: "2027-01-20T05:00:00+0000", data: [{ value: "Purchase", count: 2 }] },
        ],
      },
      "America/New_York",
    );
    expect(rows).toEqual([
      { date: "2027-01-19", hour: 23, metric: "purchase", value: 3 },
      { date: "2027-01-20", hour: 0, metric: "purchase", value: 2 },
    ]);
  });

  it("parses TikTok reports and surfaces API errors", () => {
    const rows = parseTikTokReport({
      code: 0,
      data: { list: [{ dimensions: { stat_time_day: "2027-01-19 00:00:00" }, metrics: { complete_payment: "41" } }] },
    });
    expect(rows).toEqual([{ date: "2027-01-19", hour: 0, metric: "purchase", value: 41 }]);
    expect(() => parseTikTokReport({ code: 40001, message: "no permission" })).toThrow(/40001/);
  });

  it("parses ShopifyQL sessions tables in object or array form", () => {
    const columns = [{ name: "hour" }, { name: "sessions" }, { name: "sessions_with_cart_additions" }];
    expect(
      parseSessionsTable({ columns, rows: [{ hour: "2027-01-19T13:00:00", sessions: "120", sessions_with_cart_additions: 12 }] }),
    ).toEqual([
      { metric: "sessions", date: "2027-01-19", hour: 13, value: 120 },
      { metric: "sessions_with_cart_additions", date: "2027-01-19", hour: 13, value: 12 },
    ]);
    expect(parseSessionsTable({ columns, rows: [["2027-01-19 02:00:00", 5, 0]] })).toEqual([
      { metric: "sessions", date: "2027-01-19", hour: 2, value: 5 },
    ]);
  });
});

describe("pixel payload", () => {
  const now = new Date("2027-01-20T12:00:00Z");
  const good = {
    shop: "Example-Store.myshopify.com",
    key: "k".repeat(32),
    events: [
      { type: "session", ts: "2027-01-20T11:59:00Z" },
      { type: "cart", ts: "2027-01-20T11:59:30Z" },
      { type: "bogus", ts: "2027-01-20T11:59:30Z" },
      { type: "purchase", ts: "1999-01-01T00:00:00Z" },
    ],
  };

  it("accepts known events, lowercases the shop and clamps bad times", () => {
    const p = parsePixelPayload(JSON.stringify(good), now)!;
    expect(p.shop).toBe("example-store.myshopify.com");
    expect(p.events.map((e) => e.metric)).toEqual(["sessions", "sessions_with_cart_additions", "checkout_completed"]);
    expect(p.events[2].at.toISOString()).toBe(now.toISOString());
  });

  it("rejects bad shops, short keys and junk", () => {
    expect(parsePixelPayload(JSON.stringify({ ...good, shop: "evil.com" }), now)).toBeNull();
    expect(parsePixelPayload(JSON.stringify({ ...good, key: "short" }), now)).toBeNull();
    expect(parsePixelPayload("not json", now)).toBeNull();
    expect(parsePixelPayload("x".repeat(30000), now)).toBeNull();
  });

  it("caps events per request", () => {
    const many = { ...good, events: Array.from({ length: 200 }, () => ({ type: "session" })) };
    expect(parsePixelPayload(JSON.stringify(many), now)!.events).toHaveLength(50);
  });
});

describe("alert messages", () => {
  const ctx = { shopName: "Example", shopDomain: "example.myshopify.com", appUrl: "https://admin.shopify.com/x" };
  const item = {
    title: "Add-to-cart rate dropped 27%",
    severity: "critical",
    category: "storefront",
    likelyCause: "Likely cause: storefront break. <script>",
    nextCheck: "Next check: review theme publishes.",
    change: -0.27,
  };

  it("builds an email with a clear subject and escaped HTML", () => {
    const m = buildAlertEmail(ctx, [item]);
    expect(m.subject).toBe("[Critical] Add-to-cart rate dropped 27% · Example");
    expect(m.text).toContain("Critical: Add-to-cart rate dropped 27% (−27%)");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).not.toContain("<script>");
    expect(buildAlertEmail(ctx, [item, { ...item, category: "tracking" }]).subject).toBe("2 new anomalies on Example");
  });

  it("builds a Slack message and only accepts Slack webhook URLs", () => {
    const s = buildSlackMessage(ctx, [item]);
    expect(s.blocks.length).toBe(3);
    expect(isSlackWebhookUrl("https://hooks.slack.com/services/T/B/X")).toBe(true);
    expect(isSlackWebhookUrl("https://evil.example/services/x")).toBe(false);
    expect(isSlackWebhookUrl("http://hooks.slack.com/services/x")).toBe(false);
  });
});

describe("schedule and plans", () => {
  it("runs hourly plans about every hour", () => {
    const now = new Date("2027-01-20T12:00:00Z");
    expect(isCheckDue(PLANS.STARTER, null, now, "UTC")).toBe(true);
    expect(isCheckDue(PLANS.STARTER, new Date("2027-01-20T11:30:00Z"), now, "UTC")).toBe(false);
    expect(isCheckDue(PLANS.STARTER, new Date("2027-01-20T11:05:00Z"), now, "UTC")).toBe(true);
  });

  it("runs the Free plan once a day after 6:00 local time", () => {
    const tz = "America/New_York";
    expect(isCheckDue(PLANS.FREE, null, new Date("2027-01-20T10:00:00Z"), tz)).toBe(false); // 05:00 local
    expect(isCheckDue(PLANS.FREE, null, new Date("2027-01-20T11:30:00Z"), tz)).toBe(true); // 06:30 local
    expect(isCheckDue(PLANS.FREE, new Date("2027-01-20T11:30:00Z"), new Date("2027-01-20T20:00:00Z"), tz)).toBe(false);
    expect(isCheckDue(PLANS.FREE, new Date("2027-01-20T11:30:00Z"), new Date("2027-01-21T12:00:00Z"), tz)).toBe(true);
  });

  it("maps billing names to plans", () => {
    expect(planFromBillingName("Growth")).toBe("GROWTH");
    expect(planFromBillingName(undefined)).toBe("FREE");
    expect(PLANS.FREE.maxAdAccounts).toBe(1);
    expect(PLANS.AGENCY.maxAdAccounts).toBe(Infinity);
  });
});
