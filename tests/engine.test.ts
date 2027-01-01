import { describe, expect, it } from "vitest";
import { addDays } from "../app/lib/time";
import {
  classifyFunnel,
  evaluateAll,
  evaluateFunnel,
  evaluatePixelHealth,
  evaluatePixelSessions,
  evaluatePlatformRatio,
  evaluateSearchConsole,
  evaluateSessionTracking,
} from "../app/lib/engine/rules";
import { DEFAULT_THRESHOLDS as T, resolveThresholds } from "../app/lib/engine/thresholds";
import { baselineFrom, median, sameWeekdayBaselineDates } from "../app/lib/engine/baseline";
import { createSeriesReader } from "../app/lib/engine/series";
import { NORMAL, TODAY, buildReader } from "./helpers";

const YESTERDAY = addDays(TODAY, -1);
const byKey = <E extends { metricKey: string }>(evs: E[], key: string): E => evs.find((e) => e.metricKey === key)!;

describe("baseline", () => {
  it("uses the same weekday over 28 days", () => {
    expect(sameWeekdayBaselineDates("2027-01-20")).toEqual([
      "2027-01-13",
      "2027-01-06",
      "2026-12-30",
      "2026-12-23",
    ]);
  });
  it("takes the median and needs enough days", () => {
    expect(median([1, 100, 3, 2])).toBe(2.5);
    expect(baselineFrom([10, null, 12, null], 3)).toBeNull();
    expect(baselineFrom([10, null, 12, 11], 3)).toBe(11);
  });
});

describe("funnel rules", () => {
  it("is ok on a normal day", () => {
    const evs = evaluateFunnel(buildReader(), TODAY, 23, T);
    expect(evs.map((e) => e.status)).toEqual(["ok", "ok", "ok"]);
  });

  it("classes an add-to-cart drop with steady orders as a tracking issue", () => {
    const reader = buildReader({ [TODAY]: { atcRate: 0.07 } }); // -30%
    const atc = byKey(evaluateFunnel(reader, TODAY, 23, T), "add_to_cart_rate");
    expect(atc.status).toBe("breach");
    expect(atc.category).toBe("tracking");
    expect(atc.change).toBeCloseTo(-0.3, 2);
    expect(atc.likelyCause).toMatch(/tracking issue/);
    expect(atc.nextCheck).toMatch(/^Next check:/);
  });

  it("classes an add-to-cart drop with falling orders as a storefront break (critical)", () => {
    const reader = buildReader({ [TODAY]: { atcRate: 0.07, orders: 30 } });
    const atc = byKey(evaluateFunnel(reader, TODAY, 23, T), "add_to_cart_rate");
    expect(atc.status).toBe("breach");
    expect(atc.category).toBe("storefront");
    expect(atc.severity).toBe("critical");
    expect(atc.title).toBe("Add-to-cart rate dropped 30%");
  });

  it("fires at exactly the threshold and not just under it", () => {
    const at = buildReader({ [TODAY]: { atcRate: 0.075 } }); // -25%
    expect(byKey(evaluateFunnel(at, TODAY, 23, T), "add_to_cart_rate").status).toBe("breach");
    const under = buildReader({ [TODAY]: { atcRate: 0.076 } }); // -24%
    expect(byKey(evaluateFunnel(under, TODAY, 23, T), "add_to_cart_rate").status).toBe("ok");
  });

  it("classes a conversion drop from extra sessions as a traffic mix change (warning)", () => {
    // 40% more sessions, same orders -> conversion rate down ~29%
    const reader = buildReader({ [TODAY]: { sessions: 3360 } });
    const cr = byKey(evaluateFunnel(reader, TODAY, 23, T), "conversion_rate");
    expect(cr.status).toBe("breach");
    expect(cr.category).toBe("traffic");
    expect(cr.severity).toBe("warning");
  });

  it("skips below the minimum session count", () => {
    const reader = buildReader({ [TODAY]: { sessions: 90, orders: 1 } });
    const evs = evaluateFunnel(reader, TODAY, 23, T);
    expect(evs.every((e) => e.status === "skipped" && e.skipReason === "low_traffic")).toBe(true);
  });

  it("waits for the baseline on a new store", () => {
    const reader = buildReader({}, { historyDays: 10 });
    const evs = evaluateFunnel(reader, TODAY, 23, T);
    expect(evs[0].skipReason).toBe("baseline_building");
  });

  it("skips when the source has no coverage", () => {
    const reader = buildReader({}, { coverage: { shopify_pixel: null } });
    expect(evaluateFunnel(reader, TODAY, 23, T)[0].skipReason).toBe("no_data");
  });

  it("compares partial days at the same hour", () => {
    // Through 11:00, today has half a day of data; same-hour baseline keeps it ok.
    const evs = evaluateFunnel(buildReader(), TODAY, 11, T);
    expect(evs.map((e) => e.status)).toEqual(["ok", "ok", "ok"]);
    expect(evs[0].details?.sessions).toBe(1200);
  });

  it("classifies with the pixel-mismatch rule", () => {
    expect(classifyFunnel("add_to_cart_rate", -0.02, 0, T)).toBe("tracking");
    expect(classifyFunnel("add_to_cart_rate", 0.1, 0, T)).toBe("tracking");
    expect(classifyFunnel("add_to_cart_rate", -0.3, 0, T)).toBe("storefront");
    expect(classifyFunnel("add_to_cart_rate", null, 0, T)).toBe("unknown");
    expect(classifyFunnel("conversion_rate", -0.3, 0.05, T)).toBe("storefront");
    expect(classifyFunnel("conversion_rate", 0, 0.4, T)).toBe("traffic");
  });
});

