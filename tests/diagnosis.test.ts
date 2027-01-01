import { describe, expect, it } from "vitest";
import { addDays } from "../app/lib/time";
import { diagnose, ENGINE_VERSION } from "../app/lib/diagnosis/classify";
import { changesInWindow, describeChange, themeChangeFromPoll } from "../app/lib/diagnosis/changes";
import { consentSignal, seasonalPeriod, seasonalitySignal, spread } from "../app/lib/diagnosis/signals";
import { baselineValuesFor } from "../app/lib/diagnosis/inputs";
import type { DiagnosisInput, SyntheticSummary } from "../app/lib/diagnosis/types";
import { createSeriesReader, type BucketRow } from "../app/lib/engine/series";
import { sameWeekdayBaselineDates } from "../app/lib/engine/baseline";

const DETECTED = "2027-01-20T14:00:00.000Z";

function input(over: Omit<Partial<DiagnosisInput>, "anomaly"> & { anomaly?: Partial<DiagnosisInput["anomaly"]> } = {}): DiagnosisInput {
  const { anomaly, ...rest } = over;
  return {
    anomaly: {
      metricKey: "add_to_cart_rate",
      category: "storefront",
      severity: "critical",
      date: "2027-01-20",
      detectedAt: DETECTED,
      observed: 0.06,
      baseline: 0.1,
      change: -0.4,
      details: { ordersChange: -0.35, sessionsChange: 0.02, throughHour: 13 },
      ...anomaly,
    },
    synthetic: null,
    changes: [],
    consent: null,
    seasonality: null,
    ...rest,
  };
}

const passRun: SyntheticSummary = {
  status: "pass",
  failedStep: null,
  steps: [
    { step: "product_page", status: "pass", detail: "ok" },
    { step: "add_to_cart", status: "pass", detail: "ok" },
    { step: "cart", status: "pass", detail: "ok" },
    { step: "checkout_start", status: "pass", detail: "ok" },
  ],
  gaps: { acceleratedCheckout: true, cartDrawer: false },
  at: "2027-01-20T14:10:00.000Z",
};

const failRun: SyntheticSummary = {
  ...passRun,
  status: "fail",
  failedStep: "add_to_cart",
  steps: [
    { step: "product_page", status: "pass", detail: "ok" },
    { step: "add_to_cart", status: "fail", detail: "Add to cart returned 500." },
    { step: "cart", status: "skipped", detail: "Not run: an earlier step failed." },
    { step: "checkout_start", status: "skipped", detail: "Not run: an earlier step failed." },
  ],
};

