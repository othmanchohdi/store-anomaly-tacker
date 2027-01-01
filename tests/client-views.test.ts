import { describe, expect, it } from "vitest";
import {
  buildDailySeries,
  dateRange,
  decodeCursor,
  encodeCursor,
  healthHeadline,
  metricTiles,
  parseLimit,
  parseStatusFilter,
  toAnomalyDTO,
  type AnomalyRow,
} from "../app/lib/client-views";

const row = (over: Partial<AnomalyRow> = {}): AnomalyRow => ({
  id: "a1",
  metricKey: "add_to_cart_rate",
  status: "open",
  severity: "critical",
  category: "storefront",
  title: "Add-to-cart rate fell 30%",
  likelyCause: "Cause",
  nextCheck: "Check",
  observed: 0.07,
  baseline: 0.1,
  change: -0.3,
  date: "2027-01-20",
  detectedAt: new Date("2027-01-20T10:00:00Z"),
  lastSeenAt: new Date("2027-01-20T11:00:00Z"),
  resolvedAt: null,
  ...over,
});

describe("anomaly shape for clients", () => {
  it("serializes dates and labels like Shopify admin", () => {
    const dto = toAnomalyDTO(row());
    expect(dto.label).toBe("Critical");
    expect(dto.detectedAt).toBe("2027-01-20T10:00:00.000Z");
    expect(dto.resolvedAt).toBeNull();
    expect(toAnomalyDTO(row({ category: "tracking" })).label).toBe("Tracking");
    expect(toAnomalyDTO(row({ severity: "warning" })).label).toBe("Warning");
  });

  it("never sends NaN or unknown categories", () => {
    const dto = toAnomalyDTO(row({ observed: Number.NaN, category: "weird" }));
    expect(dto.observed).toBeNull();
    expect(dto.category).toBe("unknown");
  });
});

describe("paging", () => {
  it("round-trips a cursor and rejects junk", () => {
    const d = new Date("2027-01-20T10:00:00Z");
    expect(decodeCursor(encodeCursor(d, "abc"))).toEqual({ detectedAt: d, id: "abc" });
    expect(decodeCursor("not-a-cursor")).toBeNull();
    expect(decodeCursor(null)).toBeNull();
  });

  it("parses filters and limits safely", () => {
    expect(parseStatusFilter("resolved")).toBe("resolved");
    expect(parseStatusFilter("drop table")).toBe("open");
    expect(parseLimit("5")).toBe(5);
    expect(parseLimit("500")).toBe(50);
    expect(parseLimit("-1")).toBe(20);
    expect(parseLimit(null, 14, 35)).toBe(14);
  });
});

describe("daily series", () => {
  it("lists dates oldest first across month ends", () => {
    expect(dateRange("2027-03-01", 3)).toEqual(["2027-02-27", "2027-02-28", "2027-03-01"]);
  });

  it("computes rates and marks days without data as null", () => {
    const rows = [
      { source: "shopify_pixel", metric: "sessions", date: "2027-01-19", value: 1000 },
      { source: "shopify_pixel", metric: "sessions_with_cart_additions", date: "2027-01-19", value: 100 },
      { source: "shopify_pixel", metric: "sessions_reached_checkout", date: "2027-01-19", value: 40 },
      { source: "shopify_orders", metric: "orders", date: "2027-01-19", value: 20 },
      { source: "shopify_orders", metric: "orders", date: "2027-01-20", value: 5 },
    ];
    const [d1, d2] = buildDailySeries(rows, ["2027-01-19", "2027-01-20"]);
    expect(d1).toMatchObject({ sessions: 1000, addToCart: 100, orders: 20, addToCartRate: 0.1, conversionRate: 0.02 });
    expect(d1.reachedCheckoutRate).toBeCloseTo(0.04);
    expect(d2.sessions).toBeNull(); // pixel not reporting that day
    expect(d2.orders).toBe(5);
    expect(d2.conversionRate).toBeNull();
  });

  it("counts a covered day with no cart additions as zero, not missing", () => {
    const rows = [{ source: "shopify_pixel", metric: "sessions", date: "2027-01-19", value: 50 }];
    const [d] = buildDailySeries(rows, ["2027-01-19"]);
    expect(d.addToCart).toBe(0);
    expect(d.addToCartRate).toBe(0);
  });
});

describe("metric tiles and headline", () => {
  const note = (r?: string) => `skip:${r ?? "none"}`;
  const fmt = (v: number | null | undefined) => String(v);

  it("reads the last check like the Overview cards", () => {
    const tiles = metricTiles(
      [
        { metricKey: "add_to_cart_rate", status: "breach", severity: "critical", observed: 0.07, baseline: 0.1, change: -0.3 },
        { metricKey: "conversion_rate", status: "ok", observed: 0.02, baseline: 0.02, change: 0 },
        { metricKey: "reached_checkout_rate", status: "skipped", skipReason: "low_traffic" },
      ],
      note,
      fmt,
    );
    expect(tiles.map((t) => t.status)).toEqual(["critical", "waiting", "healthy"]);
    expect(tiles[1].note).toBe("skip:low_traffic");
    expect(tiles[0].note).toBe("Baseline 0.1");
  });

  it("summarizes the store in one line", () => {
    expect(healthHeadline(0, 0, null)).toMatch(/first check/);
    expect(healthHeadline(2, 1, new Date())).toBe("2 critical anomalies need a look.");
    expect(healthHeadline(0, 1, new Date())).toBe("1 open anomaly to review.");
    expect(healthHeadline(0, 0, new Date())).toMatch(/No open anomalies/);
  });
});
