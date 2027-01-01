/**
 * The diagnosis engine (Phase 2). Pure and deterministic.
 *
 * Each signal adds weighted evidence for one or more root-cause classes. The
 * class with the highest score wins; confidence comes from how strong the
 * winner is and how far ahead of the runner-up it is. Below a floor, the
 * answer is "unknown" (the data does not decide). Weights are starting
 * values to tune with beta stores (TODO(open decision)).
 */
import { pct } from "../engine/copy";
import { changesInWindow, describeChange } from "./changes";
import { STEP_LABELS } from "./types";
import type {
  Confidence,
  DiagnosisInput,
  DiagnosisResult,
  EvidenceItem,
  RootCause,
  StepName,
} from "./types";
import { ROOT_CAUSES } from "./types";

export const ENGINE_VERSION = "diagnosis-1";

export const DIAGNOSIS_WEIGHTS = {
  syntheticFailed: 3,
  syntheticPassed: 1,
  phase1Tracking: 2,
  phase1Storefront: 1.5,
  phase1Traffic: 2,
  pixelDisconnected: 2.5,
  themeChange: 1,
  appChange: 0.5,
  trackedShareDrop: 1.5,
  marketingConsentDrop: 1,
  acceleratedCheckoutGap: 1,
  cartDrawerGap: 0.5,
  seasonalPeriod: 1.5,
  noisyBaseline: 1,
  sessionsShift: 1,
  /** Minimum winning score; below it the class is "unknown". */
  floor: 1.5,
};

export const SIGNAL_LIMITS = {
  /** Tracked-order or marketing-consent share falling this much is a consent signal. */
  consentDrop: 0.2,
  /** Baseline spread (coefficient of variation) above this means a noisy baseline. */
  noisySpread: 0.35,
  /** Sessions moving this much either way counts as a traffic shift. */
  sessionsShift: 0.3,
  /** A synthetic run this close to the detection time counts (hours, before or after). */
  syntheticWindowHours: 6,
};