describe("diagnosis engine", () => {
  it("calls a failed storefront step plus falling orders a storefront break with high confidence", () => {
    const r = diagnose(input({ synthetic: failRun }));
    expect(r.rootCause).toBe("storefront_break");
    expect(r.confidence).toBe("high");
    expect(r.evidence[0].code).toBe("synthetic_failed:add_to_cart");
    expect(r.nextChecks[0]).toContain("adding the product to the cart");
    expect(r.engineVersion).toBe(ENGINE_VERSION);
  });

  it("calls steady orders with a passing storefront test a tracking break", () => {
    const r = diagnose(
      input({
        anomaly: { category: "tracking", details: { ordersChange: 0.02 } },
        synthetic: passRun,
      }),
    );
    expect(r.rootCause).toBe("tracking_break");
    expect(r.confidence).toBe("high");
    expect(r.evidence.map((e) => e.code)).toContain("gap_accelerated_checkout");
  });

  it("ignores a storefront test run far from the detection time", () => {
    const old = { ...failRun, at: "2027-01-19T01:00:00.000Z" };
    const r = diagnose(input({ synthetic: old }));
    expect(r.evidence.some((e) => e.code.startsWith("synthetic"))).toBe(false);
    expect(r.rootCause).toBe("storefront_break"); // from the Phase 1 category alone
    expect(r.confidence).toBe("low");
  });

  it("links a theme published before the drop", () => {
    const r = diagnose(
      input({
        changes: [{ kind: "theme_published", occurredAt: "2027-01-20T11:00:00.000Z", subject: "Dawn copy", source: "webhook" }],
      }),
    );
    expect(r.rootCause).toBe("storefront_break");
    const theme = r.evidence.find((e) => e.code === "change:theme_published")!;
    expect(theme.text).toContain("Dawn copy");
    expect(theme.text).toContain("3 hours before");
    expect(r.nextChecks.some((c) => c.includes("theme change"))).toBe(true);
  });

  it("treats a disconnected pixel as a tracking break", () => {
    const r = diagnose(
      input({
        anomaly: { metricKey: "pixel_health:meta", category: "tracking", details: { ordersChange: 0 } },
        changes: [{ kind: "pixel_disconnected", occurredAt: "2027-01-20T10:00:00.000Z", source: "app" }],
      }),
    );
    expect(r.rootCause).toBe("tracking_break");
    expect(r.confidence).toBe("high");
  });

  it("weighs consent signals toward tracking", () => {
    const r = diagnose(
      input({
        anomaly: { metricKey: "pixel_health:meta", category: "tracking", details: { ordersChange: 0.01 } },
        consent: {
          trackedOrderShare: 0.5,
          trackedOrderShareBaseline: 0.8,
          trackedOrderShareChange: -0.375,
          marketingConsentShare: 0.3,
          marketingConsentShareBaseline: 0.6,
          marketingConsentShareChange: -0.5,
        },
      }),
    );
    expect(r.rootCause).toBe("tracking_break");
    expect(new Set(r.evidence.map((e) => e.code))).toEqual(new Set(["phase1_tracking", "consent_tracked_share", "consent_marketing_share"]));
    expect(r.evidence.map((e) => e.code).sort()).toEqual(["consent_marketing_share", "consent_tracked_share", "phase1_tracking"]);
  });

  it("picks seasonality in the holiday period with a noisy baseline", () => {
    const r = diagnose(
      input({
        anomaly: { category: "unknown", date: "2027-01-02", details: {} },
        seasonality: { period: "Christmas and New Year", baselineSpread: 0.6 },
      }),
    );
    expect(r.rootCause).toBe("seasonality");
    expect(r.confidence).toBe("medium");
  });

  it("says unknown when nothing decides", () => {
    const r = diagnose(input({ anomaly: { category: "unknown", details: {} } }));
    expect(r.rootCause).toBe("unknown");
    expect(r.confidence).toBe("low");
    expect(r.nextChecks.length).toBeGreaterThan(0);
  });

  it("classes a traffic-mix change", () => {
    const r = diagnose(input({ anomaly: { metricKey: "conversion_rate", category: "traffic", details: { sessionsChange: 0.5, ordersChange: 0 } } }));
    expect(r.rootCause).toBe("traffic_change");
    expect(r.confidence).toBe("medium");
  });

  it("never returns more than five next checks", () => {
    const r = diagnose(
      input({
        synthetic: failRun,
        changes: [
          { kind: "theme_updated", occurredAt: "2027-01-20T12:00:00.000Z", source: "poll" },
          { kind: "app_installed", occurredAt: "2027-01-20T12:30:00.000Z", source: "events_api" },
          { kind: "pixel_disconnected", occurredAt: "2027-01-20T13:00:00.000Z", source: "app" },
        ],
      }),
    );
    expect(r.nextChecks.length).toBeLessThanOrEqual(5);
  });
});

describe("change history", () => {
  const events = [
    { kind: "theme_updated" as const, occurredAt: "2027-01-20T13:30:00.000Z", source: "poll" as const },
    { kind: "app_installed" as const, occurredAt: "2027-01-16T13:30:00.000Z", source: "events_api" as const },
    { kind: "theme_published" as const, occurredAt: "2027-01-20T14:30:00.000Z", source: "webhook" as const },
    { kind: "theme_published" as const, occurredAt: "2027-01-20T16:00:00.000Z", source: "webhook" as const },
  ];
  it("keeps the 72 hours before detection plus an hour of grace, newest first", () => {
    const w = changesInWindow(events, DETECTED);
    expect(w.map((e) => e.occurredAt)).toEqual(["2027-01-20T14:30:00.000Z", "2027-01-20T13:30:00.000Z"]);
  });
  it("describes a change with unknown actor plainly", () => {
    expect(describeChange({ kind: "theme_published", occurredAt: "2027-01-20T12:00:00.000Z", subject: "Dawn", source: "webhook" }, DETECTED)).toBe(
      "Theme published: Dawn, 2 hours before the alert.",
    );
  });
  it("detects publishes and edits from the theme poll", () => {
    expect(themeChangeFromPoll({ id: null, updatedAt: null }, { id: "a", name: "A", updatedAt: "2027-01-01T00:00:00Z" })).toBeNull();
    expect(themeChangeFromPoll({ id: "a", updatedAt: "2027-01-01T00:00:00Z" }, { id: "b", name: "B", updatedAt: "2027-01-02T00:00:00Z" })?.kind).toBe(
      "theme_published",
    );
    expect(themeChangeFromPoll({ id: "a", updatedAt: "2027-01-01T00:00:00Z" }, { id: "a", name: "A", updatedAt: "2027-01-02T00:00:00Z" })?.kind).toBe(
      "theme_updated",
    );
    expect(themeChangeFromPoll({ id: "a", updatedAt: "2027-01-02T00:00:00Z" }, { id: "a", name: "A", updatedAt: "2027-01-02T00:00:00Z" })).toBeNull();
  });
});