describe("pixel and event health", () => {
  it("alerts when Meta purchases halve while orders hold", () => {
    const reader = buildReader({ [YESTERDAY]: { platform: { meta: 18 } } }); // -55%
    const meta = byKey(evaluatePixelHealth(reader, YESTERDAY, T), "pixel_health:meta");
    expect(meta.status).toBe("breach");
    expect(meta.category).toBe("tracking");
    expect(meta.title).toBe("Meta purchase events down 55%, orders steady");
  });

  it("does not blame tracking when orders fell too", () => {
    const reader = buildReader({ [YESTERDAY]: { platform: { meta: 18 }, orders: 20 } });
    expect(byKey(evaluatePixelHealth(reader, YESTERDAY, T), "pixel_health:meta").status).toBe("ok");
  });

  it("ignores platforms that are not connected", () => {
    const reader = buildReader({}, { coverage: { tiktok: null } });
    const evs = evaluatePixelHealth(reader, YESTERDAY, T);
    expect(evs.find((e) => e.metricKey === "pixel_health:tiktok")).toBeUndefined();
  });

  it("skips platforms with tiny volume", () => {
    const reader = buildReader({}, {});
    const t = { ...T, minBaselineEvents: 25 };
    expect(byKey(evaluatePixelHealth(reader, YESTERDAY, t), "pixel_health:tiktok").skipReason).toBe(
      "low_volume",
    );
  });

  it("catches the app pixel going silent during the day", () => {
    // Pixel sends nothing today (zero buckets, but covered), orders normal.
    const reader = buildReader({ [TODAY]: { sessions: 0, atcRate: 0, checkoutRate: 0, pixelPurchases: 0 } });
    const ev = evaluatePixelSessions(reader, TODAY, 15, T);
    expect(ev?.status).toBe("breach");
    expect(ev?.metricKey).toBe("pixel_health:shopify_pixel");
    // The funnel rules skip as low traffic, so this is the only alert.
    const all = evaluateAll({
      reader,
      today: TODAY,
      currentHour: 16,
      thresholds: T,
      includePlatformRules: false,
      mode: "hourly",
    });
    expect(all.filter((e) => e.status === "breach").map((e) => e.metricKey)).toEqual([
      "pixel_health:shopify_pixel",
    ]);
  });
});

