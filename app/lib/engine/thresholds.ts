import type { Thresholds } from "./types";

/**
 * Defaults from the product roadmap. All can be changed per store in Settings.
 * Values marked TODO are open decisions, not confirmed by the roadmap.
 */
export const DEFAULT_THRESHOLDS: Thresholds = {
  addToCartDrop: 0.25, // roadmap: drop of 25% or more
  reachedCheckoutDrop: 0.25, // roadmap: drop of 25% or more
  conversionDrop: 0.2, // roadmap: drop of 20% or more
  pixelEventDrop: 0.5, // roadmap: count falls by half or more while orders hold
  ordersSteadyBand: 0.15, // TODO(open decision): what "orders hold steady" means
  trafficShiftBand: 0.2, // TODO(open decision): sessions rise that counts as a mix change
  minSessionsPerDay: 100, // README: minimum 100 sessions a day
  platformRatioMin: 0.5, // TODO(open decision): roadmap says "a set band"
  platformRatioMax: 1.3, // TODO(open decision): roadmap says "a set band"
  minBaselineEvents: 10, // TODO(open decision): avoid alerts on tiny counts
  minBaselineDays: 3, // TODO(open decision): 3 of the 4 same-weekday days in 28
  resolveAfterOkDays: 2, // artboard: closes after 2 consecutive days within the rule
  cooldownHours: 24, // README: 24-hour cooldown per alert
  seoClicksDrop: 0.3, // TODO(open decision): organic clicks down 30% on the same weekday
  seoMinBaselineClicks: 20, // TODO(open decision): skip tiny sites where a few clicks swing the rate
};

/** Merge stored per-store overrides over the defaults, ignoring bad values. */
export function resolveThresholds(overrides: unknown): Thresholds {
  const out: Thresholds = { ...DEFAULT_THRESHOLDS };
  if (!overrides || typeof overrides !== "object") return out;
  for (const [key, value] of Object.entries(overrides as Record<string, unknown>)) {
    if (!(key in out)) continue;
    const n = typeof value === "string" ? Number(value) : value;
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) {
      (out as unknown as Record<string, number>)[key] = n;
    }
  }
  return out;
}
