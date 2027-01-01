/**
 * Deterministic signals the diagnosis weighs besides the alert itself:
 * consent and privacy (how much of the store's traffic the pixels can see)
 * and seasonality (whether the 28-day baseline covers this period).
 */
import { baselineFrom, sameWeekdayBaselineDates } from "../engine/baseline";
import type { BucketMetric, SeriesReader, Source } from "../engine/types";
import type { LocalDate } from "../time";
import type { ConsentSignal, SeasonalitySignal } from "./types";

function share(reader: SeriesReader, num: [Source, BucketMetric], den: [Source, BucketMetric], date: LocalDate, minDen: number) {
  const n = reader(num[0], num[1], date, 23);
  const d = reader(den[0], den[1], date, 23);
  if (n === null || d === null || d < minDen) return null;
  return n / d;
}

/**
 * Consent and privacy signal rate, on a full day.
 * - Tracked-order share: app pixel checkout_completed / Shopify orders. The
 *   app pixel loads only with analytics consent, so a fall means more shoppers
 *   declined tracking or a banner or browser change blocked it.
 * - Marketing-consent share: sessions where the visitor allowed marketing /
 *   all pixel sessions. Ad pixels (Meta, TikTok, Google Ads) need marketing
 *   consent, so a fall here explains ad-platform event drops.
 */
export function consentSignal(reader: SeriesReader, date: LocalDate, minDenominator = 10, minDays = 3): ConsentSignal {
  const tracked = (d: LocalDate) => share(reader, ["shopify_pixel", "checkout_completed"], ["shopify_orders", "orders"], d, minDenominator);
  const marketing = (d: LocalDate) =>
    share(reader, ["shopify_pixel", "sessions_marketing_allowed"], ["shopify_pixel", "sessions"], d, minDenominator * 10);
  const base = sameWeekdayBaselineDates(date);
  const t = tracked(date);
  const tb = baselineFrom(base.map(tracked), minDays);
  const m = marketing(date);
  const mb = baselineFrom(base.map(marketing), minDays);
  const chg = (v: number | null, b: number | null) => (v === null || b === null || b === 0 ? null : (v - b) / b);
  return {
    trackedOrderShare: t,
    trackedOrderShareBaseline: tb,
    trackedOrderShareChange: chg(t, tb),
    marketingConsentShare: m,
    marketingConsentShareBaseline: mb,
    marketingConsentShareChange: chg(m, mb),
  };
}

/**
 * Retail periods a 28-day same-weekday baseline does not describe well.
 * Dates are month-day ranges, inclusive. TODO(open decision): per-store
 * calendars (local holidays, the store's own sales) are not configurable yet.
 */
export const SEASONAL_PERIODS: { name: string; from: string; to: string }[] = [
  { name: "Black Friday and Cyber Monday", from: "11-20", to: "12-03" },
  { name: "Christmas and New Year", from: "12-15", to: "01-10" },
  { name: "Valentine's Day", from: "02-07", to: "02-15" },
];

export function seasonalPeriod(date: LocalDate, periods = SEASONAL_PERIODS): string | null {
  const md = date.slice(5);
  for (const p of periods) {
    const inside = p.from <= p.to ? md >= p.from && md <= p.to : md >= p.from || md <= p.to;
    if (inside) return p.name;
  }
  return null;
}

/** Coefficient of variation (std / mean) of the values present. */
export function spread(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null && Number.isFinite(x));
  if (v.length < 2) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  if (mean === 0) return null;
  const variance = v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length;
  return Math.sqrt(variance) / mean;
}

export function seasonalitySignal(date: LocalDate, baselineValues: (number | null)[]): SeasonalitySignal {
  return { period: seasonalPeriod(date), baselineSpread: spread(baselineValues) };
}