describe("orders vs platform purchases", () => {
  it("flags duplicate tracking when the ratio jumps above the band", () => {
    const reader = buildReader({ [YESTERDAY]: { platform: { ga4: 96 } } }); // 2 per order
    const ev = byKey(evaluatePlatformRatio(reader, YESTERDAY, T), "platform_ratio:ga4");
    expect(ev.status).toBe("breach");
    expect(ev.title).toMatch(/2.00 purchases per Shopify order/);
    expect(ev.likelyCause).toMatch(/duplicate tracking/);
  });

  it("does not alert every day for a platform that always under-reports", () => {
    const overrides: Record<string, { platform: { tiktok: number } }> = {};
    for (let i = 0; i <= 35; i++) overrides[addDays(TODAY, -i)] = { platform: { tiktok: 12 } }; // 0.25
    const reader = buildReader(overrides);
    expect(byKey(evaluatePlatformRatio(reader, YESTERDAY, T), "platform_ratio:tiktok").status).toBe("ok");
  });

  it("leaves a platform to the pixel-health rule when that already fired", () => {
    const reader = buildReader({ [YESTERDAY]: { platform: { meta: 10 } } });
    const evs = evaluatePlatformRatio(reader, YESTERDAY, T, ["meta"], new Set(["pixel_health:meta"]));
    expect(evs[0].skipReason).toBe("covered_by_pixel_health");
  });
});

describe("evaluateAll", () => {
  it("checks yesterday in daily mode and today so far in hourly mode", () => {
    const reader = buildReader({ [YESTERDAY]: { atcRate: 0.06, orders: 30 } });
    const daily = evaluateAll({
      reader,
      today: TODAY,
      currentHour: 6,
      thresholds: T,
      includePlatformRules: true,
      mode: "daily",
    });
    expect(byKey(daily, "add_to_cart_rate").status).toBe("breach");
    const hourly = evaluateAll({
      reader,
      today: TODAY,
      currentHour: 6,
      thresholds: T,
      includePlatformRules: false,
      mode: "hourly",
    });
    expect(byKey(hourly, "add_to_cart_rate").date).toBe(TODAY);
    expect(hourly.some((e) => e.metricKey.startsWith("pixel_health:meta"))).toBe(false);
  });
});

describe("GA4 sessions vs store sessions", () => {
  const base = { ga4Sessions: 2200 };

  it("flags the GA4 tag when GA4 sessions halve while store sessions hold", () => {
    const reader = buildReader({ [YESTERDAY]: { ga4Sessions: 900 } }, { base });
    const ev = evaluateSessionTracking(reader, YESTERDAY, T)!;
    expect(ev.status).toBe("breach");
    expect(ev.category).toBe("tracking");
    expect(ev.severity).toBe("critical");
    expect(ev.metricKey).toBe("session_tracking:ga4");
    expect(ev.title).toBe("GA4 sessions down 59%, store sessions steady");
    expect(ev.nextCheck).toMatch(/GA4 tag/);
  });

  it("stays quiet when the store's own traffic fell too", () => {
    const reader = buildReader({ [YESTERDAY]: { ga4Sessions: 900, sessions: 1000 } }, { base });
    expect(evaluateSessionTracking(reader, YESTERDAY, T)!.status).toBe("ok");
  });

  it("falls back to orders when the app pixel has no baseline", () => {
    const reader = buildReader({ [YESTERDAY]: { ga4Sessions: 900 } }, { base, coverage: { shopify_pixel: null } });
    const ev = evaluateSessionTracking(reader, YESTERDAY, T)!;
    expect(ev.status).toBe("breach");
    expect(ev.title).toMatch(/Shopify orders steady/);
  });

  it("does nothing when GA4 isn't connected, and skips low traffic", () => {
    expect(evaluateSessionTracking(buildReader({}, { base, coverage: { ga4: null } }), YESTERDAY, T)).toBeNull();
    const small = buildReader({}, { base: { ga4Sessions: 40 } });
    expect(evaluateSessionTracking(small, YESTERDAY, T)!.skipReason).toBe("low_traffic");
  });
});