describe("signals", () => {
  const date = "2027-01-20";
  function reader(today: { pixelPurchases: number; orders: number; sessions: number; marketing: number }) {
    const rows: BucketRow[] = [];
    const push = (d: string, v: typeof today) => {
      rows.push({ source: "shopify_pixel", metric: "checkout_completed", date: d, hour: 12, value: v.pixelPurchases });
      rows.push({ source: "shopify_orders", metric: "orders", date: d, hour: 12, value: v.orders });
      rows.push({ source: "shopify_pixel", metric: "sessions", date: d, hour: 12, value: v.sessions });
      rows.push({ source: "shopify_pixel", metric: "sessions_marketing_allowed", date: d, hour: 12, value: v.marketing });
    };
    for (const d of sameWeekdayBaselineDates(date)) push(d, { pixelPurchases: 40, orders: 50, sessions: 2000, marketing: 1200 });
    push(date, today);
    return createSeriesReader(rows, { shopify_pixel: "2026-12-01", shopify_orders: "2026-12-01" });
  }

  it("measures tracked-order share and marketing consent against the baseline", () => {
    const s = consentSignal(reader({ pixelPurchases: 20, orders: 50, sessions: 2000, marketing: 600 }), date);
    expect(s.trackedOrderShare).toBeCloseTo(0.4);
    expect(s.trackedOrderShareBaseline).toBeCloseTo(0.8);
    expect(s.trackedOrderShareChange).toBeCloseTo(-0.5);
    expect(s.marketingConsentShareChange).toBeCloseTo(-0.5);
  });

  it("returns nulls on tiny volumes", () => {
    const s = consentSignal(reader({ pixelPurchases: 1, orders: 3, sessions: 50, marketing: 10 }), date);
    expect(s.trackedOrderShare).toBeNull();
    expect(s.marketingConsentShare).toBeNull();
  });

  it("knows the retail periods, including the one across New Year", () => {
    expect(seasonalPeriod("2026-11-27")).toBe("Black Friday and Cyber Monday");
    expect(seasonalPeriod("2027-01-02")).toBe("Christmas and New Year");
    expect(seasonalPeriod("2026-12-20")).toBe("Christmas and New Year");
    expect(seasonalPeriod("2027-03-10")).toBeNull();
  });

  it("measures baseline spread", () => {
    expect(spread([10, 10, 10, 10])).toBe(0);
    expect(spread([5, 15])).toBeCloseTo(0.5);
    expect(spread([null, 3])).toBeNull();
    expect(seasonalitySignal("2027-03-10", [1, 1, 1]).period).toBeNull();
  });

  it("builds baseline values for funnel and pixel metrics", () => {
    const r = reader({ pixelPurchases: 20, orders: 50, sessions: 2000, marketing: 600 });
    expect(baselineValuesFor(r, "conversion_rate", date, 23)).toEqual([0.025, 0.025, 0.025, 0.025]);
    expect(baselineValuesFor(r, "pixel_health:shopify_pixel", date, 23)).toEqual([40, 40, 40, 40]);
    expect(baselineValuesFor(r, "unknown_metric", date, 23)).toEqual([]);
    expect(addDays(date, -7)).toBe(sameWeekdayBaselineDates(date)[0]);
  });
});