const isFunnel = (k: string) => k === "add_to_cart_rate" || k === "reached_checkout_rate" || k === "conversion_rate";
const isAdPlatformHealth = (k: string) =>
  /^(pixel_health|platform_ratio):(ga4|meta|tiktok|google_ads)$/.test(k) || k === "session_tracking:ga4";

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function diagnose(input: DiagnosisInput): DiagnosisResult {
  const { anomaly: a, synthetic, consent, seasonality } = input;
  const ev: EvidenceItem[] = [];
  const add = (code: string, supports: RootCause, weight: number, text: string) => ev.push({ code, supports, weight, text });

  // 1. What the Phase 1 rule already found (orders vs events, sessions).
  const ordersChange = num(a.details?.ordersChange);
  const sessionsChange = num(a.details?.sessionsChange);
  if (a.category === "tracking") {
    add(
      "phase1_tracking",
      "tracking_break",
      DIAGNOSIS_WEIGHTS.phase1Tracking,
      ordersChange === null || Math.abs(ordersChange) < 0.005
        ? "Tracked events fell while Shopify orders held steady."
        : `Tracked events fell while Shopify orders stayed within ${pct(ordersChange)} of their baseline.`,
    );
  } else if (a.category === "storefront") {
    add(
      "phase1_storefront",
      "storefront_break",
      DIAGNOSIS_WEIGHTS.phase1Storefront,
      ordersChange === null ? "Sales fell along with the funnel rate." : `Shopify orders fell ${pct(ordersChange)} along with the funnel rate.`,
    );
  } else if (a.category === "traffic") {
    add("phase1_traffic", "traffic_change", DIAGNOSIS_WEIGHTS.phase1Traffic, "Sessions rose without more orders, so the traffic mix changed.");
  }
  if (sessionsChange !== null && Math.abs(sessionsChange) >= SIGNAL_LIMITS.sessionsShift && a.category !== "traffic") {
    add(
      "sessions_shift",
      "traffic_change",
      DIAGNOSIS_WEIGHTS.sessionsShift,
      `Sessions are ${sessionsChange < 0 ? "down" : "up"} ${pct(sessionsChange)} against their baseline.`,
    );
  }

  // 2. Synthetic storefront test near the detection time.
  const syntheticNear =
    synthetic &&
    Math.abs(new Date(synthetic.at).getTime() - new Date(a.detectedAt).getTime()) <= SIGNAL_LIMITS.syntheticWindowHours * 3600_000;
  if (synthetic && syntheticNear) {
    if (synthetic.status === "fail" && synthetic.failedStep) {
      const step = synthetic.steps.find((s) => s.step === synthetic.failedStep);
      add(
        `synthetic_failed:${synthetic.failedStep}`,
        "storefront_break",
        DIAGNOSIS_WEIGHTS.syntheticFailed,
        `The storefront test failed at "${STEP_LABELS[synthetic.failedStep as StepName]}": ${step?.detail ?? "step failed"}`,
      );
    } else if (synthetic.status === "pass") {
      // The buying path works, so a funnel drop points away from a broken store.
      const w = DIAGNOSIS_WEIGHTS.syntheticPassed;
      add("synthetic_passed", "tracking_break", w * (a.category === "tracking" ? 1 : 0.5), "The storefront test passed every step, so the buying path works.");
      if (isFunnel(a.metricKey) && a.category !== "storefront") {
        add("synthetic_passed_traffic", "traffic_change", w * 0.5, "The store itself works; a change in who visits could explain the drop.");
      }
    }
    if (synthetic.gaps?.acceleratedCheckout && a.metricKey === "add_to_cart_rate" && a.category === "tracking") {
      add(
        "gap_accelerated_checkout",
        "tracking_break",
        DIAGNOSIS_WEIGHTS.acceleratedCheckoutGap,
        "The product page has accelerated checkout buttons (Shop Pay, Apple Pay), which skip the add-to-cart event.",
      );
    }
    if (synthetic.gaps?.cartDrawer && (a.metricKey === "add_to_cart_rate" || a.metricKey === "reached_checkout_rate") && a.category === "tracking") {
      add(
        "gap_cart_drawer",
        "tracking_break",
        DIAGNOSIS_WEIGHTS.cartDrawerGap,
        "The theme uses a slide-out cart, which some themes and apps open without sending the usual events.",
      );
    }
  }

  // 3. Changes in the window before the drop. Evidence text leaves out staff names
  //    (the Diagnoses screen shows them; the AI layer never receives them).
  const recent = changesInWindow(input.changes, a.detectedAt);
  const pixelOff = recent.find((c) => c.kind === "pixel_disconnected");
  if (pixelOff) add("pixel_disconnected", "tracking_break", DIAGNOSIS_WEIGHTS.pixelDisconnected, describeChange(pixelOff, a.detectedAt, false));
  const theme = recent.find((c) => c.kind === "theme_published" || c.kind === "theme_updated");
  if (theme) {
    // A theme change can break the buying path or remove tracking code.
    const toward: RootCause = a.category === "tracking" ? "tracking_break" : "storefront_break";
    add(`change:${theme.kind}`, toward, DIAGNOSIS_WEIGHTS.themeChange, describeChange(theme, a.detectedAt, false));
  }
  const app = recent.find((c) => c.kind === "app_installed" || c.kind === "app_updated" || c.kind === "app_uninstalled");
  if (app) {
    const toward: RootCause = a.category === "storefront" ? "storefront_break" : "tracking_break";
    add(`change:${app.kind}`, toward, DIAGNOSIS_WEIGHTS.appChange, describeChange(app, a.detectedAt, false));
  }

  // 4. Consent and privacy.
  if (consent) {
    const t = consent.trackedOrderShareChange;
    if (t !== null && t <= -SIGNAL_LIMITS.consentDrop) {
      add(
        "consent_tracked_share",
        "tracking_break",
        DIAGNOSIS_WEIGHTS.trackedShareDrop,
        `The app pixel saw ${pct(t)} fewer of Shopify's orders than usual, which points to consent or privacy blocking.`,
      );
    }
    const m = consent.marketingConsentShareChange;
    if (m !== null && m <= -SIGNAL_LIMITS.consentDrop && (isAdPlatformHealth(a.metricKey) || a.category === "tracking")) {
      add(
        "consent_marketing_share",
        "tracking_break",
        DIAGNOSIS_WEIGHTS.marketingConsentDrop,
        `${pct(m)} fewer visitors allowed marketing cookies, and ad pixels only fire with that consent.`,
      );
    }
  }

  // 5. Seasonality.
  if (seasonality?.period) {
    add(
      "seasonal_period",
      "seasonality",
      DIAGNOSIS_WEIGHTS.seasonalPeriod,
      `${seasonality.period} falls in or next to this period, and the 28-day baseline does not cover a period like it.`,
    );
  }
  if (seasonality?.baselineSpread !== null && seasonality?.baselineSpread !== undefined && seasonality.baselineSpread >= SIGNAL_LIMITS.noisySpread) {
    add(
      "noisy_baseline",
      "seasonality",
      DIAGNOSIS_WEIGHTS.noisyBaseline,
      `The four baseline days vary a lot (spread ${Math.round(seasonality.baselineSpread * 100)}%), so the baseline is a weak guide.`,
    );
  }

  // Score.
  const scores = Object.fromEntries(ROOT_CAUSES.map((c) => [c, 0])) as Record<RootCause, number>;
  for (const e of ev) scores[e.supports] += e.weight;
  const ranked = ROOT_CAUSES.filter((c) => c !== "unknown")
    .map((c) => ({ rootCause: c, score: round(scores[c]) }))
    .sort((x, y) => y.score - x.score || ROOT_CAUSES.indexOf(x.rootCause) - ROOT_CAUSES.indexOf(y.rootCause));
  const top = ranked[0];
  const second = ranked[1];
  const rootCause: RootCause = top.score >= DIAGNOSIS_WEIGHTS.floor ? top.rootCause : "unknown";
  const margin = top.score - (second?.score ?? 0);
  const confidence: Confidence =
    rootCause === "unknown" ? "low" : top.score >= 3 && margin >= 1.5 ? "high" : top.score >= 2 && margin >= 0.75 ? "medium" : "low";

  const evidence = [...ev].sort(
    (x, y) => Number(y.supports === rootCause) - Number(x.supports === rootCause) || y.weight - x.weight,
  );
  return {
    rootCause,
    confidence,
    score: rootCause === "unknown" ? round(top.score) : top.score,
    runnerUp: rootCause === "unknown" ? top : second && second.score > 0 ? second : null,
    scores: Object.fromEntries(ROOT_CAUSES.map((c) => [c, round(scores[c])])) as Record<RootCause, number>,
    evidence,
    nextChecks: nextChecksFor(rootCause, evidence, input),
    engineVersion: ENGINE_VERSION,
  };
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

/** Ordered next checks: evidence-specific first, then the class's standard checks. */
export function nextChecksFor(rootCause: RootCause, evidence: EvidenceItem[], input: DiagnosisInput): string[] {
  const out: string[] = [];
  const has = (code: string) => evidence.some((e) => e.code === code || e.code.startsWith(code));
  const failed = input.synthetic?.failedStep;

  if (rootCause === "storefront_break" || (failed && rootCause !== "seasonality")) {
    if (failed === "product_page") out.push("Open the test product page yourself and check it loads, is published and is in stock.");
    if (failed === "add_to_cart") out.push("Try adding the product to the cart yourself, on desktop and mobile, and note any error.");
    if (failed === "cart") out.push("Open the cart page and check the item stays in the cart after adding it.");
    if (failed === "checkout_start") out.push("Press Checkout from the cart and check the checkout page opens. The app never changes checkout.");
  }
  if (has("change:theme")) out.push("Compare the theme change made before the drop with the previous theme, starting with the product and cart templates.");
  if (has("change:app")) out.push("Check the app installed or updated before the drop: turn off its theme blocks on an unpublished copy and retest.");
  if (has("pixel_disconnected")) out.push("Reconnect the app pixel from the Overview page, then confirm it under Settings > Customer events in Shopify.");
  if (has("consent_")) out.push("Check the cookie banner and Customer privacy settings in Shopify for recent changes.");
  if (has("gap_accelerated_checkout")) out.push("Compare add-to-cart events with orders placed through Shop Pay or Apple Pay buttons before treating this as a store problem.");
  if (has("gap_cart_drawer")) out.push("Add an item from the slide-out cart and confirm an add-to-cart event appears in the pixel's event log.");

  const standard: Record<RootCause, string[]> = {
    storefront_break: [
      "Run the storefront test again to see whether the failure repeats.",
      "Check Shopify's status page and any recent price, stock or product status changes.",
    ],
    tracking_break: [
      "Open Settings > Customer events in Shopify and check each pixel is connected.",
      "Compare each ad platform's event count with Shopify orders for the same day.",
    ],
    traffic_change: [
      "Check which channels sent more or fewer sessions (campaigns started, paused or changed budgets).",
      "Check landing pages of new campaigns for a product or price mismatch.",
    ],
    seasonality: [
      "Compare with the same period last year, if you have the data, before acting.",
      "Wait for one or two more days of data; the alert closes by itself if the rate recovers.",
    ],
    unknown: [
      "Run the storefront test to rule out a broken buying path.",
      "Check recent theme, app and campaign changes.",
      "Wait for another day of data; a clearer pattern often appears.",
    ],
  };
  for (const s of standard[rootCause]) out.push(s);
  return [...new Set(out)].slice(0, 5);
}