describe("Search Console SEO alert", () => {
  const SEO_DAY = addDays(TODAY, -3);
  const base = { organicClicks: 300, organicImpressions: 9000 };
  const coverage = { search_console: addDays(TODAY, -35) };

  it("points to rankings or snippets when impressions hold but clicks fall", () => {
    const reader = buildReader({ [SEO_DAY]: { organicClicks: 150 } }, { base, coverage });
    const ev = evaluateSearchConsole(reader, SEO_DAY, T)!;
    expect(ev.status).toBe("breach");
    expect(ev.category).toBe("traffic");
    expect(ev.severity).toBe("warning");
    expect(ev.title).toBe("Organic search clicks down 50%");
    expect(ev.likelyCause).toMatch(/rankings or search snippets/);
    expect(ev.details?.ctr).toBeCloseTo(150 / 9000);
  });

  it("points to indexing when impressions fall with clicks", () => {
    const reader = buildReader({ [SEO_DAY]: { organicClicks: 150, organicImpressions: 4000 } }, { base, coverage });
    const ev = evaluateSearchConsole(reader, SEO_DAY, T)!;
    expect(ev.likelyCause).toMatch(/shows up in Google less often \(impressions −56%\)/);
    expect(ev.nextCheck).toMatch(/noindex/);
  });

  it("is ok within the threshold, skips small sites, and needs a connection", () => {
    expect(evaluateSearchConsole(buildReader({ [SEO_DAY]: { organicClicks: 250 } }, { base, coverage }), SEO_DAY, T)!.status).toBe("ok");
    const small = buildReader({}, { base: { organicClicks: 5, organicImpressions: 200 }, coverage });
    expect(evaluateSearchConsole(small, SEO_DAY, T)!.skipReason).toBe("low_volume");
    expect(evaluateSearchConsole(buildReader({}, { base }), SEO_DAY, T)).toBeNull();
  });

  it("runs inside evaluateAll only when a Search Console day is given", () => {
    const reader = buildReader({ [SEO_DAY]: { organicClicks: 100 } }, { base, coverage });
    const run = (seoDate: string | null) =>
      evaluateAll({ reader, today: TODAY, currentHour: 9, thresholds: T, includePlatformRules: true, mode: "hourly", seoDate });
    expect(byKey(run(SEO_DAY), "seo_clicks:search_console").status).toBe("breach");
    expect(run(null).some((e) => e.metricKey === "seo_clicks:search_console")).toBe(false);
  });

  it("lets stores change the SEO threshold", () => {
    expect(resolveThresholds({ seoClicksDrop: "0.6" }).seoClicksDrop).toBe(0.6);
  });
});

describe("series reader and thresholds", () => {
  it("returns null before coverage, zero after, and sums hours", () => {
    const reader = createSeriesReader(
      [
        { source: "shopify_pixel", metric: "sessions", date: "2027-01-02", hour: 1, value: 5 },
        { source: "shopify_pixel", metric: "sessions", date: "2027-01-02", hour: 3, value: 7 },
      ],
      { shopify_pixel: "2027-01-02" },
    );
    expect(reader("shopify_pixel", "sessions", "2027-01-01", 23)).toBeNull();
    expect(reader("shopify_pixel", "sessions", "2027-01-02", 2)).toBe(5);
    expect(reader("shopify_pixel", "sessions", "2027-01-02", 23)).toBe(12);
    expect(reader("shopify_pixel", "sessions", "2027-01-03", 23)).toBe(0);
    expect(reader("ga4", "purchase", "2027-01-03", 23)).toBeNull();
  });

  it("merges per-store overrides and drops bad values", () => {
    const t = resolveThresholds({ addToCartDrop: "0.3", minSessionsPerDay: -5, unknown: 1 });
    expect(t.addToCartDrop).toBe(0.3);
    expect(t.minSessionsPerDay).toBe(100);
    expect((t as unknown as Record<string, unknown>).unknown).toBeUndefined();
    expect(NORMAL.sessions).toBeGreaterThan(t.minSessionsPerDay);
  });
});
